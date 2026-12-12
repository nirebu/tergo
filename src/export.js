// Public retro record. The summary and both exports use the same reveal boundary.
import { COLUMNS, STAGE_LABELS, participant, participants, voteCount, votesVisible, weatherVisible } from './state.js'

function publicRecord(st) {
  const cards = st.cardsRevealed === true ? st.cards.filter(c => !c.hidden) : []
  const cardIds = new Set(cards.map(c => c.id))
  const publicTopic = entry => entry.cardId == null || cardIds.has(entry.cardId)
  const votesOpen = votesVisible(st)
  const weatherRevealed = weatherVisible(st)
  const votes = votesOpen ? Object.fromEntries(Object.entries(st.votes).map(([id, ballot]) => [
    id, Object.fromEntries(Object.entries(ballot).filter(([cardId]) => cardIds.has(cardId))),
  ])) : {}
  return {
    v: st.v, room: st.room, hostId: st.hostId, createdAt: st.createdAt, stage: st.stage,
    peers: st.peers, departed: st.departed, settings: st.settings, seq: st.seq,
    weatherRevealed, weather: weatherRevealed ? st.weather : {},
    cardsRevealed: st.cardsRevealed === true, cards,
    groups: st.cardsRevealed === true ? st.groups : [],
    votingStarted: st.votingStarted, votesOpen, votes,
    discussed: st.discussed.filter(id => cardIds.has(id)),
    discussing: cardIds.has(st.discussing) ? st.discussing : null,
    discussStartedAt: cardIds.has(st.discussing) ? st.discussStartedAt : 0,
    notes: st.notes.filter(publicTopic), actionItems: st.actionItems.filter(publicTopic),
  }
}

export const participantName = (st, id) => participant(st, id)?.name || 'Unknown participant'
export const ownerName = (st, id) => id == null ? 'Unassigned' : participantName(st, id)
export const voteLabel = n => `${n} ${n === 1 ? 'vote' : 'votes'}`

export function discussionRecord(st) {
  const record = publicRecord(st)
  const groups = new Map(record.groups.map(g => [g.id, g.title]))
  const byId = new Map(record.cards.map(card => [card.id, {
    card, column: COLUMNS.find(col => col.id === card.column)?.label,
    group: groups.get(card.groupId),
    votes: record.votesOpen ? voteCount(record, card.id) : null,
    rank: null, tied: false, visited: false, notes: [], actions: [],
  }]))
  const unlinkedNotes = []
  for (const note of record.notes) (byId.get(note.cardId)?.notes ?? unlinkedNotes).push(note)
  for (const action of record.actionItems) byId.get(action.cardId)?.actions.push(action)
  const outcomes = record.discussed.map(id => {
    const topic = byId.get(id)
    topic.visited = true
    return topic
  })
  const topics = [...byId.values()]
  if (record.votesOpen) {
    topics.sort((a, b) => b.votes - a.votes || a.card.createdAt - b.card.createdAt)
    for (const [i, topic] of topics.entries()) {
      const previous = topics[i - 1]
      const sameRank = previous?.votes === topic.votes
      topic.rank = sameRank ? previous.rank : i + 1
      topic.tied = sameRank || topics[i + 1]?.votes === topic.votes
    }
  }
  return {
    topics, byId, outcomes, unlinkedNotes,
    current: byId.get(record.discussing),
    actions: record.actionItems,
    people: participants(st), weather: record.weather,
    cardsRevealed: record.cardsRevealed, weatherRevealed: record.weatherRevealed, votesOpen: record.votesOpen,
  }
}

export function summaryRecord(st) {
  const report = discussionRecord(st)
  const ranked = []
  const remaining = []
  for (const topic of report.topics) {
    if (topic.votes > 0) ranked.push(topic)
    if (topic.visited) continue
    // An older room can contain notes without a tracked visit.
    if (topic.notes.length || topic.actions.length) report.outcomes.push(topic)
    else remaining.push(topic)
  }
  return { ...report, ranked, remaining }
}

const md = value => String(value).replace(/\r?\n/g, ' ').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  .replace(/[\\`*_\[\]#!|~]/g, '\\$&')

export function toMarkdown(st) {
  const report = summaryRecord(st)
  const date = new Date(st.createdAt).toISOString().slice(0, 10)
  const lines = [`# Team retro — ${date} (room ${md(st.room)})`, '', `Stage reached: ${STAGE_LABELS[st.stage]}`, '']
  const heading = title => lines.push(`## ${title}`, '')
  const noteLine = n => `- ${md(n.text)} — ${md(participantName(st, n.authorId))}`
  const topicContext = topic => [topic?.column, topic?.group].filter(Boolean).map(md).join(' · ')

  heading('Action items')
  for (const action of report.actions) {
    const topic = report.byId.get(action.cardId)
    lines.push(`- [${action.done ? 'x' : ' '}] ${md(action.text)} — Owner: ${md(ownerName(st, action.ownerId))}; recorded by ${md(participantName(st, action.authorId))}${topic ? `; topic: ${md(topic.card.text)}` : ''}`)
  }
  if (!report.actions.length) lines.push('No action items recorded.')
  lines.push('')

  heading('Discussion outcomes')
  if (!report.outcomes.length && !report.unlinkedNotes.length) lines.push('No topics discussed.', '')
  for (const topic of report.outcomes) {
    const context = topicContext(topic)
    lines.push(`### ${md(topic.card.text)}`, '', `Raised by ${md(participantName(st, topic.card.authorId))}${context ? ` · ${context}` : ''}`, '')
    if (topic.notes.length) lines.push(...topic.notes.map(noteLine), '')
    if (topic.actions.length) lines.push(`${topic.actions.length} ${topic.actions.length === 1 ? 'action item' : 'action items'} in the plan.`, '')
    if (!topic.notes.length && !topic.actions.length) lines.push('No notes or actions recorded.', '')
  }
  if (report.unlinkedNotes.length) lines.push('### General notes', '', ...report.unlinkedNotes.map(noteLine), '')

  heading('Votes')
  if (!report.votesOpen) lines.push('Not revealed.')
  else if (!report.ranked.length) lines.push('No votes cast.')
  for (const { rank, tied, card, votes } of report.ranked) {
    lines.push(`- ${tied ? 'Tied at' : 'Rank'} ${rank} · ${voteLabel(votes)} — ${md(card.text)}`)
  }
  lines.push('')

  heading('Remaining ideas')
  if (!report.cardsRevealed) lines.push('Cards not revealed.')
  else if (!report.remaining.length) lines.push('No ideas left undiscussed.')
  for (const topic of report.remaining) {
    const context = topicContext(topic)
    lines.push(`- ${md(topic.card.text)} — ${md(participantName(st, topic.card.authorId))}${context ? ` · ${context}` : ''}`)
  }
  lines.push('')

  heading('Team weather and participants')
  if (!report.weatherRevealed) lines.push('Weather not revealed.', '')
  for (const person of report.people) {
    const weather = report.weather[person.id]
    const who = `${md(person.name)}${Object.hasOwn(st.departed, person.id) ? ' (left the room)' : ''}`
    lines.push(`- ${who}${report.weatherRevealed ? `: ${weather ? `${weather.emoji}${weather.word ? ` — ${md(weather.word)}` : ''}` : 'No check-in'}` : ''}`)
  }
  return lines.join('\n') + '\n'
}

export function toJson(st) {
  return JSON.stringify(publicRecord(st), null, 2)
}
