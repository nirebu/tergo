import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../src/protocol.js'
import { isReady } from '../src/state.js'
import { VERSION } from '../src/version.js'

const ROOM = 'TEST2345'
const KEY = 'host-key'
const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0))

// A targeted, queued mesh models wire serialization and lets tests exercise
// interleaved leave/rejoin notifications before delivering queued snapshots.
function mesh(t) {
  const live = new Map()
  const queue = []
  let clock = 1000
  const drain = () => {
    while (queue.length) {
      const [to, from, msg] = queue.shift()
      if (live.has(from)) live.get(to)?.onMessage(msg, from)
    }
  }
  const inject = (from, to, msg) => queue.push([to, from, structuredClone(msg)])
  return {
    add(id, options = {}) {
      const session = createSession({
        room: ROOM, selfId: id, now: () => ++clock, lookupMs: 0, restoreMs: 0,
        send(msg, target) {
          if (target !== undefined) inject(id, target, msg)
          else for (const to of live.keys()) if (to !== id) inject(id, to, msg)
        },
        ...options,
      })
      const others = [...live]
      live.set(id, session)
      for (const [other, peer] of others) {
        peer.onPeerJoin(id)
        session.onPeerJoin(other)
      }
      session.attach()
      t.after(() => session.destroy())
      drain()
      return session
    },
    leave(id) {
      live.get(id).destroy()
      live.delete(id)
      for (const peer of live.values()) peer.onPeerLeave(id)
      drain()
    },
    submit(session, action) { session.submit(action); drain() },
    inject,
    drain,
  }
}

const create = (net, options = {}) => net.add('A', { create: true, hostKey: KEY, memberKey: 'a', name: 'Alice', ...options })

const future = { ...VERSION, protocol: VERSION.protocol + 1, build: 'future' }

test('different compatible builds exchange diagnostics, actions and host duties', t => {
  const net = mesh(t)
  const host = create(net)
  const version = { ...VERSION, release: '1.2.3', build: 'other' }
  const guest = net.add('B', { version })
  const later = net.add('C')
  assert.deepEqual(host.versions.get('B'), version)
  assert.deepEqual(guest.versions.get('A'), VERSION)
  net.submit(guest, { type: 'setName', name: 'Bob' })
  assert.equal(host.state.peers.B.name, 'Bob')
  net.leave('A')
  assert.equal(later.state.hostId, 'B')
  assert.deepEqual(later.versions.get('B'), version)
  assert.equal(guest.versions.has('A'), false)
})

test('incompatible previews, invites and recovery never acquire room state', async t => {
  const net = mesh(t)
  const host = create(net)
  const visitor = net.add('V', { preview: true, version: future })
  const guest = net.add('B', { version: future })
  const recovery = net.add('A2', { hostKey: KEY, version: future, restore: () => ({ ...host.state, protocol: future.protocol }) })
  const offline = mesh(t).add('A3', { hostKey: KEY, version: future, restore: () => structuredClone(host.state) })
  await nextTurn()
  for (const session of [visitor, guest, recovery, offline]) {
    assert.equal(session.status, 'incompatible')
    assert.equal(session.state, null)
    assert.equal(session.confirmJoin(), false)
  }
  net.inject('B', 'A', { k: 'join', version: future, name: 'Bob' })
  net.drain()
  assert.deepEqual(Object.keys(host.state.peers), ['A'])
  assert.equal(host.status, 'host')
})

test('unversioned messages belong to protocol 1 only', t => {
  for (const protocol of [1, 2]) {
    const net = mesh(t)
    const version = { ...VERSION, protocol }
    const host = create(net, { version })
    net.add('B', { preview: true, version })
    net.inject('B', 'A', { k: 'join', name: 'Legacy' })
    net.drain()
    assert.equal(host.state.peers.B?.name, protocol === 1 ? 'Legacy' : undefined)
  }
})

test('incompatible actions and takeover snapshots cannot change a live room', t => {
  const net = mesh(t)
  const host = create(net)
  const guest = net.add('B')
  net.inject('B', 'A', { k: 'act', version: future, a: { type: 'setName', name: 'Changed' }, n: 1 })
  net.inject('A', 'B', { k: 'st', version: future, state: { ...host.state, seq: 100, stage: 'done' } })
  net.drain()
  assert.notEqual(host.state.peers.B.name, 'Changed')
  assert.equal(guest.state.stage, 'lobby')
})

test('lookup waits for a host, never creates one, and can succeed after not-found', async t => {
  const meshNet = mesh(t)
  const guest = meshNet.add('B', { name: 'Bob' })
  assert.equal(guest.status, 'connecting')
  await nextTurn()
  assert.equal(guest.status, 'not-found')
  assert.equal(guest.state, null)
  const host = create(meshNet)
  assert.equal(guest.status, 'peer')
  assert.equal(guest.state.peers.A.name, 'Alice')
  assert.equal(host.state.peers.B.name, 'Bob')
})

test('preview sees only current room information and joins only after consent', t => {
  const net = mesh(t)
  const host = create(net)
  net.submit(host, { type: 'setStage', stage: 'weather' })
  net.submit(host, { type: 'setWeather', emoji: '☀️', word: 'smooth' })
  const visitor = net.add('V', { preview: true, name: 'Visitor' })
  assert.equal(visitor.state.stage, 'weather')
  assert.deepEqual(Object.keys(visitor.state.peers), ['A'])
  assert.deepEqual(visitor.state.weather, { A: {} })
  assert.equal(visitor.state.hostKey, undefined)
  assert.equal(visitor.state.cards, undefined)
  assert.equal(visitor.submit({ type: 'setName', name: 'Unexpected' }), false)
  net.submit(host, { type: 'revealWeather' })
  assert.deepEqual(visitor.state.weather, { A: { emoji: '☀️' } })
  net.leave('V')
  assert.deepEqual(Object.keys(host.state.departed), [])

  const guest = net.add('B', { preview: true, name: 'Bob' })
  assert.equal(host.state.peers.B, undefined)
  assert.equal(guest.confirmJoin(), true)
  net.drain()
  assert.equal(host.state.peers.B.name, 'Bob')
  assert.equal(guest.state.peers.B.name, 'Bob')
  assert.equal(guest.state.hostId, 'A')
})

test('only the host relays member actions, deduplicating repeated transport deliveries', t => {
  const net = mesh(t)
  const host = create(net)
  const guest = net.add('B', { name: 'Bob' })
  net.submit(guest, { type: 'setStage', stage: 'weather' })
  assert.equal(host.state.stage, 'lobby')

  net.submit(host, { type: 'setStage', stage: 'weather' })
  net.submit(host, { type: 'revealWeather' })
  net.submit(host, { type: 'setStage', stage: 'assess' })
  const first = { k: 'act', a: { type: 'addCard', column: 'well', text: 'Once' }, n: 2 }
  const second = { k: 'act', a: { type: 'addCard', column: 'well', text: 'Twice' }, n: 3 }
  net.inject('B', 'A', first)
  net.inject('B', 'A', first)
  net.inject('B', 'A', second)
  net.inject('B', 'A', first)
  net.drain()
  assert.deepEqual(host.state.cards.map(c => c.text), ['Once', 'Twice'])
  assert.deepEqual(guest.state.cards, host.state.cards)
})

test('late join, host takeover and reclaim keep the same activity and readiness', t => {
  const net = mesh(t)
  const host = create(net)
  net.submit(host, { type: 'setStage', stage: 'weather' })
  net.submit(host, { type: 'revealWeather' })
  net.submit(host, { type: 'setStage', stage: 'assess' })
  const { id: activity, endsAt } = host.state.timer
  const guest = net.add('B', { memberKey: 'b' })
  assert.equal(guest.state.timer.endsAt, endsAt)
  net.submit(guest, { type: 'extendTimer', activity })
  assert.equal(host.state.timer.endsAt, endsAt)
  net.submit(guest, { type: 'setReady', activity, ready: true })
  assert.ok(isReady(host.state, 'B'))
  net.submit(host, { type: 'pauseTimer', activity })
  const paused = guest.state.timer.pausedMs
  assert.ok(paused > 0)
  net.leave('A')
  net.submit(guest, { type: 'extendTimer', activity })
  const refreshed = net.add('A2', { hostKey: KEY, memberKey: 'a' })
  assert.equal(refreshed.state.timer.pausedMs, paused + 60000)
  assert.ok(isReady(refreshed.state, 'B'))
  net.submit(refreshed, { type: 'resumeTimer', activity })
  assert.equal(guest.state.timer.pausedMs, null)
  assert.equal(guest.state.timer.endsAt, refreshed.state.timer.endsAt)
})

test('host departure elects the earliest participant and a keyed refresh remaps only the original host', t => {
  const net = mesh(t)
  const host = create(net)
  const successor = net.add('B', { name: 'Bob', memberKey: 'b' })
  const later = net.add('C', { name: 'Cee' })
  const visitor = net.add('V', { preview: true, name: 'Visitor' })
  net.submit(host, { type: 'setWeather', emoji: '☀️' })
  net.leave('A')
  assert.equal(successor.status, 'host')
  assert.equal(later.state.hostId, 'B')
  assert.equal(visitor.state.hostId, 'B')
  assert.equal(successor.state.departed.A.name, 'Alice')
  net.submit(successor, { type: 'setStage', stage: 'weather' })

  const refreshed = net.add('A2', { hostKey: KEY, memberKey: 'a', name: 'Unsaved name' })
  assert.equal(refreshed.status, 'host')
  assert.equal(refreshed.state.stage, 'weather', 'keeps changes made during takeover')
  assert.equal(refreshed.state.peers.A2.name, 'Alice')
  assert.equal(refreshed.state.peers.B.name, 'Bob')
  assert.equal(refreshed.state.peers.A, undefined)
  assert.equal(refreshed.state.departed.A, undefined)
  assert.equal(refreshed.state.weather.A2.emoji, '☀️')
  assert.equal(successor.state.hostId, 'A2')
  assert.equal(later.state.hostId, 'A2')
})

test('a refresh with the saved key can recover solo, but a wrong key cannot restore', async t => {
  const originalNet = mesh(t)
  const host = create(originalNet)
  originalNet.submit(host, { type: 'setWeather', emoji: '☀️' })
  const restore = () => structuredClone(host.state)
  const wrong = mesh(t).add('G', { hostKey: 'wrong', restore })
  const refresh = mesh(t).add('A2', { hostKey: KEY, restore })
  await nextTurn()
  assert.equal(wrong.status, 'not-found')
  assert.equal(wrong.state, null)
  assert.equal(refresh.status, 'host')
  assert.deepEqual(Object.keys(refresh.state.peers), ['A2'])
  assert.equal(refresh.state.peers.A2.name, 'Alice')
  assert.equal(refresh.state.weather.A2.emoji, '☀️')
})

test('departures keep records and reconnecting a guest restores the same identity and name', t => {
  const net = mesh(t)
  const host = create(net)
  const guest = net.add('B', { name: 'Bob', memberKey: 'b' })
  net.submit(guest, { type: 'setName', name: 'Robert' })
  net.submit(guest, { type: 'setWeather', emoji: '🌧️' })
  net.leave('B')
  host.onPeerLeave('B') // repeated transport notification must not alter history
  assert.equal(host.state.peers.B, undefined)
  assert.equal(host.state.departed.B.name, 'Robert')
  assert.equal(host.state.weather.B.emoji, '🌧️')

  const returning = net.add('B2', { name: 'Bob', memberKey: 'b' })
  assert.equal(returning.state.peers.B2.name, 'Robert')
  assert.equal(returning.state.weather.B2.emoji, '🌧️')
  assert.equal(returning.state.departed.B, undefined)
})
