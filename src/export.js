// Summary export: Markdown for pasting into docs, JSON for re-import.
import { COLUMNS, STAGE_LABELS } from './state.js'

const colLabel = id => COLUMNS.find(c => c.id === id)?.label || id
const esc = s => String(s)

export function toMarkdown(state) {
  const L = []
  const date = new Date(state.createdAt).toISOString().slice(0, 10)
  L.push(`# Team retro — ${date} (room ${state.room})`, '')
  L.push(`Stage reached: ${STAGE_LABELS[state.stage]}`, '')
  L.push('## Weather report')
  for (const p of Object.values(state.peers)) {
    const w = state.weather[p.id]
    L.push(`- ${esc(p.name)}: ${w ? w.emoji + (w.word ? ` — ${esc(w.word)}` : '') : '—'}`)
  }
  L.push('')
  const byGroup = new Map()
  for (const c of state.cards) {
    const k = c.groupId || ''
    if (!byGroup.has(k)) byGroup.set(k, [])
    byGroup.get(k).push(c)
  }
  L.push('## Assessments (grouped, by votes)')
  const groups = [...state.groups].sort((a, b) => {
    const va = state.cards.filter(c => c.groupId === a.id).reduce((n, c) => n + voteN(state, c.id), 0)
    const vb = state.cards.filter(c => c.groupId === b.id).reduce((n, c) => n + voteN(state, c.id), 0)
    return vb - va
  })
  const shown = new Set()
  for (const g of groups) {
    const cards = byGroup.get(g.id) || []
    if (!cards.length) continue
    shown.add(g.id)
    L.push('', `### ${esc(g.title)}`)
    for (const c of sortCards(state, cards)) L.push(`- ${esc(c.text)} — _${esc(authorName(state, c))}_, ${voteN(state, c.id)} vote(s)`)
  }
  const loose = byGroup.get('') || []
  if (loose.length) {
    L.push('', '### Ungrouped')
    for (const c of sortCards(state, loose)) L.push(`- ${esc(c.text)} — _${esc(authorName(state, c))}_, ${voteN(state, c.id)} vote(s)`)
  }
  L.push('')
  L.push('## Discussion notes')
  if (!state.notes.length) L.push('- none')
  for (const n of state.notes) {
    const card = state.cards.find(c => c.id === n.cardId)
    L.push(`- ${esc(n.text)} — _${esc(authorName(state, n))}${card ? ` (on: ${esc(card.text.slice(0, 60))})` : ''}_`)
  }
  L.push('')
  L.push('## Action items')
  if (!state.actionItems.length) L.push('- none')
  for (const a of state.actionItems) L.push(`- [${a.done ? 'x' : ' '}] ${esc(a.text)} — _${esc(authorName(state, a))}_`)
  L.push('')
  return L.join('\n')
}

function voteN(state, cardId) {
  let n = 0
  for (const pid of Object.keys(state.votes)) {
    const v = state.votes[pid][cardId]
    n += typeof v === 'number' ? v : v ? 1 : 0
  }
  return n
}
function authorName(state, obj) {
  return state.peers[obj.authorId]?.name || 'someone'
}
function sortCards(state, cards) {
  return [...cards].sort((a, b) => voteN(state, b.id) - voteN(state, a.id) || a.createdAt - b.createdAt)
}

export function toJson(state) {
  return JSON.stringify(state, null, 2)
}
