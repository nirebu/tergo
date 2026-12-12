// Vanilla-JS rendering. Full re-render on every state change (state is small);
// ephemeral UI state (drafts, editing) lives in `ui` so re-renders don't wipe it.
import {
  COLUMNS, STAGES, STAGE_LABELS, WEATHERS, voteCount, votesRemaining, totalCast,
  votesVisible, visibleCards, sortedByVotes,
} from './state.js'
import { toMarkdown, toJson } from './export.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const colDef = id => COLUMNS.find(c => c.id === id)
const peerName = (st, id) => st.peers[id]?.name || 'someone'
const isHost = (session) => session.state?.hostId === session.selfId

// ---------------------------------------------------------------------------
export function renderApp(root, session, ui) {
  if (!ui.room) { renderLanding(root, ui); return }
  const st = session?.state
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">tergo<span class="tag">serverless retro</span></div>
      <div class="roomchip" title="Room code">
        <span class="lbl">room</span><b id="roomCode">${esc(ui.room)}</b>
        <button data-act="copyCode" title="Copy room code">copy</button>
        <button data-act="copyLink" title="Copy invite link">link</button>
      </div>
      ${st ? stepper(st, session) : ''}
      <div class="peers" id="peerChips">${st ? peerChips(st, session) : '<span class="dim">connecting…</span>'}</div>
    </header>
    <main id="view">${st ? stageView(st, session, ui) : '<div class="dim pad">connecting to room…</div>'}</main>
    <footer class="foot"><span id="statusLine">${statusText(session)}</span></footer>
  `
}

function statusText(session) {
  const map = {
    connecting: 'connecting — if you are first, you become the host',
    host: 'you are the host (state anchors here, everyone holds a copy)',
    peer: 'connected — peer',
    'host-left': 'host left — electing a new host…',
  }
  return map[session.status] || session.status
}

function stepper(st, session) {
  const cur = STAGES.indexOf(st.stage)
  const host = isHost(session)
  return `<nav class="stepper">${STAGES.map((s, i) => {
    const cls = `step ${i < cur ? 'done' : ''} ${i === cur ? 'cur' : ''}`
    const label = `${i < cur ? '✓' : i + 1}. ${STAGE_LABELS[s]}`
    // the host can click any stage to jump back for consultation
    return host
      ? `<button class="${cls}" data-act="goto" data-stage="${s}" title="Jump to ${esc(STAGE_LABELS[s])}">${esc(label)}</button>`
      : `<span class="${cls}">${esc(label)}</span>`
  }).join('<span class="arrow">→</span>')}</nav>`
}

function peerChips(st, session) {
  return Object.values(st.peers).map(p => {
    const w = st.weather[p.id]
    return `<span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}${p.id === st.hostId ? ' <span class="hosttag">host</span>' : ''}${w ? ' ' + w.emoji : ''}</span>`
  }).join('')
}

// --- landing ---------------------------------------------------------------
function renderLanding(root, ui) {
  root.innerHTML = `
    <main class="landing">
      <h1>tergo</h1>
      <p class="sub">Calm, staged team retrospectives — humans at the center.<br>
      No server, no accounts: one person opens a room, everyone else joins with the code.
      Everything syncs peer-to-peer over WebRTC.</p>
      <div class="cards2">
        <form data-form="createRoom" class="panel">
          <h2>Start a new retro</h2>
          <input id="nameInput" data-draft="name" maxlength="40" placeholder="your name" value="${esc(ui.drafts.name || '')}" required>
          <button class="primary">Create room →</button>
        </form>
        <form data-form="joinCode" class="panel">
          <h2>Join with a code</h2>
          <input data-draft="joinName" maxlength="40" placeholder="your name" value="${esc(ui.drafts.joinName || '')}" required>
          <input data-draft="joinCode" placeholder="ROOM CODE" maxlength="5" style="text-transform:uppercase" required>
          <button class="primary">Join →</button>
        </form>
      </div>
      <ol class="flow">
        <li><b>Weather report</b> — how was the sprint, in one emoji?</li>
        <li><b>Assess privately</b> — well / not well / continue / try next. Hidden until reveal.</li>
        <li><b>Group</b> — cluster similar cards together.</li>
        <li><b>Vote</b> — spend your votes to decide what to discuss.</li>
        <li><b>Discuss</b> — top-voted cards highlighted, with notes & action items.</li>
      </ol>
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
      <p class="dim">Share the room code or invite link. ${Object.keys(st.peers).length} participant(s) connected.</p>
      <form data-form="setName" class="inline">
        <input data-draft="name" maxlength="40" placeholder="your name" value="${esc(st.peers[session.selfId]?.name && st.peers[session.selfId].name !== 'anon' ? st.peers[session.selfId].name : ui.drafts.name || '')}">
        <button>Set name</button>
      </form>
      ${host ? `
      <details class="settings" open><summary>Retro settings</summary>
        <label>Votes per person <input type="number" min="1" max="20" data-setting="votesPerPerson" value="${st.settings.votesPerPerson}"></label>
        <label>Discussion timer (min) <input type="number" min="1" max="60" data-setting="timerMinutes" value="${st.settings.timerMinutes}"></label>
        <label class="chk"><input type="checkbox" data-setting="allowSelfVote" ${st.settings.allowSelfVote ? 'checked' : ''}> allow voting for own cards</label>
      </details>` : ''}
      ${hostBar(st, session, 'Start retro — weather report')}
    </section>`
}

function weatherView(st, session, ui) {
  const mine = st.weather[session.selfId]
  const picked = ui.weatherEmoji || mine?.emoji
  return `
    <section class="panel">
      <h2>Weather report</h2>
      <p class="dim">How was your sprint? Pick a weather, add a word (optional). Everyone checks in privately, then we reveal.</p>
      <div class="weatherpick">${WEATHERS.map(w =>
        `<button class="wbtn ${picked === w ? 'sel' : ''}" data-act="pickWeather" data-emoji="${w}">${w}</button>`).join('')}</div>
      <form data-form="weather" class="inline">
        <input data-draft="weatherWord" maxlength="60" placeholder="one word… (optional)" value="${esc(ui.drafts.weatherWord || '')}">
        <button ${picked ? '' : 'disabled'}>Check in</button>
      </form>
      <ul class="weatherlist">${Object.values(st.peers).map(p => {
        const w = st.weather[p.id]
        return `<li><span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}</span> ${w ? `${w.emoji} ${esc(w.word)}` : '<span class="dim">…</span>'}</li>`
      }).join('')}</ul>
      ${hostBar(st, session, 'Reveal & start assessing')}
    </section>`
}

function cardEl(st, session, ui, c, opts = {}) {
  const mine = c.authorId === session.selfId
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
    <span class="coltag">${col.label}</span>
    <p>${esc(c.text)}</p>
    <div class="meta">
      <span class="author" style="--c:${st.peers[c.authorId]?.color || '#888'}">${esc(peerName(st, c.authorId))}${mine ? ' (you)' : ''}</span>
      ${open && votes ? `<span class="votes">${votes} vote${votes > 1 ? 's' : ''}${voters.length ? ' · ' + voters.map(v => esc(v.name)).join(', ') : ''}</span>` : ''}
      ${opts.votable ? `<span class="votelabel">${myN ? `your votes ×${myN}` : 'click to spend a vote'}</span>` : ''}
      ${opts.votable && myN ? `<button class="sm" data-act="unvote" data-id="${c.id}" title="Take one vote back">−1</button>` : ''}
      ${opts.editable ? `<span class="tools"><button class="sm" data-act="editCard" data-id="${c.id}">edit</button><button class="sm" data-act="deleteCard" data-id="${c.id}">delete</button></span>` : ''}
    </div>
  </div>`
}

function assessView(st, session, ui) {
  const mine = visibleCards(st, session.selfId)
  const hiddenCount = st.cards.length - mine.length
  return `
    <section>
      <p class="dim">Assess <b>privately</b>: add cards below. Others can't see your cards until the reveal${hiddenCount ? ` (${hiddenCount} hidden card${hiddenCount > 1 ? 's' : ''} from others)` : ''}.</p>
      <div class="board">
        ${COLUMNS.map(col => {
          const cards = mine.filter(c => c.column === col.id)
          return `<div class="col" style="--c:${col.color}">
            <h3>${col.label}</h3><p class="hint">${col.hint}</p>
            <form data-form="addCard" data-column="${col.id}" class="addcard">
              <textarea data-draft="col:${col.id}" rows="2" maxlength="500" placeholder="add a card…" required>${esc(ui.drafts['col:' + col.id] || '')}</textarea>
              <button class="sm">Add</button>
            </form>
            <div class="cards">${cards.map(c => cardEl(st, session, ui, c, { editable: true })).join('') || '<p class="dim">empty</p>'}</div>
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
        <p class="dim">Drag cards into groups. Similar cards can be clustered automatically.</p>
        ${isHost(session) ? '<button data-act="autoGroup">Auto-group similar</button>' : ''}
        <form data-form="newGroup" class="inline"><input data-draft="newGroupTitle" maxlength="120" placeholder="new group title"><button class="sm">+ Group</button></form>
      </div>
      <div id="ungrouped" class="dropzone" data-group="">
        <h3>Ungrouped</h3>
        <div class="cards">${ungrouped.map(c => cardEl(st, session, ui, c, { draggable: true, editable: true })).join('') || '<p class="dim">all grouped</p>'}</div>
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
            <div class="cards">${cards.map(c => cardEl(st, session, ui, c, { draggable: true, editable: true })).join('') || '<p class="dim">drop cards here</p>'}</div>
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
  return `
    <section>
      <p class="big">You have <b id="votesLeft">${remaining}</b> / ${st.settings.votesPerPerson} votes left.
        Click a card to spend a vote on it — you can stack several votes on the same card if you really want to discuss it.
        Use <b>−1</b> on a card to take one vote back.${st.settings.allowSelfVote ? '' : " You can't vote for your own cards."}</p>
      <p class="dim">${open
        ? 'Votes are now visible to everyone.'
        : `Votes stay hidden until everyone has voted (${votedNames.length}/${peerList.length} voted${votedNames.length ? ': ' + esc(votedNames.join(', ')) : ''}), or the host reveals them early.`}</p>
      ${isHost(session) ? `
      <div class="panel hosttools">
        <label>Votes per person
          <input type="number" min="1" max="20" data-setting="votesPerPerson" value="${st.settings.votesPerPerson}">
        </label>
        ${open ? '' : '<button data-act="endVote" title="Reveal everyone\'s votes now">Reveal votes now</button>'}
      </div>` : ''}
      ${groups.map(g => `
        <h3 class="gtitle">${esc(g.title)}</h3>
        <div class="cards">${groupCard(g).map(c => cardEl(st, session, ui, c, { votable: true, clickAct: 'vote' })).join('')}</div>`).join('')}
      ${loose.length ? `<h3 class="gtitle">Ungrouped</h3><div class="cards">${loose.map(c => cardEl(st, session, ui, c, { votable: true, clickAct: 'vote' })).join('')}</div>` : ''}
      ${hostBar(st, session, 'See results & discuss')}
    </section>`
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
          <button class="sm" data-act="clearDiscussing">✕ clear</button>
        </div>
        <p class="hl-text">${esc(cur.text)}</p>
        <div class="meta"><span class="author" style="--c:${st.peers[cur.authorId]?.color || '#888'}">${esc(peerName(st, cur.authorId))}</span>
          <span class="votes">${voteCount(st, cur.id)} vote${voteCount(st, cur.id) > 1 ? 's' : ''}</span>
          <span class="coltag">${esc(colDef(cur.column).label)}</span></div>
        <ul class="notes">${notes.map(n => `<li>${esc(n.text)} <span class="dim">— ${esc(peerName(st, n.authorId))}</span></li>`).join('') || '<li class="dim">no notes yet</li>'}</ul>
        <form data-form="note" class="inline"><input data-draft="note" maxlength="1000" placeholder="add a note for this card…"><button class="sm">Note</button></form>
      </div>` : '<p class="dim">Pick a card below to highlight it for discussion.</p>'}
      <div class="row">
        ${next ? `<button data-act="discuss" data-id="${next.id}">${cur ? 'Next up: ' : 'Start with: '}${esc(next.text.slice(0, 60))} (${voteCount(st, next.id)} votes)</button>` : ''}
      </div>
      <h3>All cards, by votes</h3>
      <div class="cards">${sorted.map(c => cardEl(st, session, ui, c, { clickAct: 'discuss' })).join('')}</div>
      <div class="panel actionitems">
        <h3>Action items</h3>
        <ul>${st.actionItems.map(a => `<li class="${a.done ? 'done' : ''}">
          <button class="sm" data-act="toggleAction" data-id="${a.id}">${a.done ? '☑' : '☐'}</button>
          ${esc(a.text)} <span class="dim">— ${esc(peerName(st, a.authorId))}</span>
          <button class="sm" data-act="deleteAction" data-id="${a.id}">remove</button></li>`).join('') || '<li class="dim">none yet</li>'}</ul>
        <form data-form="actionItem" class="inline"><input data-draft="actionText" maxlength="500" placeholder="new action item…"><button class="sm">Add</button></form>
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
      <ul class="weatherlist">${Object.values(st.peers).map(p => { const w = st.weather[p.id]; return `<li><span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}</span> ${w ? w.emoji + ' ' + esc(w.word) : '—'}</li>` }).join('')}</ul>
      <h3>What we discussed</h3>
      ${[...st.groups].map(g => {
        const cards = st.cards.filter(c => c.groupId === g.id)
        if (!cards.length) return ''
        return `<h4>${esc(g.title)}</h4><ul>${sortByVotesLocal(st, cards).map(c => `<li>${esc(c.text)} — ${voteCount(st, c.id)} vote${voteCount(st, c.id) > 1 ? 's' : ''} <span class="dim">(${esc(peerName(st, c.authorId))})</span></li>`).join('')}</ul>`
      }).join('')}
      ${(() => { const loose = st.cards.filter(c => !c.groupId); return loose.length ? `<h4>Ungrouped</h4><ul>${sortByVotesLocal(st, loose).map(c => `<li>${esc(c.text)} — ${voteCount(st, c.id)} vote${voteCount(st, c.id) > 1 ? 's' : ''}</li>`).join('')}</ul>` : '' })()}
      <h3>Action items</h3>
      <ul>${st.actionItems.map(a => `<li class="${a.done ? 'done' : ''}">${a.done ? '☑' : '☐'} ${esc(a.text)} <span class="dim">— ${esc(peerName(st, a.authorId))}</span></li>`).join('') || '<li class="dim">none</li>'}</ul>
      <p class="dim">Tip: re-open this room code later — the host's browser keeps the state and can re-share the export.</p>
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
      case 'createRoom': hooks.createRoom(val('name')); break
      case 'joinCode': hooks.joinRoom((val('joinCode') || '').trim().toUpperCase(), val('joinName')); break
      case 'setName': session.submit({ type: 'setName', name: val('name') }); ui.drafts.name = ''; break
      case 'weather': session.submit({ type: 'setWeather', emoji: ui.weatherEmoji, word: val('weatherWord') }); ui.drafts.weatherWord = ''; break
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
      case 'copyCode': navigator.clipboard?.writeText(ui.room); break
      case 'copyLink': // invite link: room code only, never the host key
        navigator.clipboard?.writeText(location.origin + location.pathname + '#room=' + ui.room); break
      case 'copyMd': navigator.clipboard?.writeText(st ? toMarkdown(st) : ''); break
      case 'pickWeather': ui.weatherEmoji = el.dataset.emoji; renderApp(root, session, ui); break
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
      case 'vote': session.submit({ type: 'toggleVote', cardId: el.dataset.id }); break
      case 'discuss': session.submit({ type: 'setDiscussing', cardId: el.dataset.id }); break
      case 'clearDiscussing': session.submit({ type: 'setDiscussing', cardId: null }); break
      case 'toggleAction': session.submit({ type: 'toggleActionItem', id: el.dataset.id }); break
      case 'deleteAction': session.submit({ type: 'deleteActionItem', id: el.dataset.id }); break
      case 'exportMd': download('retro-' + (st?.room || 'room') + '.md', toMarkdown(st), 'text/markdown'); break
      case 'exportJson': download('retro-' + (st?.room || 'room') + '.json', toJson(st), 'application/json'); break
    }
    renderApp(root, session, ui)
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
}

function download(name, content, mime) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: mime }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
