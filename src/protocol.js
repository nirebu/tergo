// Host-relay protocol, transport-agnostic so it can be unit-tested with a
// fake in-memory transport. Wire messages:
//   client -> all:  {k:'act', a:<action>}   (only the host applies it)
//   host   -> all:  {k:'st',  state:<state>} (full snapshot)
// Host election: whoever holds state with hostId===selfId is host. If the host
// leaves, every peer deterministically elects the longest-joined survivor.

import { applyAction, createState, migrateState, nextHostId, PALETTE } from './state.js'

export function createSession({ selfId, room, hostKey = null, send, now = () => Date.now(), restore = () => null, persist = () => {}, onChange = () => {}, onStatus = () => {} }) {
  let id = selfId // mutable: transport assigns the real id after construction
  let state = null
  let status = 'connecting' // connecting | host | peer | host-left
  let timer = null
  let actSeq = 0
  const lastAct = {} // peerId -> last applied action seq (dedup across transports)

  const setStatus = s => { status = s; onStatus(s) }
  const emit = () => onChange(state)
  const broadcast = () => send({ k: 'st', state })

  function adopt(s) {
    state = migrateState(s)
    setStatus(state.hostId === id ? 'host' : 'peer')
    emit()
  }

  // If this tab holds the room's host key (URL #host=...), it IS the host —
  // even after a refresh gave it a new transport id. Re-claim hostId and
  // re-register self as a peer (keeping the old host entry's name/color).
  // Claims at most once per session so two same-key tabs can't ping-pong.
  let claimed = false
  function claimHost() {
    if (!state || !hostKey || state.hostKey !== hostKey) return
    if (state.hostId === id) { claimed = true; return }
    if (claimed) return
    claimed = true
    const prev = state.hostId
    state.hostId = id
    state.seq++ // the re-claim is a state change; peers accept it over a transient election
    const old = state.peers[prev]
    if (!state.peers[id]) {
      state.peers[id] = { id, name: old?.name || 'Host', color: old?.color || PALETTE[0], joinedAt: old?.joinedAt ?? now() }
    }
    // The re-claim supersedes the previous host transport id (same tab
    // refreshed/reopened): drop the stale entry or the people list grows by
    // one duplicate name per refresh.
    delete state.peers[prev]
    setStatus('host')
    persist(state)
    broadcast()
    emit()
  }

  function hostApply(action, peerId, asHost) {
    // isHost must reflect the *sender*, not the applier — otherwise peers
    // could smuggle host-only actions (setStage, settings) through the host.
    // Internal bookkeeping (addPeer/removePeer) passes asHost=true explicitly.
    const ok = applyAction(state, action, { peerId, isHost: asHost ?? (peerId === state.hostId), now: now() })
    if (ok) { persist(state); broadcast(); emit() }
    return ok
  }

  const session = {
    get selfId() { return id },
    set selfId(v) { id = v },
    room,
    get state() { return state },
    get status() { return status },

    attach() {
      // If we're alone in the room (fresh code, or everyone left), become host.
      timer = setTimeout(() => {
        if (!state) {
          const restored = restore()
          adopt(restored || createState({ room, hostId: id, hostKey, now: now() }))
          claimHost()
          persist(state)
          broadcast()
        }
      }, 2000)
    },

    onMessage(msg, peerId) {
      if (!msg || typeof msg !== 'object') return
      if (msg.k === 'st' && msg.state) {
        const inc = migrateState(msg.state)
        if (!state) { adopt(inc); claimHost(); return }
        if (inc.hostId !== state.hostId) {
          // Two fresh hosts raced: converge on the smaller host id. A host
          // re-claiming with the room's host key (same hostKey, sender is the
          // claimed hostId, state not older) wins as well — that's how a
          // refreshed host tab takes the room back.
          const reclaim = inc.hostKey && inc.hostKey === state.hostKey &&
            inc.hostId === peerId && inc.seq >= state.seq
          if (reclaim || inc.hostId < state.hostId) { adopt(inc); claimHost() }
        } else { state = inc; claimHost(); emit() }
      } else if (msg.k === 'act' && state && state.hostId === id) {
        // the same action can arrive over multiple transports — apply once
        if (msg.n !== undefined) {
          if (msg.n <= (lastAct[peerId] || 0)) return
          lastAct[peerId] = msg.n
        }
        if (!state.peers[peerId]) hostApply({ type: 'addPeer', peerId, name: 'anon' }, peerId, true)
        hostApply(msg.a, peerId)
      }
    },

    onPeerJoin(peerId) {
      if (state && state.hostId === id && !state.peers[peerId]) {
        hostApply({ type: 'addPeer', peerId, name: 'anon' }, peerId, true)
      }
    },

    onPeerLeave(peerId) {
      if (!state) return
      if (peerId === state.hostId) {
        const nh = nextHostId(state.peers, id, peerId)
        if (nh === id) {
          // take over: we already hold a full copy of the state
          state.hostId = id
          hostApply({ type: 'removePeer', peerId }, id, true)
          setStatus('host')
        } else {
          setStatus('host-left')
        }
      } else if (state.hostId === id) {
        hostApply({ type: 'removePeer', peerId }, id, true)
      }
    },

    // Submit an action from the local UI. Host applies directly, peers send.
    submit(action) {
      if (!state) return false
      if (state.hostId === id) return hostApply(action, id)
      send({ k: 'act', a: action, n: ++actSeq })
      return true
    },

    destroy() { if (timer) clearTimeout(timer) },
  }
  return session
}
