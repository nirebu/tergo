import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createState } from '../src/state.js'
import { toJson, toMarkdown } from '../src/export.js'

const retro = () => createState({ room: 'ROOM1234', hostId: 'host', hostKey: 'key-must-stay-private', now: 0, name: 'Rae' })
const card = (id, text, authorId = 'host', createdAt = 0) => ({
  id, column: 'try', text, authorId, createdAt, hidden: false, groupId: null,
})

function section(markdown, title) {
  return markdown.split(`## ${title}\n`)[1].split('\n## ')[0]
}

test('export honors each reveal even when the snapshot has a later stage', () => {
  const st = retro()
  st.stage = 'done' // a stage label is not a reveal
  st.cards = [{ ...card('secret-id', 'Private card'), hidden: true, groupId: 'group' }]
  st.groups = [{ id: 'group', title: 'Private group' }]
  st.weather = { host: { emoji: '🌧️', word: 'Private forecast' } }
  st.votes = { host: { 'secret-id': 17 } }
  st.discussed = ['secret-id']
  st.notes = [{ cardId: 'secret-id', text: 'Private note', authorId: 'host' }]
  st.actionItems = [{ cardId: 'secret-id', text: 'Private commitment', authorId: 'host' }]

  const hidden = JSON.parse(toJson(st))
  assert.deepEqual(hidden.cards, [])
  assert.deepEqual(hidden.groups, [])
  assert.deepEqual(hidden.weather, {})
  assert.deepEqual(hidden.votes, {})
  assert.deepEqual(hidden.discussed, [])
  assert.deepEqual(hidden.notes, [])
  assert.deepEqual(hidden.actionItems, [])
  assert.equal(Object.hasOwn(hidden, 'hostKey'), false)
  assert.doesNotMatch(toMarkdown(st), /Private (card|group|forecast|note|commitment)|17 votes|key-must-stay-private/)

  st.weatherRevealed = true
  st.cardsRevealed = true
  st.cards[0].hidden = false
  const partial = JSON.parse(toJson(st))
  assert.equal(partial.cards[0].text, 'Private card')
  assert.equal(partial.weather.host.word, 'Private forecast')
  assert.deepEqual(partial.votes, {})
  const md = toMarkdown(st)
  assert.match(md, /Private card/)
  assert.match(md, /Private forecast/)
  assert.match(section(md, 'Votes'), /Not revealed/)
  assert.doesNotMatch(md, /17 votes/)

  st.votesOpen = true
  assert.equal(JSON.parse(toJson(st)).votes.host['secret-id'], 17)
  assert.match(section(toMarkdown(st), 'Votes'), /17 votes/)
  assert.equal(st.hostKey, 'key-must-stay-private', 'export must not mutate the host snapshot')
})

test('exports keep departed credit, distinct owners, actual outcomes, and tied ranks', () => {
  const st = retro()
  st.stage = 'done'
  st.weatherRevealed = st.cardsRevealed = st.votesOpen = true
  st.departed.pat = { id: 'pat', name: 'Pat' }
  st.weather.pat = { emoji: '🌧️', word: 'windy' }
  st.cards = [card('one', 'Question to revisit', 'host', 4), card('two', 'CI blocked us', 'pat', 2), card('three', 'Waiting on review', 'host', 5), card('four', 'Already resolved')]
  st.votes = { pat: { one: 3, two: 3 }, host: { three: 1 } }
  st.discussed = ['two', 'four']
  st.notes = [{ id: 'n1', cardId: 'two', text: 'Retry in the queue', authorId: 'pat' }]
  st.actionItems = [
    { id: 'a1', cardId: 'two', text: 'Move the suite', ownerId: 'pat', authorId: 'host', done: true },
    { id: 'a2', cardId: null, text: 'Plan next retro', ownerId: null, authorId: 'pat', done: false },
  ]

  const md = toMarkdown(st)
  const plan = section(md, 'Action items')
  assert.match(plan, /- \[x\] Move the suite — Owner: Pat; recorded by Rae; topic: CI blocked us/)
  assert.match(plan, /- \[ \] Plan next retro — Owner: Unassigned; recorded by Pat/)
  const outcomes = section(md, 'Discussion outcomes')
  assert.match(outcomes, /### CI blocked us[\s\S]*Retry in the queue — Pat/)
  assert.match(outcomes, /### Already resolved[\s\S]*No notes or actions recorded/)
  assert.doesNotMatch(outcomes, /Question to revisit|Waiting on review/)
  const rankings = section(md, 'Votes')
  assert.match(rankings, /Tied at 1 · 3 votes — CI blocked us\n- Tied at 1 · 3 votes — Question to revisit\n- Rank 3 · 1 vote — Waiting on review/)
  const remaining = section(md, 'Remaining ideas')
  assert.match(remaining, /Question to revisit/)
  assert.match(remaining, /Waiting on review/)
  assert.doesNotMatch(remaining, /CI blocked us|Already resolved/)
  assert.match(section(md, 'Team weather and participants'), /Pat \(left the room\): 🌧️ — windy/)

  const json = JSON.parse(toJson(st))
  assert.equal(json.departed.pat.name, 'Pat')
  assert.equal(json.votes.pat.two, 3)
  assert.deepEqual(json.discussed, ['two', 'four'])
  assert.equal(json.notes[0].cardId, json.actionItems[0].cardId)
  assert.equal(json.actionItems[0].ownerId, 'pat')
  assert.equal(json.actionItems[0].authorId, 'host')
  assert.equal(Object.hasOwn(json, 'hostKey'), false)
})

test('Markdown preserves a legacy topic note without tracked visits and renders user text literally', () => {
  const st = retro()
  st.stage = 'done'
  st.cardsRevealed = true
  st.cards = [card('one', 'Legacy <topic>')]
  st.notes = [{ id: 'n1', cardId: 'one', text: 'Check [source](https://example.com)\n# before deploying', authorId: 'host' }]
  const outcomes = section(toMarkdown(st), 'Discussion outcomes')
  assert.match(outcomes, /### Legacy &lt;topic&gt;/)
  assert.ok(outcomes.includes(String.raw`Check \[source\](https://example.com) \# before deploying`))
  assert.deepEqual(JSON.parse(toJson(st)).discussed, [])
})
