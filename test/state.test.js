import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createState, applyAction, visibleCards, votesRemaining, voteCount, totalCast,
  votesVisible, allVoted, migrateState, weatherVisible,
  sortedByVotes, nextHostId, clusterCards, similarity, STAGES,
} from '../src/state.js'

const H = 'host1', P = 'peer1'
let now = 1000
const ctx = (peerId, isHost = false) => ({ peerId, isHost, now: (now += 10) })
const mk = () => createState({ room: 'ABCDE', hostId: H, now: (now += 10) })

function toAssess(st) {
  assert.ok(applyAction(st, { type: 'addPeer', peerId: P, name: 'Pat' }, ctx(H, true)))
  assert.ok(applyAction(st, { type: 'setStage', stage: 'weather' }, ctx(H, true)))
  assert.ok(applyAction(st, { type: 'setWeather', emoji: '🌧️', word: 'meh' }, ctx(P)))
  assert.ok(applyAction(st, { type: 'setStage', stage: 'assess' }, ctx(H, true)))
}

test('happy path: full staged flow', () => {
  const st = mk()
  toAssess(st)
  // private assess
  assert.ok(applyAction(st, { type: 'addCard', column: 'well', text: 'ship day went smooth' }, ctx(H)))
  assert.ok(applyAction(st, { type: 'addCard', column: 'notwell', text: 'flaky CI blocked us' }, ctx(P)))
  // host cannot see... rather: peer P cannot see host's hidden card
  const pView = visibleCards(st, P)
  assert.equal(pView.length, 1)
  assert.equal(pView[0].text, 'flaky CI blocked us')
  // reveal on entering group
  assert.ok(applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true)))
  assert.equal(visibleCards(st, P).length, 2)
  assert.ok(st.cards.every(c => !c.hidden))
  // group + vote
  assert.ok(applyAction(st, { type: 'createGroup', title: 'CI pain' }, ctx(P)))
  const g = st.groups[0]
  assert.ok(applyAction(st, { type: 'moveCard', cardId: st.cards[1].id, groupId: g.id }, ctx(P)))
  assert.ok(applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true)))
  assert.ok(applyAction(st, { type: 'castVote', cardId: st.cards[1].id, delta: 1 }, ctx(H)))
  assert.equal(voteCount(st, st.cards[1].id), 1)
  assert.ok(applyAction(st, { type: 'setStage', stage: 'discuss' }, ctx(H, true)))
  assert.ok(applyAction(st, { type: 'setDiscussing', cardId: st.cards[1].id }, ctx(H)))
  assert.equal(st.discussing, st.cards[1].id)
  assert.ok(applyAction(st, { type: 'addNote', cardId: st.cards[1].id, text: 'move CI to queue' }, ctx(P)))
  assert.ok(applyAction(st, { type: 'addActionItem', text: 'fix flaky test X' }, ctx(P)))
  assert.ok(applyAction(st, { type: 'setStage', stage: 'done' }, ctx(H, true)))
  assert.equal(st.discussing, null)
  assert.equal(st.stage, 'done')
})

test('privacy: hidden cards invisible to others until reveal', () => {
  const st = mk()
  toAssess(st)
  applyAction(st, { type: 'addCard', column: 'well', text: 'secret card' }, ctx(H))
  assert.equal(visibleCards(st, P).length, 0)
  assert.equal(visibleCards(st, H).length, 1)
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  assert.equal(visibleCards(st, P).length, 1)
})

test('permissions: host-only and stage-gated actions rejected', () => {
  const st = mk()
  toAssess(st)
  // non-host cannot advance stage or change settings
  assert.equal(applyAction(st, { type: 'setStage', stage: 'group' }, ctx(P)), false)
  assert.equal(applyAction(st, { type: 'updateSettings', votesPerPerson: 1 }, ctx(P)), false)
  // cannot add cards outside assess stage
  applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true))
  assert.equal(applyAction(st, { type: 'addCard', column: 'well', text: 'late' }, ctx(P)), false)
  // cannot vote outside vote stage
  assert.equal(applyAction(st, { type: 'castVote', cardId: 'c1', delta: 1 }, ctx(P)), false)
  // cannot edit someone else's card
  applyAction(st, { type: 'setStage', stage: 'assess' }, ctx(H, true))
  applyAction(st, { type: 'addCard', column: 'well', text: 'mine' }, ctx(H))
  const c = st.cards[0]
  assert.equal(applyAction(st, { type: 'editCard', cardId: c.id, text: 'hijack' }, ctx(P)), false)
  assert.ok(applyAction(st, { type: 'editCard', cardId: c.id, text: 'edited' }, ctx(H, true))) // host can
})

test('voting: limit enforced, no self-vote by default, retract frees a vote', () => {
  const st = mk()
  toAssess(st)
  for (let i = 0; i < 3; i++) applyAction(st, { type: 'addCard', column: 'well', text: 'c' + i }, ctx(P))
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true))
  applyAction(st, { type: 'updateSettings', votesPerPerson: 2 }, ctx(H, true))
  const [c0, c1, c2] = st.cards
  assert.ok(applyAction(st, { type: 'castVote', cardId: c0.id, delta: 1 }, ctx(H)))
  assert.ok(applyAction(st, { type: 'castVote', cardId: c1.id, delta: 1 }, ctx(H)))
  assert.equal(applyAction(st, { type: 'castVote', cardId: c2.id, delta: 1 }, ctx(H)), false, 'limit reached')
  assert.equal(votesRemaining(st, H), 0)
  // self-vote blocked by default (all three cards are authored by P)
  assert.equal(applyAction(st, { type: 'castVote', cardId: c0.id, delta: 1 }, ctx(P)), false, 'self-vote blocked')
  // retract one vote frees it again
  assert.ok(applyAction(st, { type: 'castVote', cardId: c0.id, delta: -1 }, ctx(H)))
  assert.equal(votesRemaining(st, H), 1)
  // retracting when you have none on the card is rejected
  assert.equal(applyAction(st, { type: 'castVote', cardId: c0.id, delta: -1 }, ctx(H)), false)
  // allow self vote
  applyAction(st, { type: 'updateSettings', allowSelfVote: true }, ctx(H, true))
  assert.ok(applyAction(st, { type: 'castVote', cardId: c2.id, delta: 1 }, ctx(P)), 'self vote allowed now')
  // sorted by votes
  const sorted = sortedByVotes(st)
  assert.ok(voteCount(st, sorted[0].id) >= voteCount(st, sorted[1].id))
})

test('voting: several votes can be stacked on the same card', () => {
  const st = mk()
  toAssess(st)
  applyAction(st, { type: 'addCard', column: 'well', text: 'hot topic' }, ctx(P))
  applyAction(st, { type: 'addCard', column: 'well', text: 'other' }, ctx(P))
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true))
  applyAction(st, { type: 'updateSettings', votesPerPerson: 3 }, ctx(H, true))
  const [hot, other] = st.cards
  assert.ok(applyAction(st, { type: 'castVote', cardId: hot.id, delta: 1 }, ctx(H)))
  assert.ok(applyAction(st, { type: 'castVote', cardId: hot.id, delta: 1 }, ctx(H)), 'second vote on same card')
  assert.ok(applyAction(st, { type: 'castVote', cardId: hot.id, delta: 1 }, ctx(H)), 'third vote on same card')
  assert.equal(applyAction(st, { type: 'castVote', cardId: other.id, delta: 1 }, ctx(H)), false, 'budget exhausted')
  assert.equal(voteCount(st, hot.id), 3)
  assert.equal(totalCast(st, H), 3)
  assert.equal(votesRemaining(st, H), 0)
  // retract one: count drops, budget frees
  assert.ok(applyAction(st, { type: 'castVote', cardId: hot.id, delta: -1 }, ctx(H)))
  assert.equal(voteCount(st, hot.id), 2)
  assert.equal(votesRemaining(st, H), 1)
  assert.ok(applyAction(st, { type: 'castVote', cardId: other.id, delta: 1 }, ctx(H)))
  assert.equal(voteCount(st, other.id), 1)
})

test('vote visibility: private until the host reveals; reveal locks voting; visible past the vote stage', () => {
  const st = mk()
  toAssess(st)
  applyAction(st, { type: 'addCard', column: 'well', text: 'a' }, ctx(H))
  applyAction(st, { type: 'addCard', column: 'well', text: 'b' }, ctx(P))
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true))
  assert.equal(votesVisible(st), false, 'hidden at start of vote')
  // H votes on P's card (self-vote is blocked by default)
  assert.ok(applyAction(st, { type: 'castVote', cardId: st.cards[1].id, delta: 1 }, ctx(H)))
  assert.ok(applyAction(st, { type: 'castVote', cardId: st.cards[0].id, delta: 1 }, ctx(P)))
  assert.equal(allVoted(st), true)
  assert.equal(votesVisible(st), false, 'everyone voted, still private — only the host reveals')
  // non-host cannot reveal
  assert.equal(applyAction(st, { type: 'endVote' }, ctx(P)), false)
  assert.equal(votesVisible(st), false)
  // host reveals
  assert.ok(applyAction(st, { type: 'endVote' }, ctx(H, true)))
  assert.equal(votesVisible(st), true, 'host reveal makes votes visible')
  // the reveal locks voting — peers and host alike
  assert.equal(applyAction(st, { type: 'castVote', cardId: st.cards[0].id, delta: 1 }, ctx(H, true)), false, 'host locked after reveal')
  assert.equal(applyAction(st, { type: 'castVote', cardId: st.cards[1].id, delta: -1 }, ctx(P)), false, 'peer locked after reveal')
  assert.equal(voteCount(st, st.cards[0].id), 1, 'vote counts unchanged by rejected casts')
  // endVote only works in the vote stage; past it, votes are public anyway
  applyAction(st, { type: 'setStage', stage: 'discuss' }, ctx(H, true))
  assert.equal(applyAction(st, { type: 'endVote' }, ctx(H, true)), false)
  assert.equal(votesVisible(st), true, 'visible in discuss stage')
})

test('host can move the retro back to earlier stages for consultation', () => {
  const st = mk()
  toAssess(st)
  applyAction(st, { type: 'addCard', column: 'well', text: 'x' }, ctx(H))
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  assert.ok(st.cards.every(c => !c.hidden))
  // back to assess: allowed for host, cards stay revealed (consultation)
  assert.ok(applyAction(st, { type: 'setStage', stage: 'assess' }, ctx(H, true)))
  assert.equal(st.stage, 'assess')
  assert.ok(st.cards.every(c => !c.hidden), 'already-revealed cards stay visible')
  // back to lobby, then forward again
  assert.ok(applyAction(st, { type: 'setStage', stage: 'lobby' }, ctx(H, true)))
  assert.ok(applyAction(st, { type: 'setStage', stage: 'vote' }, ctx(H, true)))
  assert.equal(st.stage, 'vote')
  // non-host still cannot move stages at all
  assert.equal(applyAction(st, { type: 'setStage', stage: 'lobby' }, ctx(P)), false)
})

test('migrateState upgrades v1 boolean votes to counts and adds hostKey/weatherRevealed', () => {
  const old = { v: 1, votes: { a: { c1: true, c2: true }, b: { c1: true } }, votesOpen: undefined }
  const s = migrateState(old)
  assert.equal(s.v, 4)
  assert.equal(s.votesOpen, false)
  assert.equal(s.hostKey, null)
  assert.equal(s.weatherRevealed, false)
  assert.equal(s.votes.a.c1, 1)
  assert.equal(voteCount(s, 'c1'), 2)
  // idempotent on current state
  const s2 = migrateState(s)
  assert.equal(s2.v, 4)
  assert.equal(s2.votes.a.c1, 1)
})

test('host takeover: longest-joined survivor wins', () => {
  const peers = {
    a: { id: 'a', joinedAt: 100 },
    b: { id: 'b', joinedAt: 50 },
    c: { id: 'c', joinedAt: 300 },
  }
  assert.equal(nextHostId(peers, 'c', 'b'), 'a') // b (host) left -> a (joined 100 < 300)
  assert.equal(nextHostId(peers, 'a', 'b'), 'a') // a is next host
  assert.equal(nextHostId(peers, 'x', 'a'), 'b') // a left -> b
})

test('grouping: similar cards cluster, dissimilar do not', () => {
  assert.ok(similarity('deploy failed on friday', 'friday deploy failed') >= 0.34)
  assert.ok(similarity('deploy failed on friday', 'lunch was great') < 0.34)
  const cards = [
    { id: '1', text: 'deploy failed on friday' },
    { id: '2', text: 'friday deploy failed again' },
    { id: '3', text: 'standups too long' },
  ]
  const clusters = clusterCards(cards)
  assert.equal(clusters.length, 1)
  assert.deepEqual(new Set(clusters[0]), new Set(['1', '2']))
})

test('autoGroup action replaces groups and assigns cards (host only)', () => {
  const st = mk()
  toAssess(st)
  applyAction(st, { type: 'setStage', stage: 'group' }, ctx(H, true))
  applyAction(st, { type: 'addCard', column: 'well', text: 'x' }, ctx(H)) // too late, stage is group
  st.cards.push({ id: 'cX', column: 'well', text: 'deploy broke friday', authorId: H, hidden: false, groupId: null, createdAt: 1 })
  st.cards.push({ id: 'cY', column: 'well', text: 'friday deploy broke again', authorId: P, hidden: false, groupId: null, createdAt: 2 })
  st.cards.push({ id: 'cZ', column: 'well', text: 'nice lunch', authorId: P, hidden: false, groupId: null, createdAt: 3 })
  assert.equal(applyAction(st, { type: 'autoGroup' }, ctx(P)), false, 'non-host cannot auto-group')
  assert.ok(applyAction(st, { type: 'autoGroup' }, ctx(H, true)))
  assert.equal(st.groups.length, 1)
  assert.equal(st.cards.find(c => c.id === 'cX').groupId, st.groups[0].id)
  assert.equal(st.cards.find(c => c.id === 'cY').groupId, st.groups[0].id)
  assert.equal(st.cards.find(c => c.id === 'cZ').groupId, null)
})

test('stages list order', () => {
  assert.deepEqual(STAGES, ['lobby', 'weather', 'assess', 'group', 'vote', 'discuss', 'done'])
})

test('weather: picks save immediately, reveal is host-only + weather-stage-only, reveal locks picks', () => {
  const st = mk()
  applyAction(st, { type: 'addPeer', peerId: P, name: 'Pat' }, ctx(H, true))
  // reveal not possible outside the weather stage
  assert.equal(applyAction(st, { type: 'revealWeather' }, ctx(H, true)), false, 'no reveal in lobby')
  assert.ok(applyAction(st, { type: 'setStage', stage: 'weather' }, ctx(H, true)))
  // non-host cannot reveal
  assert.equal(applyAction(st, { type: 'revealWeather' }, ctx(P)), false, 'peer cannot reveal')
  // picks save and can be changed before the reveal
  assert.ok(applyAction(st, { type: 'setWeather', emoji: '☀️' }, ctx(P)))
  assert.ok(applyAction(st, { type: 'setWeather', emoji: '🌧️', word: 'meh' }, ctx(P)))
  assert.equal(st.weather[P].emoji, '🌧️')
  assert.equal(weatherVisible(st), false, 'hidden during weather stage before reveal')
  // host reveals
  assert.ok(applyAction(st, { type: 'revealWeather' }, ctx(H, true)))
  assert.equal(st.weatherRevealed, true)
  assert.equal(weatherVisible(st), true)
  // locked after reveal — even for the host
  assert.equal(applyAction(st, { type: 'setWeather', emoji: '☀️' }, ctx(P)), false, 'locked after reveal')
  assert.equal(applyAction(st, { type: 'setWeather', emoji: '⛈️' }, ctx(H, true)), false, 'host locked too')
  assert.equal(st.weather[P].emoji, '🌧️')
  // still rejected in later stages
  assert.ok(applyAction(st, { type: 'setStage', stage: 'assess' }, ctx(H, true)))
  assert.equal(applyAction(st, { type: 'setWeather', emoji: '☀️' }, ctx(P)), false, 'no picks in assess')
  assert.equal(weatherVisible(st), true, 'visible once past the weather stage')
})
