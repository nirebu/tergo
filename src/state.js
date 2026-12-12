// Pure retro state + reducer. No DOM, no network — fully unit-testable.
// Model: one peer is the "host" (room creator / successor). The host applies
// actions and broadcasts snapshots; everyone holds a full copy, so host
// takeover is trivial. Privacy of the assess phase is by convention (hidden flag).

export const COLUMNS = [
  { id: 'well',     label: 'Went well',        color: '#7ba888' },
  { id: 'notwell',  label: "Didn't go well",   color: '#cf8a76' },
  { id: 'continue', label: 'Should continue',  color: '#8aa5c2' },
  { id: 'try',      label: 'Want to try next', color: '#b3a1d6' },
]

export const STAGES = ['lobby', 'weather', 'assess', 'group', 'vote', 'discuss', 'done']

export const STAGE_LABELS = {
  lobby: 'Lobby', weather: 'Weather report', assess: 'Assess',
  group: 'Group', vote: 'Vote', discuss: 'Discuss', done: 'Summary',
}

export const WEATHERS = ['☀️', '🌤️', '☁️', '🌧️', '⛈️']

export const PALETTE = ['#c98a7d', '#d9b26a', '#7ba888', '#8aa5c2', '#b3a1d6', '#d48fb0', '#8fb8a8', '#b09a7d']

export const MAX_TEXT = 500
export const MAX_NOTE = 1000
export const MAX_NAME = 40

// Random key identifying the room's host. Lives in the state (synced to all)
// and in the host's URL hash (#room=CODE&host=KEY) so a refreshed/reopened host
// tab can re-claim hostId. Not a security boundary — invite links strip it.
export function newHostKey() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  const b = new Uint8Array(20)
  crypto.getRandomValues(b)
  return Array.from(b, x => A[x % A.length]).join('')
}

export function createState({ room, hostId, hostKey = null, now }) {
  return {
    v: 4,
    room,
    hostId,
    hostKey,
    createdAt: now,
    seq: 1,
    stage: 'lobby',
    peers: { [hostId]: { id: hostId, name: 'Host', color: PALETTE[0], joinedAt: now } },
    settings: { votesPerPerson: 5, timerMinutes: 5, allowSelfVote: false },
    weather: {},          // peerId -> {emoji, word, at}
    weatherRevealed: false, // host reveals the overall weather; locks all picks
    cards: [],            // {id, column, text, authorId, hidden, groupId, createdAt, editedAt}
    groups: [],           // {id, title, createdAt}
    votes: {},            // peerId -> {cardId: count} — several votes may land on one card
    votesOpen: false,     // once true, vote counts are visible to everyone
    discussing: null,     // cardId currently highlighted
    discussStartedAt: 0,
    notes: [],            // {id, cardId|null, text, authorId, at}
    actionItems: [],      // {id, text, authorId, done, at}
  }
}

const nid = (s, p) => `${p}${s.seq++}`
const clampText = (t, max) => String(t ?? '').trim().slice(0, max)
const isCol = c => COLUMNS.some(x => x.id === c)

// ---------------------------------------------------------------------------
// Reducer. applyAction(state, action, ctx) -> true if applied, false if rejected.
// ctx: {peerId, isHost, now}
export function applyAction(state, a, ctx) {
  const me = state.peers[ctx.peerId]
  switch (a.type) {
    case 'addPeer': {
      if (!ctx.isHost || state.peers[a.peerId]) return false
      const color = PALETTE[Object.keys(state.peers).length % PALETTE.length]
      state.peers[a.peerId] = { id: a.peerId, name: clampText(a.name, MAX_NAME) || 'anon', color, joinedAt: ctx.now }
      return true
    }
    case 'removePeer': {
      if (!ctx.isHost || !state.peers[a.peerId]) return false
      delete state.peers[a.peerId]
      delete state.weather[a.peerId]
      delete state.votes[a.peerId]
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
      return true
    }
    case 'revealWeather': {
      // host reveals the overall weather; from then on picks cannot change
      if (!ctx.isHost || state.stage !== 'weather') return false
      state.weatherRevealed = true
      return true
    }
    case 'addCard': {
      if (state.stage !== 'assess' || !me || !isCol(a.column)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      state.cards.push({ id: nid(state, 'c'), column: a.column, text, authorId: ctx.peerId, hidden: true, groupId: null, createdAt: ctx.now, editedAt: 0 })
      return true
    }
    case 'editCard': {
      if (!['assess', 'group'].includes(state.stage)) return false
      const c = state.cards.find(x => x.id === a.cardId)
      if (!c || (c.authorId !== ctx.peerId && !ctx.isHost)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      c.text = text
      c.editedAt = ctx.now
      return true
    }
    case 'deleteCard': {
      if (!['assess', 'group'].includes(state.stage)) return false
      const c = state.cards.find(x => x.id === a.cardId)
      if (!c || (c.authorId !== ctx.peerId && !ctx.isHost)) return false
      state.cards = state.cards.filter(x => x.id !== c.id)
      for (const pid of Object.keys(state.votes)) delete state.votes[pid][c.id]
      state.notes = state.notes.filter(n => n.cardId !== c.id)
      if (state.discussing === c.id) state.discussing = null
      return true
    }
    case 'createGroup': {
      if (state.stage !== 'group') return false
      const title = clampText(a.title, 120) || `Group ${state.groups.length + 1}`
      state.groups.push({ id: nid(state, 'g'), title, createdAt: ctx.now })
      return true
    }
    case 'renameGroup': {
      if (state.stage !== 'group') return false
      const g = state.groups.find(x => x.id === a.groupId)
      if (!g) return false
      const t = clampText(a.title, 120)
      if (!t) return false
      g.title = t
      return true
    }
    case 'deleteGroup': {
      if (state.stage !== 'group') return false
      const g = state.groups.find(x => x.id === a.groupId)
      if (!g) return false
      state.groups = state.groups.filter(x => x.id !== g.id)
      for (const c of state.cards) if (c.groupId === g.id) c.groupId = null
      return true
    }
    case 'moveCard': {
      if (state.stage !== 'group') return false
      const c = state.cards.find(x => x.id === a.cardId)
      if (!c) return false
      if (a.groupId !== null && !state.groups.some(g => g.id === a.groupId)) return false
      c.groupId = a.groupId
      return true
    }
    case 'autoGroup': {
      if (state.stage !== 'group' || !ctx.isHost) return false
      const clusters = clusterCards(state.cards)
      state.groups = []
      for (const c of state.cards) c.groupId = null
      for (const cluster of clusters) {
        const gid = nid(state, 'g')
        const title = cluster.map(id => state.cards.find(c => c.id === id).text)
          .sort((a, b) => a.length - b.length)[0].slice(0, 120)
        state.groups.push({ id: gid, title, createdAt: ctx.now })
        for (const id of cluster) state.cards.find(c => c.id === id).groupId = gid
      }
      return true
    }
    case 'castVote': {
      if (state.stage !== 'vote') return false
      if (state.votesOpen) return false // locked once the host has revealed the votes
      const c = state.cards.find(x => x.id === a.cardId)
      if (!c || c.hidden) return false
      const my = (state.votes[ctx.peerId] ||= {})
      const cur = typeof my[c.id] === 'number' ? my[c.id] : (my[c.id] ? 1 : 0)
      if (a.delta === -1) {
        if (cur <= 0) return false
        if (cur === 1) delete my[c.id]; else my[c.id] = cur - 1
        return true
      }
      if (c.authorId === ctx.peerId && !state.settings.allowSelfVote) return false
      if (votesRemaining(state, ctx.peerId) <= 0) return false
      my[c.id] = cur + 1
      return true
    }
    case 'endVote': {
      // host reveals everyone's votes immediately — and locks further voting
      if (!ctx.isHost || state.stage !== 'vote') return false
      state.votesOpen = true
      return true
    }
    case 'setDiscussing': {
      if (state.stage !== 'discuss') return false
      if (a.cardId !== null && !state.cards.some(c => c.id === a.cardId)) return false
      state.discussing = a.cardId
      state.discussStartedAt = ctx.now
      return true
    }
    case 'addNote': {
      if (!['discuss', 'done'].includes(state.stage)) return false
      if (a.cardId !== null && !state.cards.some(c => c.id === a.cardId)) return false
      const text = clampText(a.text, MAX_NOTE)
      if (!text) return false
      state.notes.push({ id: nid(state, 'n'), cardId: a.cardId, text, authorId: ctx.peerId, at: ctx.now })
      return true
    }
    case 'addActionItem': {
      if (!['discuss', 'done'].includes(state.stage)) return false
      const text = clampText(a.text, MAX_TEXT)
      if (!text) return false
      state.actionItems.push({ id: nid(state, 'a'), text, authorId: ctx.peerId, done: false, at: ctx.now })
      return true
    }
    case 'toggleActionItem': {
      if (!['discuss', 'done'].includes(state.stage)) return false
      const it = state.actionItems.find(x => x.id === a.id)
      if (!it) return false
      it.done = !it.done
      return true
    }
    case 'deleteActionItem': {
      if (!['discuss', 'done'].includes(state.stage)) return false
      state.actionItems = state.actionItems.filter(x => x.id !== a.id)
      return true
    }
    case 'setStage': {
      // host may move freely in both directions (backwards = consultation)
      if (!ctx.isHost || !STAGES.includes(a.stage)) return false
      // reveal once the retro reaches grouping or any later stage (host may skip ahead)
      if (STAGES.indexOf(a.stage) >= STAGES.indexOf('group')) for (const c of state.cards) c.hidden = false
      if (a.stage === 'discuss' || a.stage === 'done') state.votesOpen = true // votes become visible
      if (a.stage === 'done') state.discussing = null
      state.stage = a.stage
      return true
    }
    case 'updateSettings': {
      if (!ctx.isHost) return false
      const s = state.settings
      if (a.votesPerPerson !== undefined) s.votesPerPerson = Math.min(20, Math.max(1, a.votesPerPerson | 0))
      if (a.timerMinutes !== undefined) s.timerMinutes = Math.min(60, Math.max(1, a.timerMinutes | 0))
      if (a.allowSelfVote !== undefined) s.allowSelfVote = !!a.allowSelfVote
      return true
    }
    default:
      return false
  }
}

// ---------------------------------------------------------------------------
// Derived helpers
const voteVal = v => (typeof v === 'number' ? v : v ? 1 : 0) // tolerate v1 boolean votes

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

// Votes stay private during the vote stage until the host reveals them
// (endVote → votesOpen); once the retro moves past voting, votes are public.
export function votesVisible(state) {
  return state.votesOpen === true || state.stage === 'discuss' || state.stage === 'done'
}

// Weather picks are hidden during the weather stage until the host reveals
// them; in every other stage the report is public.
export function weatherVisible(state) {
  if (state.stage === 'weather') return state.weatherRevealed === true
  return true
}

// Upgrade persisted/broadcast state to the current version:
// v1 boolean votes -> v2 vote counts; v2 -> v3 adds the room hostKey;
// v3 -> v4 adds the weatherRevealed flag.
export function migrateState(s) {
  if (!s || typeof s !== 'object') return s
  if (s.votesOpen === undefined) s.votesOpen = false
  if (s.hostKey === undefined) s.hostKey = null
  if (s.weatherRevealed === undefined) s.weatherRevealed = false
  if (s.v < 2 && s.votes) {
    for (const pid of Object.keys(s.votes))
      for (const cid of Object.keys(s.votes[pid]))
        if (s.votes[pid][cid] === true) s.votes[pid][cid] = 1
  }
  s.v = 4
  return s
}

// In the private phase you only see your own hidden cards; after the reveal
// (entering 'group') all cards are visible to everyone.
export function visibleCards(state, viewerId) {
  return state.cards.filter(c => !c.hidden || c.authorId === viewerId)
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
