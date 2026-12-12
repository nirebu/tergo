// Protocol test with a fake in-memory transport: two sessions, host relay,
// late join, host takeover.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../src/protocol.js'

// A tiny bus connecting N sessions; delivers messages to everyone except sender.
// keys: optional map of session id -> host key (URL #host=...)
function makeNet(ids, keys = {}) {
  const sessions = {}
  const all = [...ids]
  let t = 1000
  const bus = {
    send(from, msg) { for (const id of all) if (id !== from) sessions[id]?.onMessage(msg, from) },
    leave(id) { for (const other of all) if (other !== id) sessions[other]?.onPeerLeave(id) },
    add(id, hostKey = null) {
      all.push(id)
      sessions[id] = mk(id, hostKey)
      for (const other of all) {
        if (other === id) continue
        sessions[other]?.onPeerJoin(id)
        sessions[id]?.onPeerJoin(other)
      }
    },
  }
  const mk = (id, hostKey = keys[id] ?? null) => createSession({
    selfId: id,
    room: 'TEST1',
    hostKey,
    send: msg => bus.send(id, msg),
    now: () => (t += 10),
    onChange() {},
  })
  for (const id of ids) sessions[id] = mk(id)
  for (let i = 0; i < ids.length; i++)
    for (let j = 0; j < ids.length; j++)
      if (i !== j) sessions[ids[i]]?.onPeerJoin(ids[j])
  return { sessions, bus, mk }
}

const flush = () => new Promise(r => setTimeout(r, 0))

test('host applies client action and broadcasts state; late joiner gets state', async () => {
  const { sessions, bus } = makeNet(['A', 'B'])
  // A becomes host after its alone-timeout
  sessions.A.attach(); sessions.B.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(sessions.A.state?.hostId, 'A')
  assert.equal(sessions.A.status, 'host')
  assert.equal(sessions.B.state?.hostId, 'A', 'B adopted A state via broadcast')
  assert.equal(sessions.B.status, 'peer')
  // B sends an action; A applies and broadcasts
  sessions.B.submit({ type: 'setName', name: 'Bee' })
  await flush()
  assert.equal(sessions.A.state.peers.B.name, 'Bee')
  assert.equal(sessions.B.state.peers.B.name, 'Bee', 'B got the broadcast')
  // C joins late
  bus.add('C')
  sessions.C.attach()
  await new Promise(r => setTimeout(r, 50))
  // host A sees the join and broadcasts state including C
  await flush()
  assert.ok(sessions.C.state, 'late joiner received state')
  assert.equal(sessions.C.state.hostId, 'A')
})

test('host leave triggers takeover by longest-joined peer', async () => {
  const { sessions, bus } = makeNet(['A', 'B', 'C'])
  sessions.A.attach(); sessions.B.attach(); sessions.C.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(sessions.A.status, 'host')
  // ensure peers have increasing joinedAt: A < B < C (join order via bus.add order)
  bus.leave('A')
  await flush()
  assert.equal(sessions.B.status, 'host', 'B is next host')
  assert.equal(sessions.B.state.hostId, 'B')
  assert.equal(sessions.C.state.hostId, 'B')
  assert.ok(!sessions.B.state.peers.A, 'departed host removed')
  // C can now act through new host B
  sessions.C.submit({ type: 'setName', name: 'Cee' })
  await flush()
  assert.equal(sessions.B.state.peers.C.name, 'Cee')
  assert.equal(sessions.C.state.peers.C.name, 'Cee')
})

test('peer actions are ignored by other peers (only host applies)', async () => {
  const { sessions } = makeNet(['A', 'B'])
  sessions.A.attach(); sessions.B.attach()
  await new Promise(r => setTimeout(r, 2100))
  const before = JSON.stringify(sessions.B.state)
  sessions.B.submit({ type: 'setStage', stage: 'done' }) // peer cannot setStage
  await flush()
  assert.equal(sessions.A.state.stage, 'lobby')
  assert.equal(JSON.stringify(sessions.B.state), JSON.stringify(sessions.A.state))
})

test('host refresh: tab with the room host key re-claims host; wrong key stays guest', async () => {
  const KEY = 'roomhostkey123'
  const { sessions, bus } = makeNet(['A', 'B'], { A: KEY })
  sessions.A.attach(); sessions.B.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(sessions.A.status, 'host')
  assert.equal(sessions.A.state.hostKey, KEY, 'room state carries the host key')
  const saved = JSON.parse(JSON.stringify(sessions.A.state))

  // A refreshes: new transport id 'A2', same URL key, state restored from localStorage
  const A2r = createSession({
    selfId: 'A2',
    room: 'TEST1',
    hostKey: KEY,
    send: msg => bus.send('A2', msg),
    now: () => 99999,
    restore: () => JSON.parse(JSON.stringify(saved)),
    onChange() {},
  })
  A2r.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(A2r.status, 'host', 'refreshed host tab re-claimed host')
  assert.equal(A2r.state.hostId, 'A2')
  assert.ok(A2r.state.peers.A2, 're-registered as a peer')
  assert.equal(A2r.state.peers.A2.name, 'Host')
  assert.ok(!A2r.state.peers.A, 'stale pre-refresh host entry removed (no duplicate in people list)')
  await flush()
  assert.equal(sessions.B.state.hostId, 'A2', 'peer accepted the keyed re-claim')

  // reopening the host link again (A3) must not add another duplicate
  const A3r = createSession({
    selfId: 'A3',
    room: 'TEST1',
    hostKey: KEY,
    send: msg => bus.send('A3', msg),
    now: () => 100001,
    restore: () => JSON.parse(JSON.stringify(A2r.state)),
    onChange() {},
  })
  A3r.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(A3r.state.hostId, 'A3')
  const hostEntries = Object.values(A3r.state.peers).filter(p => p.name === 'Host')
  assert.equal(hostEntries.length, 1, 'exactly one host entry after repeated reopens')
  assert.ok(!A3r.state.peers.A2, 'previous host entry removed too')

  // a tab with the WRONG key must not claim host
  const guest = createSession({
    selfId: 'G1',
    room: 'TEST1',
    hostKey: 'wrong-key',
    send: msg => bus.send('G1', msg),
    now: () => 100000,
    restore: () => JSON.parse(JSON.stringify(saved)),
    onChange() {},
  })
  guest.attach()
  await new Promise(r => setTimeout(r, 2100))
  assert.equal(guest.status, 'peer', 'wrong key does not claim host')
  assert.equal(guest.state.hostId, 'A', 'state keeps original host')
})

test('duplicate actions over multiple transports are applied once', async () => {
  const { sessions } = makeNet(['A', 'B'])
  sessions.A.attach(); sessions.B.attach()
  await new Promise(r => setTimeout(r, 2100))
  // simulate the same action arriving twice (dual transports)
  const msg = { k: 'act', a: { type: 'setName', name: 'Bee' }, n: 1 }
  sessions.A.onMessage(msg, 'B')
  sessions.A.onMessage(msg, 'B') // duplicate delivery
  sessions.A.onMessage({ k: 'act', a: { type: 'setName', name: 'Bee2' }, n: 2 }, 'B')
  sessions.A.onMessage({ k: 'act', a: { type: 'setName', name: 'Bee' }, n: 1 }, 'B') // replayed old seq
  assert.equal(sessions.A.state.peers.B.name, 'Bee2')
})
