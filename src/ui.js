// Vanilla-JS rendering. Full re-render on every state change (state is small);
// ephemeral UI state (drafts, editing) lives in `ui` so re-renders don't wipe it.
import {
  COLUMNS, STAGES, STAGE_LABELS, WEATHERS, voteCount, votesRemaining, totalCast,
  votesVisible, visibleCards, sortedByVotes, weatherVisible,
} from './state.js'
import { toMarkdown, toJson } from './export.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
// truncate at a word boundary so labels never cut mid-word
const snip = (s, n) => { s = String(s); return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…' }
// clipboard with fallback for non-secure contexts (file://)
function copyText(t) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(t)
  const ta = document.createElement('textarea')
  ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  try { document.execCommand('copy') } catch {}
  ta.remove()
}
// transient "copied" feedback on the clicked button
const flash = (el, txt) => { const old = el.textContent; el.textContent = txt; el.disabled = true; setTimeout(() => { el.textContent = old; el.disabled = false }, 1200) }
// vote budget pips: filled = remaining, hollow = spent
const pips = (on, total) => `<span class="pips" title="${on} of ${total}">${'<i class="on"></i>'.repeat(Math.max(0, on))}${'<i></i>'.repeat(Math.max(0, total - on))}</span>`
const colDef = id => COLUMNS.find(c => c.id === id)
const peerName = (st, id) => st.peers[id]?.name || 'someone'
const isHost = (session) => session.state?.hostId === session.selfId

// --- color theme (light / system / dark), persisted locally -----------------
export const THEME_KEY = 'tergo:theme'
export const THEMES = [
  { id: 'light', icon: '☀', label: 'Light' },
  { id: 'system', icon: '◐', label: 'System' },
  { id: 'dark', icon: '☾', label: 'Dark' },
]
export function readTheme() { try { return localStorage.getItem(THEME_KEY) || 'system' } catch { return 'system' } }
export function applyTheme(t) { document.documentElement.dataset.theme = t }

// 3-step segmented switch; data-theme on <html> drives the CSS (see styles.css)
function themeSwitch(ui) {
  return `<div class="themeswitch" role="group" aria-label="Color theme">${THEMES.map(t =>
    `<button data-act="setTheme" data-theme="${t.id}" class="${ui.theme === t.id ? 'on' : ''}" aria-pressed="${ui.theme === t.id}" title="${t.label} theme"><span class="ticon" aria-hidden="true">${t.icon}</span>${t.label}</button>`
  ).join('')}</div>`
}

// ---------------------------------------------------------------------------
// Full re-render on every state change. To keep typing smooth when a peer's
// update lands mid-edit, capture focus + caret + scroll before replacing the
// DOM and restore them right after.
export function renderApp(root, session, ui) {
  const active = document.activeElement
  const focusDraft = active && root.contains(active) && active.dataset?.draft ? active.dataset.draft : null
  const caret = focusDraft && 'selectionStart' in active ? { s: active.selectionStart, e: active.selectionEnd } : null
  const scrollY = window.scrollY
  if (ui.preview) { renderPreview(root, session, ui) } else if (!ui.room) { renderLanding(root, ui) } else { renderRoom(root, session, ui) }
  if (focusDraft) {
    const el = root.querySelector(`[data-draft="${CSS.escape(focusDraft)}"]`)
    if (el) {
      el.focus({ preventScroll: true })
      if (caret && el.setSelectionRange) { try { el.setSelectionRange(caret.s, caret.e) } catch {} }
    }
  }
  window.scrollTo(0, scrollY)
}

function renderRoom(root, session, ui) {
  const st = session?.state
  const status = statusText(session)
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">tergo</div>
      <div class="roomchip" title="Room code">
        <span class="lbl">room</span><b id="roomCode">${esc(ui.room)}</b>
        <button data-act="copyCode" title="Copy room code" aria-label="Copy room code">copy</button>
        <button data-act="copyLink" title="Copy invite link" aria-label="Copy invite link">link</button>
      </div>
      ${themeSwitch(ui)}
      ${st ? stepper(st, session) : ''}
    </header>
    <div class="layout">
      <main id="view">${st ? stageView(st, session, ui) : '<div class="dim pad">connecting to room…</div>'}</main>
      <aside class="sidebar">
        <h3>People</h3>
        ${st ? peopleList(st, session) : '<span class="dim">connecting…</span>'}
        ${status ? `<p class="status dim" id="statusLine">${esc(status)}</p>` : ''}
      </aside>
    </div>
  `
}

// connected users: vertical list in the right sidebar (horizontal strip on
// narrow screens — see the media query in styles.css)
function peopleList(st, session) {
  return `<ul class="people">${Object.values(st.peers).map(p => {
    const w = st.weather[p.id]
    const wTag = w ? `<span class="w">${weatherVisible(st) ? w.emoji : '✓'}</span>` : ''
    return `<li style="--c:${p.color}"><i></i><span class="pname">${esc(p.name)}</span>${p.id === st.hostId ? '<span class="hosttag">host</span>' : ''}${wTag}</li>`
  }).join('')}</ul>`
}

function statusText(session) {
  // the host tag in the People list marks the host, and listed peers are
  // connected by definition — only transient states get a status line
  if (session.status === 'host' || session.status === 'peer') return ''
  const map = {
    connecting: 'connecting — if you are first, you become the host',
    'host-left': 'host left — electing a new host…',
  }
  return map[session.status] || session.status
}

function stepper(st, session) {
  const cur = STAGES.indexOf(st.stage)
  const host = isHost(session)
  return `<nav class="stepper" aria-label="Retro stages">${STAGES.map((s, i) => {
    const cls = `step ${i < cur ? 'done' : ''} ${i === cur ? 'cur' : ''}`
    const mark = `<span class="n">${i < cur ? '✓' : i + 1}</span>${esc(STAGE_LABELS[s])}`
    // the host can click any stage to jump back for consultation
    return host
      ? `<button class="${cls}" data-act="goto" data-stage="${s}" title="Jump to ${esc(STAGE_LABELS[s])}">${mark}</button>`
      : `<span class="${cls}" aria-current="${i === cur ? 'step' : undefined}">${mark}</span>`
  }).join('')}</nav>`
}

// --- landing ---------------------------------------------------------------
function renderLanding(root, ui) {
  root.innerHTML = `
    <header class="topbar">${themeSwitch(ui)}</header>
    <main class="landing">
      <h1>tergo</h1>
      <p class="sub">Calm, staged team retrospectives — no server, no accounts.<br>
      One person opens a room, everyone else joins with the code; it all syncs peer-to-peer.</p>
      <p class="flowline dim">weather report → assess → group → vote → discuss</p>
      <div class="panel joinpanel">
        <div class="nameband">
          <label class="fldlbl" for="nameInput">Your display name</label>
          <input id="nameInput" data-draft="name" maxlength="40" placeholder="e.g. Alice" value="${esc(ui.drafts.name || '')}" required>
          <p class="hint dim">How teammates see you — not a room name.</p>
        </div>
        <form data-form="createRoom" class="half">
          <div class="body">
            <h2>Start a new retro</h2>
            <p class="hint dim">You’ll host the room and get an 8-character code to share.</p>
          </div>
          <button class="primary">Create room →</button>
        </form>
        <form data-form="joinCode" class="half">
          <div class="body">
            <h2>Join with a code</h2>
            <label class="fldlbl" for="joinCodeInput">Room code</label>
            <input id="joinCodeInput" data-draft="joinCode" placeholder="8 characters" maxlength="8" style="text-transform:uppercase" required>
            <p class="hint dim">The code the host shared — or just open their invite link.</p>
          </div>
          <button class="primary">Join →</button>
        </form>
      </div>
    </main>`
}

// --- join mezzanine ---------------------------------------------------------
// Shown after entering a room code, before committing: who is already in the
// room and what stage the retro is at. Invite-link URLs skip this.
function renderPreview(root, session, ui) {
  const st = session?.state
  const p = ui.preview
  const others = st ? Object.values(st.peers).filter(x => x.id !== session.selfId) : []
  root.innerHTML = `
    <header class="topbar">${themeSwitch(ui)}</header>
    <main class="landing preview">
      <h1 class="preview-mark">tergo</h1>
      <div class="panel preview-card">
        <span class="preview-lbl">Room</span>
        <div class="bigcode">${esc(p.code)}</div>
        ${st ? `
          <p class="preview-stage">${st.stage === 'lobby' ? 'Not started yet' : 'Retro in progress'} — <b>${esc(STAGE_LABELS[st.stage])}</b></p>
          <nav class="stepper">${STAGES.map((s, i) => {
            const cur = STAGES.indexOf(st.stage)
            return `<span class="step ${i < cur ? 'done' : ''} ${i === cur ? 'cur' : ''}"><span class="n">${i < cur ? '✓' : i + 1}</span>${esc(STAGE_LABELS[s])}</span>`
          }).join('')}</nav>
          ${others.length ? `
            <div class="peers">${others.map(x => {
              const w = st.weather[x.id]
              return `<span class="chip" style="--c:${x.color}"><i></i>${esc(x.name)}${x.id === st.hostId ? ' <span class="hosttag">host</span>' : ''}${w ? ' ' + (weatherVisible(st) ? w.emoji : '✓') : ''}</span>`
            }).join('')}</div>` : ''}
        ` : '<p class="dim pad-sm">Looking up room…</p>'}
        <div class="preview-actions">
          <button class="ghost" data-act="cancelPreview">← Back</button>
          <button class="primary" data-act="confirmJoin">Join as ${esc(p.name || 'anon')} →</button>
        </div>
      </div>
    </main>`
}

// --- stage views -----------------------------------------------------------
function stageView(st, session, ui) {
  switch (st.stage) {
    case 'lobby': return lobbyView(st, session, ui)
    case 'weather': return weatherView(st, session, ui)
    case 'assess': return assessView(st, session, ui)
    case 'group': return groupView(st, session, ui)
    case 'vote': return voteView(st, session, ui)
    case 'discuss': return discussView(st, session, ui)
    case 'done': return doneView(st, session, ui)
  }
  return ''
}

function hostBar(st, session, label) {
  if (!isHost(session)) return `<p class="dim">Waiting for the host to advance…</p>`
  const i = STAGES.indexOf(st.stage)
  const back = i > 0 ? `<button data-act="back" title="Back to ${esc(STAGE_LABELS[STAGES[i - 1]])}">← ${esc(STAGE_LABELS[STAGES[i - 1]])}</button>` : ''
  return `<div class="hostbar row">${back}<button class="primary" data-act="next">${esc(label)} →</button></div>`
}

function lobbyView(st, session, ui) {
  const host = isHost(session)
  return `
    <section class="panel">
      <h2>Lobby — room ${esc(st.room)}</h2>
      <div class="namebox">
        <span class="fldlbl">Your display name</span>
        <form data-form="setName" class="inline">
          <input data-draft="name" maxlength="40" placeholder="e.g. Alice" value="${esc(st.peers[session.selfId]?.name && st.peers[session.selfId].name !== 'anon' ? st.peers[session.selfId].name : ui.drafts.name || '')}">
          <button>Save name</button>
        </form>
      </div>
      ${host ? `
      <div class="settings">
        <span class="fldlbl">Retro settings</span>
        <div class="setrows">
          <label class="setrow"><span class="setlbl">Votes per person</span><input type="number" min="1" max="20" data-setting="votesPerPerson" value="${st.settings.votesPerPerson}"></label>
          <label class="setrow"><span class="setlbl">Discussion timer (min)</span><input type="number" min="1" max="60" data-setting="timerMinutes" value="${st.settings.timerMinutes}"></label>
          <label class="setrow"><span class="setlbl">Allow voting for own cards</span><input type="checkbox" data-setting="allowSelfVote" ${st.settings.allowSelfVote ? 'checked' : ''}></label>
        </div>
      </div>` : ''}
      ${hostBar(st, session, 'Start retro — weather report')}
    </section>`
}

function weatherView(st, session, ui) {
  const mine = st.weather[session.selfId]
  const revealed = st.weatherRevealed === true
  const shown = weatherVisible(st)
  // most common pick — the "overall" weather, shown once revealed
  const counts = {}
  for (const w of Object.values(st.weather)) counts[w.emoji] = (counts[w.emoji] || 0) + 1
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return `
    <section class="panel">
      <h2>Weather report</h2>
      <p class="dim weathertip">${revealed
        ? 'Weather revealed — picks are locked.'
        : 'Pick your weather — it saves right away and stays changeable until the host reveals.'}</p>
      <div class="weatherctl">
        <div class="weatherpick">${WEATHERS.map(w =>
          `<button class="wbtn ${mine?.emoji === w ? 'sel' : ''}" data-act="pickWeather" data-emoji="${w}" ${revealed ? 'disabled' : ''} aria-pressed="${mine?.emoji === w}">${w}</button>`).join('')}</div>
        <div class="weather-scale" aria-hidden="true"></div>
      </div>
      ${revealed && top ? `<p class="weather-overall">Overall: <span class="w">${top[0]}</span> <span class="dim">(${top[1]} of ${Object.keys(st.peers).length})</span></p>` : ''}
      <ul class="weatherlist">${Object.values(st.peers).map(p => {
        const w = st.weather[p.id]
        const chip = `<span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}</span>`
        if (!shown) return `<li>${chip} ${w ? '<span class="dim">checked in ✓</span>' : '<span class="dim">…</span>'}</li>`
        return `<li>${chip} ${w ? `${w.word ? `<span class="dim">${esc(w.word)}</span> ` : ''}<span class="w">${w.emoji}</span>` : '<span class="dim">—</span>'}</li>`
      }).join('')}</ul>
      ${weatherHostBar(st, session)}
    </section>`
}

// Host flow: reveal the overall weather first; once revealed the button only
// advances to the next stage.
function weatherHostBar(st, session) {
  const i = STAGES.indexOf(st.stage)
  const back = i > 0 ? `<button data-act="back" title="Back to ${esc(STAGE_LABELS[STAGES[i - 1]])}">← ${esc(STAGE_LABELS[STAGES[i - 1]])}</button>` : ''
  if (!isHost(session)) return `<p class="dim">${st.weatherRevealed ? 'Waiting for the host to start assessing…' : 'Waiting for the host to reveal the weather…'}</p>`
  return st.weatherRevealed
    ? `<div class="hostbar row">${back}<button class="primary" data-act="next">Start assessing →</button></div>`
    : `<div class="hostbar row">${back}<button class="primary" data-act="revealWeather">Reveal weather →</button></div>`
}

function cardEl(st, session, ui, c, opts = {}) {
  const col = colDef(c.column)
  const open = votesVisible(st)
  const votes = voteCount(st, c.id)
  const myRaw = st.votes[session.selfId]?.[c.id]
  const myN = typeof myRaw === 'number' ? myRaw : (myRaw ? 1 : 0)
  const voters = open ? Object.entries(st.votes).filter(([, v]) => v[c.id]).map(([pid]) => st.peers[pid]).filter(Boolean) : []
  if (ui.editingCard === c.id) {
    return `<div class="card editing" style="--c:${col.color}">
      <form data-form="saveCard" data-id="${c.id}">
        <textarea data-draft="edit:${c.id}" rows="3" maxlength="500">${esc(c.text)}</textarea>
        <div class="row"><button class="primary sm">Save</button><button type="button" class="sm" data-act="cancelEdit">Cancel</button></div>
      </form></div>`
  }
  return `<div class="card ${opts.votable ? 'votable' : ''} ${myN ? 'myvote' : ''}" style="--c:${col.color}"
      ${opts.draggable ? 'draggable="true" data-card="' + c.id + '"' : ''}
      ${opts.clickAct ? `data-act="${opts.clickAct}" data-id="${c.id}" role="button" tabindex="0"` : ''}>
    ${st.stage === 'assess' ? '' : `<span class="coltag">${col.label}</span>`}
    <p>${esc(c.text)}</p>
    <div class="meta">
      <span class="author" style="--c:${st.peers[c.authorId]?.color || '#888'}">${esc(peerName(st, c.authorId))}</span>
      ${open && votes ? `<span class="votes">${votes} vote${votes > 1 ? 's' : ''}${voters.length ? ' · ' + voters.map(v => esc(v.name)).join(', ') : ''}</span>` : ''}
      ${opts.votable ? `<span class="votestep" title="Your votes on this card"><button class="sm" data-act="unvote" data-id="${c.id}" ${myN > 0 && !st.votesOpen ? '' : 'disabled'} aria-label="Remove one vote from this card">−</button><b>${myN}</b><button class="sm" data-act="vote" data-id="${c.id}" ${st.votesOpen || votesRemaining(st, session.selfId) <= 0 ? 'disabled' : ''} aria-label="Add one vote to this card">+</button></span>` : ''}
      ${opts.editable ? `<span class="tools"><button class="sm" data-act="editCard" data-id="${c.id}">edit</button><button class="sm" data-act="deleteCard" data-id="${c.id}">delete</button></span>` : ''}
    </div>
  </div>`
}

function assessView(st, session, ui) {
  const mine = visibleCards(st, session.selfId)
  return `
    <section>
      <div class="board">
        ${COLUMNS.map(col => {
          const cards = mine.filter(c => c.column === col.id)
          return `<div class="col" style="--c:${col.color}">
            <h3>${col.label}</h3>
            <form data-form="addCard" data-column="${col.id}" class="addcard">
              <textarea data-draft="col:${col.id}" rows="2" maxlength="500" placeholder="add a card…" required>${esc(ui.drafts['col:' + col.id] || '')}</textarea>
              <button class="sm">Add</button>
            </form>
            <div class="cards">${cards.map(c => cardEl(st, session, ui, c, { editable: true })).join('')}</div>
          </div>`
        }).join('')}
      </div>
      ${hostBar(st, session, 'Reveal all cards & group')}
    </section>`
}

function groupView(st, session, ui) {
  const ungrouped = st.cards.filter(c => !c.groupId)
  return `
    <section>
      <div class="toolbar">
        ${isHost(session) ? '<button data-act="autoGroup">Auto-group similar</button>' : ''}
        <form data-form="newGroup" class="inline"><input data-draft="newGroupTitle" maxlength="120" placeholder="new group title"><button class="sm">+ Group</button></form>
      </div>
      <div id="ungrouped" class="dropzone" data-group="">
        <h3>Ungrouped</h3>
        <div class="cards">${ungrouped.map(c => cardEl(st, session, ui, c, { draggable: true, editable: true })).join('') || '<div class="empty">all cards are grouped</div>'}</div>
      </div>
      <div class="groups">
        ${st.groups.map(g => {
          const cards = st.cards.filter(c => c.groupId === g.id)
          return `<div class="groupbox dropzone" data-group="${g.id}">
            <div class="ghead">
              ${ui.editingGroup === g.id
                ? `<form data-form="renameGroup" data-id="${g.id}" class="inline"><input data-draft="ren:${g.id}" maxlength="120" value="${esc(g.title)}"><button class="sm">Save</button></form>`
                : `<h3 data-act="editGroup" data-id="${g.id}" title="rename">${esc(g.title)}</h3>`}
              <button class="sm" data-act="deleteGroup" data-id="${g.id}">remove</button>
            </div>
            <div class="cards">${cards.map(c => cardEl(st, session, ui, c, { draggable: true, editable: true })).join('') || '<div class="empty">drop cards here</div>'}</div>
          </div>`
        }).join('')}
      </div>
      ${hostBar(st, session, 'Start voting')}
    </section>`
}

function voteView(st, session, ui) {
  const remaining = votesRemaining(st, session.selfId)
  const open = votesVisible(st)
  const peerList = Object.values(st.peers)
  const votedNames = peerList.filter(p => totalCast(st, p.id) > 0).map(p => p.name)
  const groups = [...st.groups]
  const loose = st.cards.filter(c => !c.groupId)
  const groupCard = g => st.cards.filter(c => c.groupId === g.id)
  const totalVotes = peerList.reduce((n, p) => n + totalCast(st, p.id), 0)
  const topCard = sortedByVotes(st).find(c => voteCount(st, c.id) > 0)
  const topN = topCard ? voteCount(st, topCard.id) : 0
  return `
    <section>
      <div class="votebar">
        <span>Your votes</span>
        <b id="votesLeft">${remaining}</b><span class="dim">/ ${st.settings.votesPerPerson} left</span>
        ${pips(remaining, st.settings.votesPerPerson)}
        ${st.settings.allowSelfVote ? '' : '<span class="dim">No voting for your own cards.</span>'}
      </div>
      <p class="dim">${open
        ? 'Votes revealed — voting is locked.'
        : `Votes stay hidden until the host reveals them (${votedNames.length}/${peerList.length} voted${votedNames.length ? ': ' + esc(votedNames.join(', ')) : ''}).`}</p>
      ${open && topCard ? `<p class="vote-overall">Overall: <b>${topN}</b> vote${topN > 1 ? 's' : ''} on “${esc(snip(topCard.text, 60))}” <span class="dim">· ${totalVotes} cast</span></p>` : ''}
      ${isHost(session) ? `
      <div class="panel hosttools">
        <label>Votes per person
          <input type="number" min="1" max="20" data-setting="votesPerPerson" value="${st.settings.votesPerPerson}">
        </label>
      </div>` : ''}
      ${groups.map(g => `
        <h3 class="gtitle">${esc(g.title)}</h3>
        <div class="cards">${groupCard(g).map(c => cardEl(st, session, ui, c, { votable: true })).join('')}</div>`).join('')}
      ${loose.length ? `<h3 class="gtitle">Ungrouped</h3><div class="cards">${loose.map(c => cardEl(st, session, ui, c, { votable: true })).join('')}</div>` : ''}
      ${voteHostBar(st, session)}
    </section>`
}

// Host flow: reveal the overall votes first; once revealed the button only
// advances to the next stage.
function voteHostBar(st, session) {
  const i = STAGES.indexOf(st.stage)
  const back = i > 0 ? `<button data-act="back" title="Back to ${esc(STAGE_LABELS[STAGES[i - 1]])}">← ${esc(STAGE_LABELS[STAGES[i - 1]])}</button>` : ''
  if (!isHost(session)) return `<p class="dim">${st.votesOpen ? 'Waiting for the host to continue…' : 'Waiting for the host to reveal the votes…'}</p>`
  return st.votesOpen
    ? `<div class="hostbar row">${back}<button class="primary" data-act="next">See results &amp; discuss →</button></div>`
    : `<div class="hostbar row">${back}<button class="primary" data-act="endVote">Reveal votes →</button></div>`
}

function discussView(st, session, ui) {
  const sorted = sortedByVotes(st)
  const cur = st.discussing ? st.cards.find(c => c.id === st.discussing) : null
  const curIdx = cur ? sorted.findIndex(c => c.id === cur.id) : -1
  const next = sorted[curIdx + 1] || sorted[0]
  const notes = st.notes.filter(n => n.cardId === st.discussing)
  return `
    <section>
      ${cur ? `
      <div class="highlight" id="highlight">
        <div class="hl-head"><span class="dot"></span><b>Now discussing</b>
          <span class="timer" id="timerText"></span>
          <button class="sm ghost" data-act="clearDiscussing">✕ clear</button>
        </div>
        <div class="timerbar"><i id="timerBar"></i></div>
        <p class="hl-text">${esc(cur.text)}</p>
        <div class="meta"><span class="author" style="--c:${st.peers[cur.authorId]?.color || '#888'}">${esc(peerName(st, cur.authorId))}</span>
          <span class="votes">${voteCount(st, cur.id)} vote${voteCount(st, cur.id) > 1 ? 's' : ''}</span>
          <span class="coltag">${esc(colDef(cur.column).label)}</span></div>
        <ul class="notes">${notes.map(n => `<li>${esc(n.text)} <span class="dim">— ${esc(peerName(st, n.authorId))}</span></li>`).join('') || '<li class="dim">no notes yet</li>'}</ul>
        <form data-form="note" class="inline"><input data-draft="note" maxlength="1000" placeholder="add a note for this card…"><button class="sm">Note</button></form>
      </div>` : ''}
      <div class="row">
        ${next ? `<button data-act="discuss" data-id="${next.id}">${cur ? '▶ Next up: ' : '▶ Start with: '}${esc(snip(next.text, 60))} (${voteCount(st, next.id)} votes)</button>` : ''}
      </div>
      <h3>All cards, by votes</h3>
      <div class="cards">${sorted.map(c => cardEl(st, session, ui, c, { clickAct: 'discuss' })).join('')}</div>
      <div class="panel actionitems">
        <h3>Action items</h3>
        ${st.actionItems.length ? `<ul>${st.actionItems.map(a => `<li class="${a.done ? 'done' : ''}">
          <button class="sm ghost" data-act="toggleAction" data-id="${a.id}" title="Mark done">${a.done ? '☑' : '☐'}</button>
          ${esc(a.text)} <span class="dim">— ${esc(peerName(st, a.authorId))}</span>
          <button class="sm ghost rm" data-act="deleteAction" data-id="${a.id}">remove</button></li>`).join('')}</ul>` : '<div class="empty">no action items yet</div>'}
        <form data-form="actionItem" class="inline" style="margin-top:12px"><input data-draft="actionText" maxlength="500" placeholder="new action item…"><button class="sm">Add</button></form>
      </div>
      ${hostBar(st, session, 'Finish & summarize')}
    </section>`
}

function doneView(st, session, ui) {
  const md = () => toMarkdown(st)
  return `
    <section class="panel summary">
      <h2>Retro summary — room ${esc(st.room)}</h2>
      <div class="row">
        <button data-act="exportMd">⬇ Markdown</button>
        <button data-act="exportJson">⬇ JSON</button>
        <button data-act="copyMd">Copy Markdown</button>
      </div>
      <h3>Weather</h3>
      <ul class="weatherlist">${Object.values(st.peers).map(p => { const w = st.weather[p.id]; return `<li><span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}</span> ${w ? `${w.word ? `<span class="dim">${esc(w.word)}</span> ` : ''}<span class="w">${w.emoji}</span>` : '<span class="dim">—</span>'}</li>` }).join('')}</ul>
      <h3>What we discussed</h3>
      ${[...st.groups].map(g => {
        const cards = st.cards.filter(c => c.groupId === g.id)
        if (!cards.length) return ''
        return `<h4>${esc(g.title)}</h4><ul>${sortByVotesLocal(st, cards).map(c => `<li>${esc(c.text)} — ${voteCount(st, c.id)} vote${voteCount(st, c.id) > 1 ? 's' : ''} <span class="dim">(${esc(peerName(st, c.authorId))})</span></li>`).join('')}</ul>`
      }).join('')}
      ${(() => { const loose = st.cards.filter(c => !c.groupId); return loose.length ? `<h4>Ungrouped</h4><ul>${sortByVotesLocal(st, loose).map(c => `<li>${esc(c.text)} — ${voteCount(st, c.id)} vote${voteCount(st, c.id) > 1 ? 's' : ''}</li>`).join('')}</ul>` : '' })()}
      <h3>Action items</h3>
      ${st.actionItems.length ? `<ul>${st.actionItems.map(a => `<li class="${a.done ? 'done' : ''}">${a.done ? '☑' : '☐'} ${esc(a.text)} <span class="dim">— ${esc(peerName(st, a.authorId))}</span></li>`).join('')}</ul>` : '<p class="dim">none</p>'}
    </section>`
}

function sortByVotesLocal(st, cards) {
  return [...cards].sort((a, b) => voteCount(st, b.id) - voteCount(st, a.id) || a.createdAt - b.createdAt)
}

// ---------------------------------------------------------------------------
// Event wiring (delegated, attached once)
export function bindUI(root, session, ui, hooks) {
  root.addEventListener('input', e => {
    const k = e.target.dataset.draft
    if (k) ui.drafts[k] = e.target.value
  })
  root.addEventListener('change', e => {
    const k = e.target.dataset.setting
    if (k && session.state) {
      const v = e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value)
      session.submit({ type: 'updateSettings', [k]: v })
    }
  })
  root.addEventListener('submit', e => {
    e.preventDefault()
    const form = e.target
    const d = Object.fromEntries(new FormData(form).entries())
    const type = form.dataset.form
    const val = key => ui.drafts[key] ?? d[key] ?? ''
    switch (type) {
      case 'createRoom': {
        // the name field lives outside both forms, so guard emptiness here
        const name = val('name').trim()
        if (!name) { root.querySelector('#nameInput')?.focus(); return }
        hooks.createRoom(name)
        break
      }
      case 'joinCode': {
        const name = val('name').trim()
        if (!name) { root.querySelector('#nameInput')?.focus(); return }
        hooks.joinRoom((val('joinCode') || '').trim().toUpperCase(), name)
        break
      }
      case 'setName': session.submit({ type: 'setName', name: val('name') }); ui.drafts.name = ''; break
      case 'addCard': {
        const text = val('col:' + form.dataset.column)
        if (text.trim()) session.submit({ type: 'addCard', column: form.dataset.column, text })
        ui.drafts['col:' + form.dataset.column] = ''
        break
      }
      case 'saveCard': session.submit({ type: 'editCard', cardId: form.dataset.id, text: val('edit:' + form.dataset.id) }); ui.editingCard = null; break
      case 'newGroup': session.submit({ type: 'createGroup', title: val('newGroupTitle') }); ui.drafts.newGroupTitle = ''; break
      case 'renameGroup': session.submit({ type: 'renameGroup', groupId: form.dataset.id, title: val('ren:' + form.dataset.id) }); ui.editingGroup = null; break
      case 'note': if (val('note').trim()) session.submit({ type: 'addNote', cardId: session.state.discussing, text: val('note') }); ui.drafts.note = ''; break
      case 'actionItem': if (val('actionText').trim()) session.submit({ type: 'addActionItem', text: val('actionText') }); ui.drafts.actionText = ''; break
    }
    renderApp(root, session, ui)
  })
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]')
    if (!el) return
    const act = el.dataset.act
    const st = session.state
    switch (act) {
      case 'setTheme':
        ui.theme = el.dataset.theme
        try { localStorage.setItem(THEME_KEY, ui.theme) } catch {}
        applyTheme(ui.theme)
        break
      case 'copyCode': copyText(ui.room); flash(el, '✓ copied'); break
      case 'copyLink': // invite link: room code only, never the host key
        copyText(location.origin + location.pathname + '#room=' + ui.room); flash(el, '✓ copied'); break
      case 'copyMd': copyText(st ? toMarkdown(st) : ''); flash(el, '✓ copied'); break
      case 'pickWeather': session.submit({ type: 'setWeather', emoji: el.dataset.emoji }); break
      case 'revealWeather': session.submit({ type: 'revealWeather' }); break
      case 'confirmJoin': {
        const p = ui.preview
        ui.preview = null
        if (p?.name && session.state) session.submit({ type: 'setName', name: p.name })
        break
      }
      case 'cancelPreview': hooks.cancelPreview(); break
      case 'next': {
        if (!st) break
        const i = STAGES.indexOf(st.stage)
        if (i < STAGES.length - 1) session.submit({ type: 'setStage', stage: STAGES[i + 1] })
        break
      }
      case 'back': {
        if (!st) break
        const i = STAGES.indexOf(st.stage)
        if (i > 0) session.submit({ type: 'setStage', stage: STAGES[i - 1] })
        break
      }
      case 'goto': session.submit({ type: 'setStage', stage: el.dataset.stage }); break
      case 'vote': session.submit({ type: 'castVote', cardId: el.dataset.id, delta: 1 }); break
      case 'unvote': session.submit({ type: 'castVote', cardId: el.dataset.id, delta: -1 }); break
      case 'endVote': session.submit({ type: 'endVote' }); break
      case 'editCard': ui.editingCard = el.dataset.id; renderApp(root, session, ui); break
      case 'cancelEdit': ui.editingCard = null; ui.editingGroup = null; renderApp(root, session, ui); break
      case 'deleteCard': session.submit({ type: 'deleteCard', cardId: el.dataset.id }); break
      case 'editGroup': ui.editingGroup = el.dataset.id; renderApp(root, session, ui); break
      case 'deleteGroup': session.submit({ type: 'deleteGroup', groupId: el.dataset.id }); break
      case 'autoGroup': session.submit({ type: 'autoGroup' }); break
      case 'discuss': session.submit({ type: 'setDiscussing', cardId: el.dataset.id }); break
      case 'clearDiscussing': session.submit({ type: 'setDiscussing', cardId: null }); break
      case 'toggleAction': session.submit({ type: 'toggleActionItem', id: el.dataset.id }); break
      case 'deleteAction': session.submit({ type: 'deleteActionItem', id: el.dataset.id }); break
      case 'exportMd': download('retro-' + (st?.room || 'room') + '.md', toMarkdown(st), 'text/markdown'); break
      case 'exportJson': download('retro-' + (st?.room || 'room') + '.json', toJson(st), 'application/json'); break
    }
    renderApp(root, session, ui)
  })
  // keyboard activation for card-like controls (cards carry role="button")
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const el = e.target.closest?.('[data-act][role="button"]')
    if (el) { e.preventDefault(); el.click() }
  })
  // drag & drop for grouping
  root.addEventListener('dragstart', e => {
    const c = e.target.closest('[data-card]')
    if (c) e.dataTransfer.setData('text/plain', c.dataset.card)
  })
  root.addEventListener('dragover', e => {
    const z = e.target.closest('.dropzone')
    if (z) { e.preventDefault(); z.classList.add('over') }
  })
  root.addEventListener('dragleave', e => {
    const z = e.target.closest('.dropzone')
    if (z) z.classList.remove('over')
  })
  root.addEventListener('drop', e => {
    const z = e.target.closest('.dropzone')
    const cardId = e.dataTransfer.getData('text/plain')
    if (z && cardId) {
      e.preventDefault()
      session.submit({ type: 'moveCard', cardId, groupId: z.dataset.group || null })
      renderApp(root, session, ui)
    }
  })
  // make sure no dropzone stays highlighted if a drag is cancelled
  root.addEventListener('dragend', () => root.querySelectorAll('.dropzone.over').forEach(z => z.classList.remove('over')))
}

function download(name, content, mime) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: mime }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
