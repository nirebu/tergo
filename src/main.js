// Bootstrap: hash routing (#room=CODE), network, session, UI, persistence, timer.
import { connect, isRoomCode, roomCode } from './net.js'
import { createSession } from './protocol.js'
import { MAX_NAME, newHostKey } from './state.js'
import { renderApp, bindUI, readTheme, applyTheme } from './ui.js'
import { toMarkdown } from './export.js'

const root = document.getElementById('app')
const NAME_KEY = 'tergo:name'
const ui = { room: null, drafts: { name: localStorage.getItem(NAME_KEY) || '' }, editingCard: null, editingGroup: null, preview: null, theme: readTheme(), invalidInvite: false }
let session = null
let net = null
const closing = new Map()

applyTheme(ui.theme)

const persistKey = room => 'tergo:state:' + room
function keyFor(room) {
  const key = 'tergo:member:' + room
  try {
    const saved = sessionStorage.getItem(key)
    if (saved) return saved
    const memberKey = newHostKey()
    sessionStorage.setItem(key, memberKey)
    return memberKey
  } catch { return null }
}

function writeRoute(room, hostKey) {
  let hash = ''
  if (room) {
    const params = new URLSearchParams({ room })
    if (hostKey) params.set('host', hostKey)
    hash = '#' + params.toString()
  }
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash)
}

function stop() {
  session?.destroy()
  if (net) {
    const room = session.room
    // Trystero caches room instances until both transports finish leaving.
    const done = net.leave().finally(() => closing.delete(room))
    closing.set(room, done)
  }
  session = net = null
}

function start(room, hostKey = null, options = {}) {
  if (!isRoomCode(room)) return
  stop()
  const { name = ui.drafts.name, create = false, preview = false } = options
  ui.room = room
  ui.preview = preview ? { code: room, name } : null
  ui.invalidInvite = false
  ui.editingCard = ui.editingGroup = null
  ui.drafts = { name: ui.drafts.name, joinCode: ui.drafts.joinCode }
  writeRoute(preview ? null : room, hostKey)

  let transport
  const repaint = () => {
    if (session !== current) return
    if (!ui.preview && current.state) {
      writeRoute(room, current.status === 'host' ? current.state.hostKey : null)
    }
    renderApp(root, current, ui)
  }
  const current = createSession({
    selfId: null,
    room, hostKey, memberKey: keyFor(room), name, create, preview,
    send: (msg, target) => transport.send(msg, target),
    restore: () => { try { return JSON.parse(localStorage.getItem(persistKey(room))) } catch { return null } },
    persist: st => { try { localStorage.setItem(persistKey(room), JSON.stringify(st)) } catch {} },
    onChange: repaint,
    onStatus: status => { if (!current.state || status === 'host-left') repaint() },
  })
  session = current
  function openTransport() {
    if (session !== current) return
    transport = net = connect(room, {
      onMessage: current.onMessage,
      onPeerJoin: current.onPeerJoin,
      onPeerLeave: current.onPeerLeave,
    })
    current.selfId = net.selfId
    current.attach()
  }
  const pending = closing.get(room)
  if (pending) pending.then(openTransport)
  else openTransport()
  repaint()
}

function boot() {
  const params = new URLSearchParams(location.hash.slice(1))
  const room = params.get('room')
  const hostKey = params.get('host')
  if (isRoomCode(room) && params.getAll('room').length === 1 &&
      (!params.has('host') || (params.getAll('host').length === 1 && /^[ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{20}$/.test(hostKey)))) {
    start(room, hostKey)
    return
  }
  stop()
  ui.room = ui.preview = null
  ui.invalidInvite = params.has('room') || params.has('host')
  if (ui.invalidInvite) writeRoute(null)
  renderApp(root, session, ui)
}

function rememberName(name) {
  const saved = String(name ?? '').trim().slice(0, MAX_NAME)
  ui.drafts.name = saved
  localStorage.setItem(NAME_KEY, saved)
  return saved
}

const hooks = {
  createRoom(name) {
    start(roomCode(), newHostKey(), { name: rememberName(name), create: true })
  },
  joinRoom(code, name) {
    if (isRoomCode(code)) start(code, null, { name: rememberName(name), preview: true })
  },
  confirmJoin() {
    if (!ui.preview || !session.state) return
    ui.preview = null
    writeRoute(ui.room)
    session.confirmJoin()
  },
  cancelPreview() {
    stop()
    ui.room = ui.preview = null
    ui.invalidInvite = false
    writeRoute(null)
    renderApp(root, session, ui)
  },
  saveName(name) {
    ui.drafts.profileName = rememberName(name)
    session?.submit({ type: 'setName', name: ui.drafts.name })
  },
}

// UI-facing facade over the current session.
const facade = {
  get state() { return session?.state ?? null },
  get status() { return session?.status || 'connecting' },
  get selfId() { return session?.selfId },
  submit: a => session?.submit(a),
}
bindUI(root, facade, ui, hooks)

// Discussion timer tick (updates only the timer text, no full re-render).
setInterval(() => {
  const st = session?.state
  const el = document.getElementById('timerText')
  if (!st || !el || st.stage !== 'discuss' || !st.discussing) return
  const total = st.settings.timerMinutes * 60
  const elapsed = Math.floor((Date.now() - st.discussStartedAt) / 1000)
  const left = Math.max(0, total - elapsed)
  const txt = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  el.textContent = txt
  el.classList.toggle('low', left <= 60 && total > 0)
  const bar = document.getElementById('timerBar')
  if (bar) {
    bar.style.width = (total ? Math.max(0, (left / total) * 100) : 0) + '%'
    bar.classList.toggle('low', left <= 60 && total > 0)
  }
}, 1000)

window.addEventListener('hashchange', boot)
boot()

// Debug/testing handle. start is a lookup, not a way to create a room.
window.__tergo = {
  get session() { return session },
  get ui() { return ui },
  start: (room, hostKey) => start(room, hostKey),
  exportMd: () => (session?.state?.settings ? toMarkdown(session.state) : ''),
}
