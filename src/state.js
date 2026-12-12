// Pure retro state + reducer. No DOM, no network — fully unit-testable.
// Model: one peer is the "host" (room creator / successor). The host applies
// actions and broadcasts snapshots; everyone holds a full copy, so host
// takeover is trivial. Reveals control the interface, not snapshot access.

export const COLUMNS = [
  { id: 'well',     label: 'Went well',        color: 'var(--column-went)' },
  { id: 'notwell',  label: "Didn't go well",   color: 'var(--column-didnt)' },
  { id: 'continue', label: 'Should continue',  color: 'var(--column-continue)' },
  { id: 'try',      label: 'Want to try next', color: 'var(--column-try)' },
]

export const STAGES = ['lobby', 'weather', 'assess', 'group', 'vote', 'discuss', 'done']

export const STAGE_LABELS = {
  lobby: 'Lobby', weather: 'Weather report', assess: 'Assess',
  group: 'Group', vote: 'Vote', discuss: 'Discuss', done: 'Summary',
}

export const WEATHERS = ['☀️', '🌤️', '☁️', '🌧️', '⛈️']

export const PALETTE = Array.from({ length: 8 }, (_, i) => `var(--group-${i + 1})`)

export const MAX_TEXT = 500
export const MAX_NOTE = 1000
export const MAX_NAME = 40

export const TIMER_SETTINGS = {
  weather: 'weatherMinutes',
  assess: 'assessMinutes',
  group: 'groupMinutes',
  vote: 'voteMinutes',
  discuss: 'timerMinutes',
}
const TIMER_DEFAULTS = { weatherMinutes: 1, assessMinutes: 5, groupMinutes: 2, voteMinutes: 2, timerMinutes: 5 }
const TIMER_KEYS = Object.values(TIMER_SETTINGS)
const MINUTE_MS = 60_000

// Random key identifying the room's host. Lives in the state (synced to all)
// and in the host's URL hash (#room=CODE&host=KEY) so a refreshed/reopened host
// tab can re-claim hostId. Not a security boundary — invite links strip it.
export function newHostKey() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  const b = new Uint8Array(20)
  crypto.getRandomValues(b)
  return Array.from(b, x => A[x % A.length]).join('')
}

export function createState({ room, hostId, hostKey = null, now, name }) {
  return {
    v: 6,
    room,
    hostId,
    hostKey,
    createdAt: now,
    seq: 1,
    stage: 'lobby',
    peers: { [hostId]: { id: hostId, name: clampText(name, MAX_NAME) || 'Host', color: PALETTE[0], joinedAt: now } },
    departed: {},         // former peers whose contributions remain in the retro
    settings: { votesPerPerson: 5, allowSelfVote: false, ...TIMER_DEFAULTS },
    timer: null,          // {id, endsAt, pausedMs, durationMs, ready: {peerId: boolean}}
    weather: {},          // peerId -> {emoji, word, at}
    weatherRevealed: false, // host reveals the overall weather; locks all picks
    cards: [],            // {id, column, text, authorId, hidden, groupId, createdAt, editedAt}
    cardsRevealed: false,
    groups: [],           // {id, title, createdAt}
    votes: {},            // peerId -> {cardId: count} — several votes may land on one card
    votingStarted: false, // locks grouping, including on backward navigation
    votesOpen: false,     // once true, vote counts are visible to everyone
    discussing: null,     // cardId currently highlighted
    discussed: [],        // unique card IDs that have been highlighted
    notes: [],            // {id, cardId|null, text, authorId, at}
    actionItems: [],      // {id, cardId|null, ownerId|null, text, authorId, done, at}
  }
}

const nid = (s, p) => `${p}${s.seq++}`
const clampText = (t, max) => String(t ?? '').trim().slice(0, max)
const isCol = c => COLUMNS.some(x => x.id === c)
const voteVal = v => (typeof v === 'number' ? v : v ? 1 : 0) // tolerate v1 boolean votes
const livePeer = (state, id) => Object.hasOwn(state.peers, id) ? state.peers[id] : undefined

export function participant(state, id) {
  if (typeof id !== 'string') return undefined
  return livePeer(state, id) ?? (Object.hasOwn(state.departed, id) ? state.departed[id] : undefined)
}

export function participants(state) {
  return [...Object.values(state.peers), ...Object.values(state.departed)]
}

// A refreshed connection can already have a temporary live entry by the time
// it proves its previous identity. Keep the known identity and both records of input.
export function reidentifyPeer(state, oldId, newId) {
  if (oldId === newId) return false
  const old = participant(state, oldId)
  if (!old) return false
  delete state.peers[oldId]
  delete state.departed[oldId]
  delete state.departed[newId]
  old.id = newId
  state.peers[newId] = old
  if (state.hostId === oldId) state.hostId = newId

  const weather = state.weather[oldId]
  if (weather) {
    if (!state.weather[newId] || weather.at > state.weather[newId].at) state.weather[newId] = weather
    delete state.weather[oldId]
  }
  const votes = state.votes[oldId]
  if (votes) {
    const current = state.votes[newId]
    if (current) {
      for (const id of Object.keys(votes)) current[id] = voteVal(current[id]) + voteVal(votes[id])
    } else state.votes[newId] = votes
    delete state.votes[oldId]
  }
  const ready = state.timer?.ready
  if (ready && Object.hasOwn(ready, oldId)) {
    ready[newId] = ready[oldId]
    delete ready[oldId]
  }
  for (const card of state.cards) if (card.authorId === oldId) card.authorId = newId
  for (const note of state.notes) if (note.authorId === oldId) note.authorId = newId
  for (const item of state.actionItems) {
    if (item.authorId === oldId) item.authorId = newId
    if (item.ownerId === oldId) item.ownerId = newId
  }
  return true
}

export function canVisitStage(state, stage) {
  const target = STAGES.indexOf(stage)
  return target >= 0 &&
    (target < STAGES.indexOf('assess') || state.weatherRevealed === true) &&
    (target < STAGES.indexOf('group') || state.cardsRevealed === true) &&
    (target < STAGES.indexOf('discuss') || state.votesOpen === true)
}

export function canEditCard(state, card, peerId) {
  return state.stage === 'assess' && !state.cardsRevealed &&
    card?.hidden === true && card.authorId === peerId && !!livePeer(state, peerId)
}

export function canGroup(state) {
  return state.stage === 'group' && state.cardsRevealed === true && !state.votingStarted
}

function canChangeBallot(state, card, peerId) {
  return state.stage === 'vote' && !state.votesOpen && state.cardsRevealed === true &&
    !!card && !card.hidden && !!livePeer(state, peerId)
}

export function canVoteFor(state, card, peerId) {
  return canChangeBallot(state, card, peerId) &&
    (card.authorId !== peerId || state.settings.allowSelfVote) && votesRemaining(state, peerId) > 0
}

function startTimer(state, now, id) {
  const stage = state.stage
  const active = (stage === 'weather' && !state.weatherRevealed) ||
    (stage === 'assess' && !state.cardsRevealed) ||
    canGroup(state) ||
    (stage === 'vote' && !state.votesOpen) ||
    (stage === 'discuss' && state.discussing != null)
  if (!active) {
    state.timer = null
    return
  }
  const durationMs = state.settings[TIMER_SETTINGS[stage]] * MINUTE_MS
  state.timer = { id: id ?? nid(state, 't'), endsAt: now + durationMs, pausedMs: null, durationMs, ready: {} }
}

export function remainingMs(state, now) {
  const timer = state.timer
  return timer ? timer.pausedMs ?? Math.max(0, timer.endsAt - now) : 0
}

export function canSetReady(state, peerId) {
  return !!state.timer && !!livePeer(state, peerId) &&
    (state.stage !== 'weather' || Object.hasOwn(state.weather, peerId))
}

export function isReady(state, peerId) {
  if (!canSetReady(state, peerId)) return false
  const ready = state.timer.ready
  if (Object.hasOwn(ready, peerId)) return ready[peerId]
  return state.stage === 'weather' || (state.stage === 'vote' && votesRemaining(state, peerId) === 0)
}

// Undo suppresses auto-readiness until the participant submits or spends the budget again.
function refreshAutoReady(state, peerId) {
  const ready = state.timer?.ready
  if (ready?.[peerId] === false && (state.stage === 'weather' || votesRemaining(state, peerId) === 0)) {
    delete ready[peerId]
  }
}

// ---------------------------------------------------------------------------
// Reducer. applyAction(state, action, ctx) -> true if applied, false if rejected.
// ctx: {peerId, isHost, now}
export function applyAction(state, a, ctx) {
  const me = livePeer(state, ctx.peerId)
  switch (a.type) {
    case 'addPeer': {
      if (!ctx.isHost || livePeer(state, a.peerId)) return false
      const old = participant(state, a.peerId)
      if (old) {
        state.peers[a.peerId] = old
        delete state.departed[a.peerId]
      } else {
        const color = PALETTE[(Object.keys(state.peers).length + Object.keys(state.departed).length) % PALETTE.length]
        state.peers[a.peerId] = { id: a.peerId, name: clampText(a.name, MAX_NAME) || 'anon', color, joinedAt: ctx.now }
      }
      return true
    }
    case 'removePeer': {
      const peer = livePeer(state, a.peerId)
      if (!ctx.isHost || !peer) return false
      state.departed[a.peerId] = peer
      delete state.peers[a.peerId]
      return true
    }
    case 'setName': {
      if (!me) return false
      const n = clampText(a.name, MAX_NAME)
      if (!n) return false
      me.name = n
      return true
    }
    case 'setWeather': {
      if (!me || !['lobby', 'weather'].includes(state.stage)) return false
      if (state.weatherRevealed) return false // picks are locked once revealed
      if (!WEATHERS.includes(a.emoji)) return false
      state.weather[ctx.peerId] = { emoji: a.emoji, word: clampText(a.word, 60), at: ctx.now }
      refreshAutoReady(state, ctx.peerId)
      return true
    }
    case 'revealWeather': {
      if (!ctx.isHost || state.stage !== 'weather' || state.weatherRevealed) return false
      state.weatherRevealed = true
      state.timer = null
      return true
    }
    case 'revealCards': {
      if (!ctx.isHost || state.stage !== 'assess' || state.cardsRevealed) return false
      state.cardsRevealed = true
      state.timer = null
      for (const card of state.cards) card.hidden = false
      return true
    }
    case 'addCard': {
      if (state.stage !== 'assess' || state.cardsRevealed || !me || !isCol(a.column)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      state.cards.push({ id: nid(state, 'c'), column: a.column, text, authorId: ctx.peerId, hidden: true, groupId: null, createdAt: ctx.now, editedAt: 0 })
      return true
    }
    case 'editCard': {
      const c = state.cards.find(x => x.id === a.cardId)
      if (!canEditCard(state, c, ctx.peerId)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      c.text = text
      c.editedAt = ctx.now
      return true
    }
    case 'deleteCard': {
      const index = state.cards.findIndex(x => x.id === a.cardId)
      if (!canEditCard(state, state.cards[index], ctx.peerId)) return false
      state.cards.splice(index, 1)
      return true
    }
    case 'createGroup': {
      if (!me || !canGroup(state)) return false
      const title = clampText(a.title, 120) || `Group ${state.groups.length + 1}`
      state.groups.push({ id: nid(state, 'g'), title, createdAt: ctx.now })
      return true
    }
    case 'renameGroup': {
      if (!me || !canGroup(state)) return false
      const g = state.groups.find(x => x.id === a.groupId)
      if (!g) return false
      const t = clampText(a.title, 120)
      if (!t) return false
      g.title = t
      return true
    }
    case 'deleteGroup': {
      if (!me || !canGroup(state)) return false
      const g = state.groups.find(x => x.id === a.groupId)
      if (!g) return false
      state.groups = state.groups.filter(x => x.id !== g.id)
      for (const c of state.cards) if (c.groupId === g.id) c.groupId = null
      return true
    }
    case 'moveCard': {
      if (!me || !canGroup(state)) return false
      const c = state.cards.find(x => x.id === a.cardId)
      if (!c) return false
      if (a.groupId !== null && !state.groups.some(g => g.id === a.groupId)) return false
      c.groupId = a.groupId
      return true
    }
    case 'autoGroup': {
      if (!ctx.isHost || !canGroup(state)) return false
      const ungrouped = state.cards.filter(c => c.groupId === null)
      const clusters = clusterCards(ungrouped)
      if (!clusters.length) return false
      const byId = new Map(ungrouped.map(c => [c.id, c]))
      for (const cluster of clusters) {
        const gid = nid(state, 'g')
        let title = byId.get(cluster[0]).text
        for (const id of cluster) {
          const card = byId.get(id)
          if (card.text.length < title.length) title = card.text
          card.groupId = gid
        }
        state.groups.push({ id: gid, title: title.slice(0, 120), createdAt: ctx.now })
      }
      return true
    }
    case 'castVote': {
      const c = state.cards.find(x => x.id === a.cardId)
      if (a.delta === -1) {
        if (!canChangeBallot(state, c, ctx.peerId)) return false
        const my = state.votes[ctx.peerId]
        const cur = voteVal(my?.[c.id])
        if (cur <= 0) return false
        if (cur === 1) delete my[c.id]; else my[c.id] = cur - 1
        return true
      }
      if (a.delta !== 1 || !canVoteFor(state, c, ctx.peerId)) return false
      const my = (state.votes[ctx.peerId] ||= {})
      my[c.id] = voteVal(my[c.id]) + 1
      refreshAutoReady(state, ctx.peerId)
      return true
    }
    case 'endVote': {
      if (!ctx.isHost || state.stage !== 'vote' || state.votesOpen) return false
      state.votesOpen = true
      state.timer = null
      return true
    }
    case 'setDiscussing': {
      if (!me || state.stage !== 'discuss') return false
      if (a.cardId !== null && !state.cards.some(c => c.id === a.cardId)) return false
      if (state.discussing === a.cardId) return true
      state.discussing = a.cardId
      startTimer(state, ctx.now)
      if (a.cardId !== null && !state.discussed.includes(a.cardId)) state.discussed.push(a.cardId)
      return true
    }
    case 'addNote': {
      if (!me || !['discuss', 'done'].includes(state.stage)) return false
      const cardId = a.cardId ?? null
      if (cardId !== null && !state.cards.some(c => c.id === cardId)) return false
      const text = clampText(a.text, MAX_NOTE)
      if (!text) return false
      state.notes.push({ id: nid(state, 'n'), cardId, text, authorId: ctx.peerId, at: ctx.now })
      return true
    }
    case 'addActionItem': {
      if (!me || !['discuss', 'done'].includes(state.stage)) return false
      const cardId = a.cardId ?? null
      if (cardId !== null && !state.cards.some(c => c.id === cardId)) return false
      const ownerId = a.ownerId ?? null
      if (ownerId !== null && !participant(state, ownerId)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      state.actionItems.push({ id: nid(state, 'a'), cardId, ownerId, text, authorId: ctx.peerId, done: false, at: ctx.now })
      return true
    }
    case 'toggleActionItem': {
      if (!me || !['discuss', 'done'].includes(state.stage)) return false
      const it = state.actionItems.find(x => x.id === a.id)
      if (!it) return false
      it.done = !it.done
      return true
    }
    case 'deleteActionItem': {
      if (!me || !['discuss', 'done'].includes(state.stage)) return false
      state.actionItems = state.actionItems.filter(x => x.id !== a.id)
      return true
    }
    case 'pauseTimer':
    case 'resumeTimer':
    case 'extendTimer': {
      const timer = state.timer
      if (!ctx.isHost || !me || !timer || (a.activity !== undefined && a.activity !== timer.id)) return false
      if (a.type === 'pauseTimer') {
        if (timer.pausedMs !== null) return false
        timer.pausedMs = remainingMs(state, ctx.now)
      } else if (a.type === 'resumeTimer') {
        if (timer.pausedMs === null) return false
        timer.endsAt = ctx.now + timer.pausedMs
        timer.pausedMs = null
      } else {
        timer.durationMs += MINUTE_MS
        if (timer.pausedMs === null) timer.endsAt = Math.max(timer.endsAt, ctx.now) + MINUTE_MS
        else timer.pausedMs += MINUTE_MS
      }
      return true
    }
    case 'setReady': {
      if (!canSetReady(state, ctx.peerId) || a.activity !== state.timer.id || typeof a.ready !== 'boolean') return false
      if (isReady(state, ctx.peerId) === a.ready) return false
      state.timer.ready[ctx.peerId] = a.ready
      return true
    }
    case 'setStage': {
      if (!ctx.isHost || !canVisitStage(state, a.stage)) return false
      if (state.stage === a.stage) return true
      if (a.stage === 'vote') state.votingStarted = true
      if (a.stage === 'done') state.discussing = null
      state.stage = a.stage
      startTimer(state, ctx.now)
      return true
    }
    case 'updateSettings': {
      if (!ctx.isHost || (state.votesOpen && (a.votesPerPerson !== undefined || a.allowSelfVote !== undefined))) return false
      if (state.stage !== 'lobby' && TIMER_KEYS.some(key => a[key] !== undefined)) return false
      const s = state.settings
      if (a.votesPerPerson !== undefined) s.votesPerPerson = Math.min(20, Math.max(1, a.votesPerPerson | 0))
      for (const key of TIMER_KEYS) {
        if (a[key] !== undefined) s[key] = Math.min(60, Math.max(1, a[key] | 0))
      }
      if (a.allowSelfVote !== undefined) s.allowSelfVote = !!a.allowSelfVote
      return true
    }
    default:
      return false
  }
}

// ---------------------------------------------------------------------------
// Derived helpers

export function voteCount(state, cardId) {
  let n = 0
  for (const pid of Object.keys(state.votes)) n += voteVal(state.votes[pid][cardId])
  return n
}

export function totalCast(state, peerId) {
  const v = state.votes[peerId]
  if (!v) return 0
  return Object.values(v).reduce((a, b) => a + voteVal(b), 0)
}

export function votesRemaining(state, peerId) {
  return Math.max(0, state.settings.votesPerPerson - totalCast(state, peerId))
}

// Progress hint only — having everyone voted does NOT reveal the counts.
export function allVoted(state) {
  const ids = Object.keys(state.peers)
  return ids.length > 0 && ids.every(pid => totalCast(state, pid) > 0)
}

export function votesVisible(state) {
  return state.votesOpen === true
}

export function weatherVisible(state) {
  return state.weatherRevealed === true
}

// Match persisted v1–4 participant colors by palette position.
const legacyColors = ['#c98a7d', '#d9b26a', '#7ba888', '#8aa5c2', '#b3a1d6', '#d48fb0', '#8fb8a8', '#b09a7d']

export function migrateState(s, now) {
  if (!s || typeof s !== 'object' || s.v >= 6) return s
  if ((s.v ?? 1) < 5) migrateRevealLocks(s)

  s.settings = { votesPerPerson: 5, allowSelfVote: false, ...TIMER_DEFAULTS, ...s.settings }
  const startedAt = s.stage === 'discuss' && s.discussStartedAt > 0 ? s.discussStartedAt : (now ?? Date.now())
  delete s.discussStartedAt
  startTimer(s, startedAt, 't0')
  s.v = 6
  return s
}

function migrateRevealLocks(s) {
  s.votesOpen ??= false
  s.hostKey ??= null
  s.weatherRevealed ??= false
  if ((s.v ?? 1) < 2 && s.votes) {
    for (const ballot of Object.values(s.votes)) {
      for (const id of Object.keys(ballot)) if (typeof ballot[id] === 'boolean') ballot[id] = Number(ballot[id])
    }
  }

  s.departed ??= {}
  for (const peer of participants({ peers: s.peers ?? {}, departed: s.departed })) {
    const index = legacyColors.indexOf(peer.color)
    if (index >= 0) peer.color = PALETTE[index]
  }

  // Keep the lock for cards already published, but do not expose any cards
  // added privately after a legacy host navigated backward.
  s.cardsRevealed ??= !!s.cards?.length && s.cards.every(c => c.hidden === false)
  s.votingStarted ??= votesVisible(s) || STAGES.indexOf(s.stage) >= STAGES.indexOf('vote') ||
    Object.values(s.votes ?? {}).some(ballot => Object.values(ballot).some(v => voteVal(v) > 0))
  s.discussed ??= s.cards?.some(c => c.id === s.discussing) ? [s.discussing] : []
  for (const note of s.notes ?? []) note.cardId ??= null
  for (const item of s.actionItems ?? []) {
    item.cardId ??= null
    item.ownerId ??= null
  }

  // Old navigation could skip unrevealed input. Reopen at the first missing
  // reveal instead of making it public just because of the saved stage.
  const stage = STAGES.indexOf(s.stage)
  if (stage >= 0 && !canVisitStage(s, s.stage)) {
    if (!weatherVisible(s)) s.stage = 'weather'
    else if (!s.cardsRevealed) s.stage = 'assess'
    else s.stage = 'vote'
  }
}

export function visibleCards(state, viewerId) {
  return state.cards.filter(c => state.cardsRevealed === true || c.authorId === viewerId)
}

export function sortedByVotes(state) {
  return [...state.cards].sort((a, b) => voteCount(state, b.id) - voteCount(state, a.id) || a.createdAt - b.createdAt)
}

// Host takeover: among remaining peers (self included), the one who joined
// earliest becomes host. Deterministic on every client.
export function nextHostId(peers, selfId, departedId) {
  const candidates = Object.values(peers).filter(p => p.id !== departedId)
  if (!candidates.some(p => p.id === selfId)) candidates.push({ id: selfId, joinedAt: Infinity })
  candidates.sort((a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1))
  return candidates[0].id
}

// --- grouping similarity ---------------------------------------------------
export function similarity(a, b) {
  const ta = new Set(String(a).toLowerCase().match(/[a-z0-9']+/g) || [])
  const tb = new Set(String(b).toLowerCase().match(/[a-z0-9']+/g) || [])
  if (!ta.size || !tb.size) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  let sim = inter / (ta.size + tb.size - inter)
  const la = a.toLowerCase(), lb = b.toLowerCase()
  if (la.includes(lb) || lb.includes(la)) sim = Math.max(sim, 0.6)
  return sim
}

const SIM_THRESHOLD = 0.34

export function clusterCards(cards) {
  const parent = {}
  for (const c of cards) parent[c.id] = c.id
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++)
      if (similarity(cards[i].text, cards[j].text) >= SIM_THRESHOLD) {
        const ri = find(cards[i].id), rj = find(cards[j].id)
        if (ri !== rj) parent[ri] = rj
      }
  const buckets = {}
  for (const c of cards) {
    const r = find(c.id)
    ;(buckets[r] ||= []).push(c.id)
  }
  return Object.values(buckets).filter(g => g.length >= 2)
}
