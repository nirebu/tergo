// The transport mesh includes visitors. Only a join request makes a visitor a
// participant, and only participants hold retro snapshots or elect a host.
import { applyAction, createState, migrateState, nextHostId, participant, reidentifyPeer } from './state.js'
import { VERSION } from './version.js'

export function createSession({
  selfId, room, hostKey = null, memberKey = null, name = '', create = false, preview = false,
  send: transmit, version = VERSION, now = () => Date.now(), restore = () => null, persist = () => {},
  onChange = () => {}, onStatus = () => {}, lookupMs = 20_000, restoreMs = 2200,
}) {
  let id = selfId // transport provides it before attach
  let state = null
  let discovered = null
  let status = 'connecting'
  let wantsHost = !!hostKey && !create
  let fallbackOwner = null
  let deadline = null
  let retry = null
  let restoreTimer = null
  let actSeq = 0
  const connected = new Set()
  const versions = new Map()
  const incompatible = new Set()
  function send(msg, target) {
    msg.version = version
    transmit(msg, target)
  }
  const lastAct = new Map()
  const isHost = () => state?.hostId === id && status === 'host'
  const owner = s => s.keyHolder ?? s.hostId
  const available = () => state ?? (preview ? discovered : null)
  const setStatus = s => { if (status !== s) { status = s; onStatus(s) } }
  const emit = () => onChange(available())

  function stopLookup() {
    clearInterval(retry)
    clearTimeout(deadline)
    retry = deadline = null
  }

  function rejectRoom() {
    stopLookup()
    clearTimeout(restoreTimer)
    wantsHost = false
    discovered = state = null
    setStatus('incompatible')
  }

  function lookup(peerId) {
    // Discover the host and its protocol before sending a recovery key.
    if (wantsHost || !isHost()) send({ k: 'peek' }, peerId)
  }

  function awaitRoom() {
    if (retry !== null) return
    retry = setInterval(lookup, 1500)
    deadline = setTimeout(() => { if (!available()) setStatus('not-found') }, lookupMs)
    lookup()
  }

  function peek() {
    const { hostId, stage, seq, peers, weatherRevealed } = state
    const weather = {}
    for (const id of Object.keys(peers)) {
      const pick = state.weather[id]
      if (pick) weather[id] = weatherRevealed ? { emoji: pick.emoji } : {}
    }
    return { k: 'preview', state: { room, hostId, stage, seq, peers, weatherRevealed, weather } }
  }

  function reply(peerId) {
    if (state.replacedIds?.includes(peerId) || incompatible.has(peerId)) return
    send(state.peers[peerId] ? { k: 'st', state } : peek(), peerId)
  }

  function publish() {
    state.protocol = version.protocol
    persist(state)
    const snapshot = { k: 'st', state }
    let projection
    for (const peerId of connected) {
      if (state.replacedIds?.includes(peerId) || incompatible.has(peerId)) continue
      send(state.peers[peerId] ? snapshot : (projection ??= peek()), peerId)
    }
    emit()
  }

  function apply(action, peerId, asHost = peerId === id) {
    return applyAction(state, action, { peerId, isHost: asHost, now: now() })
  }

  function hostApply(action, peerId) {
    if (!apply(action, peerId)) return false
    state.seq++
    publish()
    return true
  }

  function register(peerId, memberName, key) {
    if (state.replacedIds?.includes(peerId)) return
    const old = key && state.resumeIds?.[key]
    const replaced = old && old !== peerId && participant(state, old)
    if (replaced) replaceIdentity(old, peerId)
    const added = apply({ type: 'addPeer', peerId, name: memberName }, id)
    if (key) (state.resumeIds ??= {})[key] = peerId
    if (!added && !replaced) { reply(peerId); return }
    state.seq++
    publish()
  }

  function replaceIdentity(old, next) {
    reidentifyPeer(state, old, next)
    const replaced = state.replacedIds ??= []
    replaced.push(old)
    if (state.keyHolder === old) state.keyHolder = next
    for (const key of Object.keys(state.resumeIds ?? {})) {
      if (state.resumeIds[key] === old) state.resumeIds[key] = next
    }
  }

  function reclaim(snapshot, fallback = false) {
    state = migrateState(snapshot)
    const previousHost = state.hostId
    const old = (memberKey && state.resumeIds?.[memberKey]) || owner(state)
    fallbackOwner = fallback ? owner(state) : null
    wantsHost = fallback
    if (old !== id) replaceIdentity(old, id)
    state.hostId = id
    // Reclaiming as the original host migrates the key's identity. A successor
    // refreshing in its own tab keeps the original host's reclaim available.
    state.keyHolder ??= old === previousHost ? id : previousHost
    apply({ type: 'addPeer', peerId: id, name }, id)
    if (fallback) {
      // A local snapshot cannot attest that the other tabs are still here.
      for (const peerId of Object.keys(state.peers)) {
        if (peerId !== id && !connected.has(peerId)) apply({ type: 'removePeer', peerId }, id)
      }
    }
    if (memberKey) (state.resumeIds ??= {})[memberKey] = id
    state.seq++
    stopLookup()
    clearTimeout(restoreTimer)
    setStatus('host')
    publish()
    if (previousHost === old && old !== id) send({ k: 'st', state }, old)
  }

  function receiveSnapshot(msg, peerId) {
    const inc = msg.state
    if (preview) return
    const canReclaim = wantsHost && inc.hostKey === hostKey && msg.k === 'resumeState' &&
      (!state || (owner(inc) === fallbackOwner && inc.seq >= state.seq))
    if (canReclaim) { reclaim(inc); return }
    if (!inc.peers[id] && !state) return // no membership acknowledgement yet
    if (state) {
      if (state.hostKey !== inc.hostKey) return
      if (inc.seq < state.seq) return
      if (inc.seq === state.seq) {
        if (state.hostId === peerId) return
        // The key holder beats a simultaneous takeover from the same base;
        // competing successors use the same deterministic tie-break.
        const rank = s => s.hostId === owner(s) ? 0 : 1
        if (rank(inc) > rank(state) || (rank(inc) === rank(state) && peerId > state.hostId)) return
      }
    }
    if (inc.replacedIds?.includes(id)) {
      wantsHost = false
      state = null
      stopLookup()
      setStatus('not-found')
      emit()
      return
    }
    if (!inc.peers[id]) {
      send({ k: 'join', memberKey, name }, peerId)
      return
    }
    wantsHost = false
    clearTimeout(restoreTimer)
    stopLookup()
    state = migrateState(inc)
    setStatus('peer')
    emit()
  }

  return {
    get selfId() { return id },
    set selfId(value) { id = value },
    room,
    get state() { return available() },
    get status() { return status },
    get versions() { return versions },

    attach() {
      if (create) {
        state = createState({ room, hostId: id, hostKey, name, now: now() })
        state.keyHolder = id
        if (memberKey) state.resumeIds = { [memberKey]: id }
        setStatus('host')
        publish()
      } else {
        if (wantsHost) {
          restoreTimer = setTimeout(() => {
            const saved = restore()
            if (!state && saved?.room === room && saved.hostKey === hostKey) {
              if ((saved.protocol ?? 1) !== version.protocol) rejectRoom()
              else reclaim(saved, true)
            }
          }, restoreMs)
        }
        awaitRoom()
      }
    },

    onMessage(msg, peerId) {
      if (!msg || status === 'incompatible') return
      if (['preview', 'st', 'resumeState'].includes(msg.k) &&
          (msg.state?.room !== room || msg.state.hostId !== peerId)) return
      // Unversioned clients speak the original protocol. Check every frame:
      // the two transports can deliver snapshots before discovery replies.
      const protocol = msg.version === undefined ? 1 : msg.version?.protocol
      if (protocol !== version.protocol) {
        incompatible.add(peerId)
        if (isHost() && ['peek', 'join', 'resume'].includes(msg.k)) {
          send({ k: 'incompatible' }, peerId)
        } else if ((!state || wantsHost) && ['preview', 'st', 'resumeState', 'resumeDenied', 'incompatible'].includes(msg.k)) {
          rejectRoom()
        }
        return
      }
      if (incompatible.has(peerId)) return
      if (msg.version) versions.set(peerId, msg.version)
      switch (msg.k) {
        case 'st':
        case 'resumeState':
          receiveSnapshot(msg, peerId)
          break
        case 'peek':
          if (isHost()) reply(peerId)
          break
        case 'resume':
          if (!isHost() || state.replacedIds?.includes(peerId)) return
          if (state.hostKey === msg.hostKey) send({ k: 'resumeState', state }, peerId)
          else send({ k: 'resumeDenied', room }, peerId)
          break
        case 'resumeDenied':
          if (wantsHost && !state && msg.room === room) {
            wantsHost = false
            clearTimeout(restoreTimer)
            lookup(peerId)
          }
          break
        case 'preview': {
          const inc = msg.state
          if (wantsHost) {
            send({ k: 'resume', hostKey }, peerId)
            return
          }
          if (isHost()) return
          if (preview) {
            if (discovered && inc.seq <= discovered.seq) return
            discovered = inc
            stopLookup()
            setStatus('peer')
            emit()
          } else if (!state || status === 'host-left' || !inc.peers[id]) {
            send({ k: 'join', memberKey, name }, peerId)
          }
          break
        }
        case 'join':
          if (isHost()) register(peerId, msg.name, msg.memberKey)
          break
        case 'act':
          if (!isHost() || !state.peers[peerId] || !msg.a || !(msg.n > (lastAct.get(peerId) ?? 0))) return
          lastAct.set(peerId, msg.n)
          hostApply(msg.a, peerId)
          break
      }
    },

    onPeerJoin(peerId) {
      if (connected.has(peerId) || status === 'incompatible') return
      connected.add(peerId)
      if (isHost()) {
        lookup(peerId) // a provisional restored host checks for a newer incumbent
        reply(peerId)
      } else lookup(peerId)
    },

    onPeerLeave(peerId) {
      if (!connected.delete(peerId)) return
      versions.delete(peerId)
      incompatible.delete(peerId)
      if (!state) {
        if (discovered?.hostId === peerId) {
          discovered = null
          setStatus('connecting')
          emit()
          awaitRoom()
        }
        return
      }
      if (peerId !== state.hostId) {
        if (isHost()) hostApply({ type: 'removePeer', peerId }, id)
        return
      }
      const availablePeers = Object.fromEntries(Object.entries(state.peers).filter(([pid]) =>
        pid === id || (connected.has(pid) && !incompatible.has(pid))))
      if (state.peers[id] && nextHostId(availablePeers, id, peerId) === id) {
        state.keyHolder ??= peerId
        state.hostId = id
        apply({ type: 'removePeer', peerId }, id)
        state.seq++
        setStatus('host')
        publish()
      } else {
        setStatus('host-left')
      }
    },

    confirmJoin() {
      if (!preview || !discovered) return false
      const { hostId } = discovered
      preview = false
      discovered = null
      setStatus('connecting')
      emit()
      send({ k: 'join', memberKey, name }, hostId)
      if (!state) awaitRoom()
      return true
    },

    submit(action) {
      if (!state?.peers[id] || status === 'host-left') return false
      if (isHost()) return hostApply(action, id)
      send({ k: 'act', a: action, n: ++actSeq }, state.hostId)
      return true
    },

    destroy() {
      stopLookup()
      clearTimeout(restoreTimer)
    },
  }
}
