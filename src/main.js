// Bootstrap: hash routing (#room=CODE), network, session, UI, persistence, timer.
import { connect, roomCode } from './net.js'
import { createSession } from './protocol.js'
import { newHostKey } from './state.js'
import { renderApp, bindUI, readTheme, applyTheme } from './ui.js'
import { toMarkdown } from './export.js'

const root = document.getElementById('app')
const ui = { room: null, drafts: {}, weatherEmoji: null, editingCard: null, editingGroup: null, preview: null, theme: readTheme() }
let session = null
let net = null

applyTheme(ui.theme) // keep <html data-theme> in sync with the saved choice

const NAME_KEY = 'tergo:name'
ui.drafts.name = localStorage.getItem(NAME_KEY) || ''
ui.drafts.joinName = ui.drafts.name

const persistKey = room => 'tergo:state:' + room

function start(room, hostKey = null) {
  if (session) session.destroy()
  if (net) net.leave()
  ui.room = room
  hostKey = hostKey || newHostKey() // every tab gets a key; only the room's key claims host
  const params = new URLSearchParams()
  params.set('room', room)
  params.set('host', hostKey)
  history.replaceState(null, '', '#' + params.toString())

  session = createSession({
    selfId: null, // set below once transport exists
    room,
    hostKey,
    send: msg => net.send(msg),
    restore: () => { try { return JSON.parse(localStorage.getItem(persistKey(room))) } catch { return null } },
    persist: st => { try { localStorage.setItem(persistKey(room), JSON.stringify(st)) } catch {} },
    onChange: () => { syncUrl(); renderApp(root, session, ui) },
    onStatus: () => { syncUrl(); renderApp(root, session, ui) },
  })

  net = connect(room, {
    onMessage: (m, p) => session.onMessage(m, p),
    onPeerJoin: p => session.onPeerJoin(p),
    onPeerLeave: p => session.onPeerLeave(p),
  })
  session.selfId = net.selfId
  session.attach()
  renderApp(root, session, ui)
}

// Keep the host key in the URL exactly while this tab is the host, so a
// refresh/reopen re-identifies as host. Guests' URLs get it stripped (and the
// invite link never carries it — see copyLink in ui.js).
function syncUrl() {
  const st = session?.state
  if (!st) return
  const params = new URLSearchParams(location.hash.slice(1))
  const want = session.status === 'host' && st.hostKey ? st.hostKey : null
  if ((params.get('host') || null) !== want) {
    if (want) params.set('host', want)
    else params.delete('host')
    history.replaceState(null, '', '#' + params.toString())
  }
}

function boot() {
  const params = new URLSearchParams(location.hash.slice(1))
  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
  const hostKey = params.get('host') || null
  if (room) start(room, hostKey)
  else { ui.room = null; renderApp(root, session, ui) }
}

const hooks = {
  createRoom(name) {
    localStorage.setItem(NAME_KEY, name)
    ui.drafts.name = name
    start(roomCode(), newHostKey())
    session.submit({ type: 'setName', name })
  },
  joinRoom(code, name) {
    if (!code) return
    localStorage.setItem(NAME_KEY, name)
    ui.drafts.name = name
    // mezzanine first: peek at the room (who's in, what stage) before joining
    ui.preview = { code, name }
    start(code) // fresh random key; claims host only if this tab created the room
  },
  cancelPreview() {
    if (session) session.destroy()
    if (net) net.leave()
    session = null; net = null
    ui.room = null; ui.preview = null
    history.replaceState(null, '', location.pathname + location.search)
    renderApp(root, session, ui)
  },
}

// UI-facing facade over the session (bindUI expects this shape)
const facade = {
  get state() { return session?.state },
  get status() { return session?.status || 'connecting' },
  get selfId() { return session?.selfId },
  submit: a => session?.submit(a),
}
bindUI(root, facade, ui, hooks)

// discussion timer tick (updates only the timer text, no full re-render)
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

// debug/testing handle
window.__tergo = {
  get session() { return session },
  get ui() { return ui },
  start,
  exportMd: () => (session?.state ? toMarkdown(session.state) : ''),
}
