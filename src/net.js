// WebRTC transport via trystero. Signaling rides on free public infrastructure
// (BitTorrent trackers + Nostr relays) — no server of ours anywhere — and all
// retro traffic flows peer-to-peer afterwards. The two strategies can both
// connect the same pair; presence ends only when the last connection does.
import { joinRoom as joinTorrent, selfId } from 'trystero/torrent'
import { joinRoom as joinNostr } from 'trystero/nostr'

export const APP_ID = 'tergo-v1'

const TRACKERS = ['wss://tracker.openwebtorrent.com', 'wss://tracker.webtorrent.dev']
const NOSTR_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://nostr.mom', 'wss://relay.nostr.band']
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE = new RegExp(`^[${ALPHABET}]{8}$`)

export function isRoomCode(code) {
  return typeof code === 'string' && code.length === 8 && CODE.test(code)
}

export function connect(roomCode, handlers) {
  const roomId = 'room-' + roomCode
  const rooms = [
    joinTorrent({ appId: APP_ID, relayUrls: TRACKERS }, roomId),
    joinNostr({ appId: APP_ID, relayUrls: NOSTR_RELAYS }, roomId),
  ]
  let active = true
  const connections = new Map()
  const transports = rooms.map(room => {
    const peers = new Set()
    const [sendMsg, onMsg] = room.makeAction('msg')
    onMsg((data, id) => { if (active) handlers.onMessage(data, id) })
    room.onPeerJoin(id => {
      if (!active || peers.has(id)) return
      peers.add(id)
      const count = connections.get(id) ?? 0
      connections.set(id, count + 1)
      if (!count) handlers.onPeerJoin(id)
    })
    room.onPeerLeave(id => {
      if (!active || !peers.delete(id)) return
      const count = connections.get(id) - 1
      if (count) connections.set(id, count)
      else {
        connections.delete(id)
        handlers.onPeerLeave(id)
      }
    })
    return { peers, sendMsg }
  })
  return {
    selfId,
    send(msg, target) {
      if (!active) return
      for (const { peers, sendMsg } of transports) {
        if (target === undefined ? peers.size > 0 : peers.has(target)) sendMsg(msg, target)
      }
    },
    leave() {
      active = false
      return Promise.all(rooms.map(room => room.leave()))
    },
  }
}

export function roomCode() {
  let s = ''
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length]
  return s
}
