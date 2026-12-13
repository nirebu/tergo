import {
  STAGES, STAGE_LABELS, WEATHERS, canVisitStage, participants, weatherVisible,
  TIMER_SETTINGS, remainingMs, isReady, canSetReady,
} from './state.js'
import { isRoomCode } from './net.js'
import { VERSION } from './version.js'
import { esc, hostBar, isHost } from './view.js'
import { assessView, groupView, voteBudget, voteView } from './board.js'
import { discussView, doneView, submitDiscussion } from './discussion.js'
import { toMarkdown, toJson } from './export.js'

export const THEME_KEY = 'tergo:theme'
export const THEMES = [
  { id: 'light', icon: '☀', label: 'Light' },
  { id: 'system', icon: '◐', label: 'System' },
  { id: 'dark', icon: '☾', label: 'Dark' },
]
export function readTheme() { try { return localStorage.getItem(THEME_KEY) || 'system' } catch { return 'system' } }
export function applyTheme(t) { document.documentElement.dataset.theme = t }

function themeSwitch(ui) {
  return `<div class="themeswitch" role="group" aria-label="Color theme">${THEMES.map(t =>
    `<button data-act="setTheme" data-theme="${t.id}" class="${ui.theme === t.id ? 'on' : ''}" aria-pressed="${ui.theme === t.id}" aria-label="${t.label}" title="${t.label} theme"><span class="ticon" aria-hidden="true">${t.icon}</span><span class="theme-label">${t.label}</span></button>`
  ).join('')}</div>`
}

// Restore the same control on peer updates, never a draft from another topic.
function focusSelector(el) {
  const key = ['draft', 'move', 'setting', 'act'].find(k => el.dataset[k])
  if (!key) return null
  let selector = `[data-${key}="${CSS.escape(el.dataset[key])}"]`
  if (el.matches('[data-act="pauseTimer"], [data-act="resumeTimer"]')) return '.pause-toggle'
  for (const k of ['id', 'stage', 'theme', 'emoji']) {
    if (el.dataset[k]) selector += `[data-${k}="${CSS.escape(el.dataset[k])}"]`
  }
  return selector
}

const views = { lobby: lobbyView, weather: weatherView, assess: assessView, group: groupView, vote: voteView, discuss: discussView, done: doneView }

export function renderApp(root, session, ui) {
  // Local settings submit synchronously. Replacing the clicked control on
  // number-field blur would swallow the click (including Start retro).
  if (ui.savingSetting) return
  const st = session?.state
  const screen = ui.preview ? 'preview' : !ui.room ? 'landing' : st?.stage || 'connecting'
  const same = root.dataset.screen === screen
  const topic = screen === 'discuss' ? st.discussing || '' : ''
  const topicChanged = same && root.dataset.topic !== topic
  const active = document.activeElement
  const selector = same && root.contains(active) && focusSelector(active)
  const caret = selector && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null
  const retainPosition = same && !topicChanged
  const scrollY = retainPosition ? window.scrollY : 0
  const activityScroll = retainPosition && root.querySelector('.layout')?.scrollTop
  root.dataset.topic = topic
  root.dataset.screen = screen
  if (!same) { ui.editingCard = null; ui.editingGroup = null }
  clearTimeout(ui.timerTick)
  if (ui.preview) renderPreview(root, session, ui)
  else if (!ui.room) renderLanding(root, ui)
  else renderRoom(root, session, ui)
  const peers = st ? Object.values(st.peers).filter(p => p.id !== session.selfId) : []
  root.insertAdjacentHTML('beforeend', `<footer class="about dim">
    <strong>About Tergo</strong>
    <div>Version ${esc(VERSION.release)} · Build ${VERSION.build} · Protocol ${VERSION.protocol}</div>
    ${peers.map(p => {
      const v = session.versions.get(p.id)
      return `<div>${esc(p.name)} · ${v ? `Version ${esc(v.release)} · Build ${esc(v.build)}` : 'Build unknown'}</div>`
    }).join('')}
  </footer>`)
  if (selector) {
    const el = root.querySelector(selector)
    el?.focus({ preventScroll: true })
    if (caret && el?.setSelectionRange) el.setSelectionRange(...caret)
  }
  if (activityScroll) root.querySelector('.layout').scrollTop = activityScroll
  if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY, behavior: 'instant' })
}

function stepper(st, host = false) {
  const cur = STAGES.indexOf(st.stage)
  return `<nav class="stepper" aria-label="Retro stages">${STAGES.map((stage, i) => {
    const current = i === cur
    const cls = `step ${i < cur ? 'done' : ''} ${current ? 'cur' : ''}`
    const mark = `<span class="n" aria-hidden="true">${i < cur ? '✓' : i + 1}</span><span class="step-label">${STAGE_LABELS[stage]}</span>`
    const attrs = `class="${cls}" ${current ? 'aria-current="step"' : ''} aria-label="${i + 1} of ${STAGES.length}: ${STAGE_LABELS[stage]}"`
    return host ? `<button ${attrs} data-act="goto" data-stage="${stage}" title="${STAGE_LABELS[stage]}" ${canVisitStage(st, stage) ? '' : 'disabled'}>${mark}</button>` : `<span ${attrs}>${mark}</span>`
  }).join('')}</nav>`
}

function activityBar(st, session) {
  const paused = st.timer.pausedMs !== null
  const ids = Object.keys(st.peers)
  const count = ids.reduce((n, id) => n + Number(isReady(st, id)), 0)
  const all = count === ids.length
  return `<div class="activity-bar">
    <div class="clock">
      <span class="timer" id="timerText" role="timer" aria-label="Time remaining"></span>
      ${isHost(session) ? `<button data-act="extendTimer" aria-label="Add one minute">+1 min</button>
        <button class="pause-toggle" data-act="${paused ? 'resumeTimer' : 'pauseTimer'}">${paused ? 'Resume' : 'Pause'}</button>` : ''}
      <span class="clock-status" role="status">${paused ? 'Paused' : ''}</span>
    </div>
    <div class="readiness">
      <span class="ready-count${all ? ' complete' : ''}" role="status">${all ? 'Everyone' : `${count} of ${ids.length}`} ready</span>
      ${canSetReady(st, session.selfId) ? `<button data-act="setReady">${isReady(st, session.selfId) ? 'Undo ready' : 'I’m done'}</button>` : ''}
    </div>
    <div class="timerbar" aria-hidden="true"><i id="timerBar"></i></div>
  </div>`
}

// A snapshot replaces the bar. Between snapshots, touch only the clock.
function startClock(root, st, ui) {
  const text = root.querySelector('#timerText')
  const bar = root.querySelector('#timerBar')
  function tick() {
    const ms = remainingMs(st, Date.now())
    const seconds = Math.ceil(ms / 1000)
    text.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    text.classList.toggle('low', seconds <= 30)
    bar.style.width = `${Math.min(100, 100 * ms / st.timer.durationMs)}%`
    if (!ms) {
      root.querySelector('.clock-status').textContent = 'Time’s up'
      const pause = root.querySelector('.pause-toggle')
      if (pause) pause.disabled = true
    } else if (st.timer.pausedMs === null) {
      ui.timerTick = setTimeout(tick, ms % 1000 || 1000)
    }
  }
  tick()
}

function peopleList(st) {
  return `<ul class="people">${Object.values(st.peers).map(p => {
    const w = st.weather[p.id]
    const ready = st.timer && isReady(st, p.id)
    return `<li style="--c:${p.color}"><i></i><span class="pname">${esc(p.name)}</span>${p.id === st.hostId ? '<span class="hosttag">host</span>' : ''}${ready ? '<span class="ready-tag">Ready</span>' : ''}${w && (weatherVisible(st) || !st.timer) ? `<span class="w">${weatherVisible(st) ? w.emoji : '✓'}</span>` : ''}</li>`
  }).join('')}</ul>`
}

function lookupStatus(session) {
  if (session.status === 'incompatible') {
    return `<p class="error" role="alert">This room uses an incompatible version of Tergo. Refresh the page or open the host’s invite link.</p>`
  }
  return `<p class="dim pad-sm" role="status">${session.status === 'not-found' ? 'No host found yet. Check the code and ask the host to keep the room open. Still looking…' : 'Looking for the host…'}</p>`
}

function renderRoom(root, session, ui) {
  const st = session.state
  const budget = st?.stage === 'vote' && !st.votesOpen
  root.innerHTML = `
    <div class="mast">
      <header class="topbar">
        <div class="brand">tergo</div>
        <div class="roomchip" title="Room code">
          <span class="lbl">room</span><b id="roomCode">${esc(ui.room)}</b>
          <button data-act="copyCode" title="Copy room code" aria-label="Copy room code">copy</button>
          <button data-act="copyLink" title="Copy invite link" aria-label="Copy invite link">link</button>
        </div>
        ${themeSwitch(ui)}
        ${st ? stepper(st, isHost(session)) : ''}
      </header>
      ${st?.timer ? activityBar(st, session) : ''}
      ${budget ? voteBudget(st, session) : ''}
    </div>
    ${st ? `<div class="layout">
      <main id="view">
        ${st.stage !== 'lobby' && st.peers[session.selfId]?.name === 'anon' ? profileForm(st, session, ui) : ''}
        ${views[st.stage](st, session, ui)}
      </main>
      <aside class="sidebar">
        <h3>People · ${Object.keys(st.peers).length}</h3>
        ${peopleList(st)}
        ${session.status === 'host-left' ? '<p class="status dim" role="status">Host left. Choosing a new host…</p>' : ''}
      </aside>
    </div>${hostBar(st, session)}` : `<main class="panel">${lookupStatus(session)}<button data-act="cancelPreview">← Back</button></main>`}`
  if (st?.timer) startClock(root, st, ui)
}

function renderLanding(root, ui) {
  root.innerHTML = `
    <header class="topbar">${themeSwitch(ui)}</header>
    <main class="landing">
      <h1>tergo</h1>
      <p class="sub"><strong>Look back together. Leave with a plan.</strong>Run a team retrospective in your browser. No accounts required.</p>
      <p class="flowline dim">Weather → Assess → Group → Vote → Discuss → Summary</p>
      <div class="panel joinpanel">
        <div class="nameband">
          <label class="fldlbl" for="nameInput">Your display name</label>
          <input id="nameInput" data-draft="name" maxlength="40" placeholder="e.g. Alice" value="${esc(ui.drafts.name)}" required>
        </div>
        <form data-form="createRoom" class="half">
          <div class="body">
            <h2>Start a new retro</h2>
            <p class="hint dim">You’ll host the room and get an invite link to share with your team.</p>
          </div>
          <button class="primary">Create room →</button>
        </form>
        <form data-form="joinCode" class="half">
          <div class="body">
            <h2>Join with a code</h2>
            <label class="fldlbl" for="joinCodeInput">Room code</label>
            <input id="joinCodeInput" data-draft="joinCode" placeholder="8 characters" maxlength="8" autocomplete="off" autocapitalize="characters" value="${esc(ui.drafts.joinCode)}" required>
            ${ui.invalidInvite ? '<p class="hint error" role="alert">Invalid invite. Ask the host for the 8-character code.</p>' : ''}
          </div>
          <button class="primary">Preview room →</button>
        </form>
      </div>
    </main>`
}

function renderPreview(root, session, ui) {
  const st = session?.state
  const { code, name } = ui.preview
  root.innerHTML = `
    <header class="topbar">${themeSwitch(ui)}</header>
    <main class="landing preview">
      <h1 class="preview-mark">tergo</h1>
      <div class="panel preview-card">
        <span class="preview-lbl">Room</span>
        <div class="bigcode">${esc(code)}</div>
        ${st ? `<h2>Who’s here</h2>${peopleList(st)}
          <p class="preview-stage">${st.stage === 'lobby' ? 'Not started yet' : st.stage === 'done' ? 'Retro complete' : 'Retro in progress'} · <b>${STAGE_LABELS[st.stage]}</b></p>
          ${stepper(st)}` : lookupStatus(session)}
        <div class="preview-actions">
          <button class="ghost" data-act="cancelPreview">← Back</button>
          <button class="primary" data-act="confirmJoin" ${st ? '' : 'disabled'}>Join as ${esc(name)} →</button>
        </div>
      </div>
    </main>`
}

function profileForm(st, session, ui) {
  const me = st.peers[session.selfId]
  const name = ui.drafts.profileName ?? (me?.name === 'anon' ? '' : me?.name)
  return `<div class="namebox">
    <label class="fldlbl" for="profileName">Your display name</label>
    <form data-form="setName" class="inline">
      <input id="profileName" data-draft="profileName" maxlength="40" placeholder="e.g. Alice" value="${esc(name)}" required>
      <button>Save name</button>
    </form>
  </div>`
}

function lobbyView(st, session, ui) {
  return `<section class="panel lobby">
      <div class="invitation">
        <h2>Invite your team</h2>
        <p class="dim">Share the link for instant entry, or the code to preview the room.</p>
        <div class="row"><b class="bigcode">${esc(st.room)}</b>
          <button class="primary" data-act="copyLink">Copy invite link</button>
          <button data-act="copyCode">Copy code</button>
        </div>
        <p class="dim">${Object.keys(st.peers).length} connected · ${isHost(session) ? 'You’re hosting. Share the invite, not your address bar.' : `Hosted by ${esc(st.peers[st.hostId]?.name)}`}</p>
      </div>
      ${profileForm(st, session, ui)}
      ${isHost(session) ? `<section class="settings" aria-labelledby="retro-settings-heading">
        <h2 id="retro-settings-heading">Retro settings</h2>
        <div class="setrows">
          <label class="setrow"><span class="setlbl">Votes per person</span><input type="number" min="1" max="20" data-setting="votesPerPerson" value="${st.settings.votesPerPerson}" ${st.votesOpen ? 'disabled' : ''}></label>
          <label class="setrow"><span class="setlbl">Allow voting for own cards</span><input type="checkbox" data-setting="allowSelfVote" ${st.settings.allowSelfVote ? 'checked' : ''} ${st.votesOpen ? 'disabled' : ''}></label>
        </div>
        <fieldset class="durations">
          <legend>Time per activity (minutes)</legend>
          ${Object.entries(TIMER_SETTINGS).map(([stage, key]) => `<label>${stage === 'discuss' ? 'Per topic' : STAGE_LABELS[stage]}
            <input type="number" min="1" max="60" data-setting="${key}" value="${st.settings[key]}"></label>`).join('')}
        </fieldset>
      </section>` : ''}
    </section>`
}

function weatherView(st, session) {
  const mine = st.weather[session.selfId]
  const shown = weatherVisible(st)
  const people = shown ? participants(st) : Object.values(st.peers)
  const labels = ['Sunny', 'Mostly sunny', 'Cloudy', 'Rainy', 'Stormy']
  let overall = ''
  if (shown) {
    const counts = new Map()
    for (const { emoji } of Object.values(st.weather)) counts.set(emoji, (counts.get(emoji) || 0) + 1)
    const top = Math.max(0, ...counts.values())
    const winners = WEATHERS.filter(w => counts.get(w) === top)
    overall = `<p class="weather-overall">${top ? `${winners.length > 1 ? 'Tied' : 'Most common'}: <span class="w">${winners.join(' ')}</span> · ${top} of ${people.length}${winners.length > 1 ? ' each' : ''}` : 'No check-ins'}</p>`
  }
  return `<section class="panel">
    <h2>Weather report</h2>
    <p class="dim weathertip">${shown ? 'Weather revealed. Picks are locked.' : 'How are you feeling? Your pick saves immediately. Change it until the host reveals everyone’s weather.'}</p>
    <div class="weatherctl">
      <div class="weatherpick">${WEATHERS.map((w, i) => `<button class="wbtn ${mine?.emoji === w ? 'sel' : ''}" aria-label="${labels[i]}" data-act="pickWeather" data-emoji="${w}" ${shown ? 'disabled' : ''} aria-pressed="${mine?.emoji === w}">${w}</button>`).join('')}</div>
      <div class="weather-scale" aria-hidden="true"></div>
    </div>
    ${overall}
    <ul class="weatherlist">${people.map(p => {
      const w = st.weather[p.id]
      return `<li><span class="chip" style="--c:${p.color}"><i></i>${esc(p.name)}</span>${shown && w ? `${esc(w.word)}<span class="w">${w.emoji}</span>` : `<span class="dim">${w ? 'Checked in' : shown ? 'No pick' : 'Waiting'}</span>`}</li>`
    }).join('')}</ul>
  </section>`
}

async function copyText(el, text) {
  const old = el.textContent
  el.disabled = true
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
    else {
      const ta = document.createElement('textarea')
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.select()
      try { if (!document.execCommand('copy')) throw new Error('Copy denied') } finally { ta.remove() }
    }
    el.textContent = 'Copied'
  } catch { el.textContent = 'Copy failed' }
  setTimeout(() => { el.textContent = old; el.disabled = false }, 1500)
}

function download(name, content, mime) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: mime }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function bindUI(root, session, ui, hooks) {
  const render = () => renderApp(root, session, ui)
  function saveSetting(field) {
    const key = field.dataset.setting
    const checkbox = field.type === 'checkbox'
    ui.savingSetting = true
    try {
      session.submit({ type: 'updateSettings', [key]: checkbox ? field.checked : Number(field.value) })
      if (!checkbox) field.value = session.state.settings[key]
    } finally {
      ui.savingSetting = false
    }
  }
  root.addEventListener('input', e => {
    const field = e.target
    if (field.dataset.setting && field.type === 'number' && field.value && field.validity.valid) {
      saveSetting(field)
    }
    const k = e.target.dataset.draft
    if (k) {
      ui.drafts[k] = e.target.value
      e.target.setCustomValidity('')
    }
  })
  root.addEventListener('change', e => {
    const { setting, move, draft } = e.target.dataset
    if (draft && e.target.tagName === 'SELECT') ui.drafts[draft] = e.target.value
    if (setting && (e.target.type === 'checkbox' || e.target.valueAsNumber !== session.state.settings[setting])) {
      saveSetting(e.target)
    }
    if (move) session.submit({ type: 'moveCard', cardId: move, groupId: e.target.value || null })
  })
  root.addEventListener('submit', e => {
    e.preventDefault()
    const form = e.target
    const { form: type, id, column } = form.dataset
    if (type === 'note' || type === 'actionItem') {
      submitDiscussion(form, session, ui)
      render()
      return
    }
    const landing = type === 'createRoom' || type === 'joinCode'
    const field = landing ? root.querySelector('#nameInput') : form.querySelector('[data-draft]')
    const text = field.value.trim()
    if (!text) {
      field.setCustomValidity(landing ? 'Enter your display name.' : 'Enter a value.')
      field.focus(); field.reportValidity(); return
    }
    if (type === 'createRoom') return hooks.createRoom(text)
    if (type === 'joinCode') {
      const input = form.querySelector('#joinCodeInput')
      const code = input.value.trim().toUpperCase()
      if (!isRoomCode(code)) {
        input.setCustomValidity('Enter the 8-character room code shared by the host.')
        input.reportValidity(); return
      }
      return hooks.joinRoom(code, text)
    }
    delete ui.drafts[field.dataset.draft]
    switch (type) {
      case 'setName': hooks.saveName(text); break
      case 'addCard': session.submit({ type: 'addCard', column, text }); break
      case 'saveCard': ui.editingCard = null; session.submit({ type: 'editCard', cardId: id, text }); break
      case 'newGroup': session.submit({ type: 'createGroup', title: text }); break
      case 'renameGroup': ui.editingGroup = null; session.submit({ type: 'renameGroup', groupId: id, title: text }); break
    }
    render()
  })
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]')
    if (!el) return
    const { act, id } = el.dataset
    const st = session.state
    switch (act) {
      case 'setTheme':
        ui.theme = el.dataset.theme
        try { localStorage.setItem(THEME_KEY, ui.theme) } catch {}
        applyTheme(ui.theme); render(); break
      case 'copyCode': copyText(el, ui.room); break
      case 'copyLink': copyText(el, location.href.split(/[?#]/)[0] + '#room=' + ui.room); break
      case 'copyMd': copyText(el, toMarkdown(st)); break
      case 'exportMd': download(`retro-${st.room}.md`, toMarkdown(st), 'text/markdown'); break
      case 'exportJson': download(`retro-${st.room}.json`, toJson(st), 'application/json'); break
      case 'confirmJoin': if (st) hooks.confirmJoin(); break
      case 'cancelPreview': hooks.cancelPreview(); break
      case 'next': case 'back': case 'goto': {
        const stage = el.dataset.stage || STAGES[STAGES.indexOf(st.stage) + (act === 'next' ? 1 : -1)]
        session.submit({ type: 'setStage', stage }); break
      }
      case 'pauseTimer': case 'resumeTimer': case 'extendTimer':
        session.submit({ type: act, activity: st.timer.id }); break
      case 'setReady':
        session.submit({ type: act, activity: st.timer.id, ready: !isReady(st, session.selfId) }); break
      case 'pickWeather': session.submit({ type: 'setWeather', emoji: el.dataset.emoji }); break
      case 'revealWeather': case 'revealCards': case 'endVote': case 'autoGroup': session.submit({ type: act }); break
      case 'vote': case 'unvote': session.submit({ type: 'castVote', cardId: id, delta: act === 'vote' ? 1 : -1 }); break
      case 'editCard': case 'editGroup': {
        const card = act === 'editCard'
        if (card) ui.editingCard = id
        else ui.editingGroup = id
        render()
        root.querySelector(`[data-draft="${card ? 'edit' : 'ren'}:${id}"]`)?.focus(); break
      }
      case 'cancelEdit':
        delete ui.drafts[el.form.querySelector('[data-draft]').dataset.draft]
        ui.editingCard = null; ui.editingGroup = null; render(); break
      case 'deleteCard': session.submit({ type: 'deleteCard', cardId: id }); break
      case 'deleteGroup': session.submit({ type: 'deleteGroup', groupId: id }); break
      case 'discuss': case 'clearDiscussing': session.submit({ type: 'setDiscussing', cardId: id || null }); break
      case 'toggleAction': session.submit({ type: 'toggleActionItem', id }); break
      case 'deleteAction': session.submit({ type: 'deleteActionItem', id }); break
    }
  })
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const el = e.target.closest?.('[data-act][role="button"]')
    if (el) { e.preventDefault(); el.click() }
  })
  root.addEventListener('dragstart', e => {
    const c = e.target.closest('[data-card]')
    if (c) e.dataTransfer.setData('application/x-tergo-card', c.dataset.card)
  })
  root.addEventListener('dragover', e => {
    const z = e.target.closest('.dropzone')
    if (z && e.dataTransfer.types.includes('application/x-tergo-card')) { e.preventDefault(); z.classList.add('over') }
  })
  root.addEventListener('dragleave', e => e.target.closest('.dropzone')?.classList.remove('over'))
  root.addEventListener('drop', e => {
    const z = e.target.closest('.dropzone')
    const cardId = e.dataTransfer.getData('application/x-tergo-card')
    if (z && cardId) {
      e.preventDefault()
      session.submit({ type: 'moveCard', cardId, groupId: z.dataset.group || null })
    }
  })
  root.addEventListener('dragend', () => root.querySelectorAll('.dropzone.over').forEach(z => z.classList.remove('over')))
}
