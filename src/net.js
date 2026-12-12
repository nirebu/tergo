// WebRTC transport via trystero. Signaling rides on free public infrastructure
// (BitTorrent trackers + Nostr relays) — no server of ours anywhere — and all
// retro traffic flows peer-to-peer afterwards. Joining the same room over both
// strategies gives redundant signaling; trystero keeps a full mesh and dedups
// peers by id, so each pair connects over whichever transport signals first.
import { joinRoom as joinTorrent, selfId } from 'trystero/torrent'
import { joinRoom as joinNostr } from 'trystero/nostr'

export const APP_ID = 'tergo-v1'

const TRACKERS = ['wss://tracker.openwebtorrent.com', 'wss://tracker.webtorrent.dev']
const NOSTR_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://nostr.mom', 'wss://relay.nostr.band']

export function connect(roomCode, handlers) {
  const roomId = 'room-' + roomCode
  const rooms = [
    joinTorrent({ appId: APP_ID, relayUrls: TRACKERS }, roomId),
    joinNostr({ appId: APP_ID, relayUrls: NOSTR_RELAYS }, roomId),
  ]
  for (const room of rooms) {
    const [sendMsg, onMsg] = room.makeAction('msg')
    onMsg((data, peerId) => handlers.onMessage(data, peerId))
    room.onPeerJoin(id => handlers.onPeerJoin(id))
    room.onPeerLeave(id => handlers.onPeerLeave(id))
    // send over every transport we have a peer on
    const origSend = sendMsg
    room.__send = origSend
  }
  return {
    selfId,
    send: msg => { for (const room of rooms) room.__send(msg) },
    leave: () => rooms.forEach(r => r.leave()),
  }
}

export function roomCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let s = ''
  const bytes = new Uint8Array(5)
  crypto.getRandomValues(bytes)
  for (const b of bytes) s += A[b % A.length]
  return s
}
