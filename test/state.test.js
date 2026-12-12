import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createState, applyAction, visibleCards, votesRemaining, voteCount, totalCast,
  votesVisible, allVoted, migrateState, weatherVisible, participant, participants, reidentifyPeer,
  canVisitStage, canEditCard, canVoteFor, canGroup, canSetReady, isReady, remainingMs,
  sortedByVotes, nextHostId, clusterCards, similarity,
} from '../src/state.js'

const H = 'host1', P = 'peer1', Q = 'peer2'

function room() {
  let now = 1000
  const st = createState({ room: 'ABCDE', hostId: H, name: '  Alex ', now })
  const send = (peerId, type, data) => applyAction(st, { ...data, type }, { peerId, isHost: peerId === st.hostId, now: ++now })
  const host = (type, data) => send(H, type, data)
  const peer = (type, data) => send(P, type, data)
  const stage = name => host('setStage', { stage: name })
  assert.ok(host('addPeer', { peerId: P, name: 'Pat' }))
  return { st, send, host, peer, stage }
}

function assess(r = room()) {
  assert.ok(r.stage('weather'))
  assert.ok(r.peer('setWeather', { emoji: '🌧️', word: 'meh' }))
  assert.ok(r.host('revealWeather'))
  assert.ok(r.stage('assess'))
  return r
}

function twoCards(r) {
  assert.ok(r.host('addCard', { column: 'well', text: 'ship day went smooth' }))
  assert.ok(r.peer('addCard', { column: 'notwell', text: 'flaky CI blocked us' }))
  return r.st.cards
}

function group(r) {
  assert.ok(r.host('revealCards'))
  assert.ok(r.stage('group'))
}

function discuss(r) {
  group(r)
  assert.ok(r.stage('vote'))
  assert.ok(r.host('endVote'))
  assert.ok(r.stage('discuss'))
}

const ballot = (card, delta = 1) => ({ cardId: card.id, delta })

test('navigation cannot skip any private input or implicitly reveal it', () => {
  const { st, host, peer, stage } = room()
  const denied = (...stages) => {
    for (const target of stages) {
      assert.equal(canVisitStage(st, target), false, target)
      assert.equal(stage(target), false, target)
    }
  }
  assert.equal(st.peers[H].name, 'Alex')
  assert.equal(host('revealWeather'), false)
  assert.equal(host('revealCards'), false)
  assert.equal(host('endVote'), false)
  assert.equal(peer('setStage', { stage: 'weather' }), false)
  assert.equal(peer('updateSettings', { votesPerPerson: 1 }), false)
  assert.ok(peer('setWeather', { emoji: '☀️' }))
  denied('assess', 'group', 'vote', 'discuss', 'done', 'invalid')
  assert.equal(weatherVisible(st), false)
  assert.ok(stage('weather'))
  assert.ok(peer('setWeather', { emoji: '🌧️', word: 'meh' }))
  denied('assess', 'done')
  assert.equal(st.stage, 'weather')
  assert.equal(peer('revealWeather'), false)
  assert.ok(host('revealWeather'))
  assert.equal(st.stage, 'weather')
  assert.equal(weatherVisible(st), true)
  assert.deepEqual([st.weather[P].emoji, st.weather[P].word], ['🌧️', 'meh'])
  assert.equal(peer('setWeather', { emoji: '☀️' }), false)
  denied('group', 'vote', 'discuss', 'done')
  assert.ok(stage('assess'))
  denied('group', 'done')
  assert.ok(host('revealCards'))
  assert.equal(st.stage, 'assess')
  assert.ok(stage('vote'), 'grouping is skippable once cards are public')
  denied('discuss', 'done')
  assert.equal(st.stage, 'vote')
  assert.equal(votesVisible(st), false)
  assert.ok(host('endVote'))
  assert.equal(st.stage, 'vote')
  assert.ok(stage('done'))
  assert.ok(stage('lobby'))
  assert.equal(weatherVisible(st), true)
  assert.equal(votesVisible(st), true)
  assert.equal(host('setWeather', { emoji: '🌤️' }), false)
  assert.ok(stage('done'), 'previous reveals stay valid after backtracking')
})

test('only the author can edit or delete private Assess cards; reveal permanently locks cards', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  assert.deepEqual(visibleCards(st, H), [mine])
  assert.deepEqual(visibleCards(st, P), [theirs])
  assert.equal(peer('revealCards'), false)
  assert.equal(host('editCard', { cardId: theirs.id, text: 'hijacked' }), false)
  assert.equal(host('deleteCard', { cardId: theirs.id }), false)
  assert.equal(canEditCard(st, theirs, P), true)
  assert.ok(peer('editCard', { cardId: theirs.id, text: '  fix flaky CI  ' }))
  assert.equal(theirs.text, 'fix flaky CI')
  assert.ok(host('addCard', { column: 'try', text: 'draft' }))
  assert.ok(host('deleteCard', { cardId: st.cards[2].id }))
  assert.deepEqual(st.cards, [mine, theirs])

  const assertLocked = () => {
    assert.deepEqual(visibleCards(st, P), [mine, theirs])
    assert.equal(canEditCard(st, theirs, P), false)
    assert.equal(peer('editCard', { cardId: theirs.id, text: 'too late' }), false)
    assert.equal(host('deleteCard', { cardId: mine.id }), false)
    assert.equal(host('addCard', { column: 'try', text: 'too late' }), false)
  }
  assert.ok(host('revealCards'))
  assertLocked()
  assert.ok(stage('group'))
  assertLocked()
  assert.ok(stage('assess'))
  assertLocked()
})

test('voting: valid participants can stack votes, eligibility includes budget, retracting restores it', () => {
  const r = assess()
  const { st, send, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  assert.equal(canVoteFor(st, theirs, H), false)
  assert.equal(host('castVote', ballot(theirs)), false)
  group(r)
  assert.ok(stage('vote'))
  assert.ok(host('updateSettings', { votesPerPerson: 2 }))
  assert.equal(canVoteFor(st, mine, H), false)
  assert.equal(canVoteFor(st, theirs, Q), false)
  assert.equal(host('castVote', ballot(mine)), false)
  assert.equal(send(Q, 'castVote', ballot(theirs)), false)
  assert.equal(host('castVote', ballot(theirs, 0)), false)
  assert.equal(canVoteFor(st, theirs, H), true)
  assert.ok(host('castVote', ballot(theirs)))
  assert.ok(host('castVote', ballot(theirs)))
  assert.equal(canVoteFor(st, theirs, H), false)
  assert.equal(host('castVote', ballot(theirs)), false)
  assert.equal(voteCount(st, theirs.id), 2)
  assert.equal(totalCast(st, H), 2)
  assert.equal(votesRemaining(st, H), 0)
  assert.ok(host('castVote', ballot(theirs, -1)))
  assert.equal(votesRemaining(st, H), 1)
  assert.equal(host('castVote', ballot(mine, -1)), false)
  assert.ok(host('updateSettings', { allowSelfVote: true }))
  assert.equal(canVoteFor(st, theirs, P), true)
  assert.ok(peer('castVote', ballot(theirs)))
  assert.deepEqual(sortedByVotes(st), [theirs, mine])
})

test('vote reveal and backward navigation preserve the result and lock ballot settings', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  group(r)
  assert.ok(stage('vote'))
  assert.ok(host('castVote', ballot(theirs)))
  assert.ok(peer('castVote', ballot(mine)))
  assert.equal(allVoted(st), true)
  assert.equal(votesVisible(st), false)
  assert.equal(peer('endVote'), false)
  assert.ok(host('endVote'))
  for (const target of ['vote', 'discuss', 'done', 'lobby', 'vote']) {
    assert.ok(stage(target))
    assert.equal(votesVisible(st), true)
    assert.equal(canVoteFor(st, theirs, H), false)
    assert.equal(host('castVote', ballot(theirs)), false)
    assert.equal(peer('castVote', ballot(mine, -1)), false)
    assert.equal(host('updateSettings', { votesPerPerson: 1 }), false)
    assert.equal(host('updateSettings', { allowSelfVote: true }), false)
  }
  assert.ok(stage('lobby'))
  assert.ok(host('updateSettings', { timerMinutes: 2 }))
  assert.equal(st.settings.timerMinutes, 2)
  assert.deepEqual(st.cards.map(c => voteCount(st, c.id)), [1, 1])
})

test('departures preserve weather, attribution and every vote; a returning ID keeps its identity', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  group(r)
  assert.ok(stage('vote'))
  assert.ok(peer('castVote', ballot(mine)))
  assert.ok(peer('castVote', ballot(mine)))
  assert.ok(host('castVote', ballot(theirs)))
  assert.ok(peer('setName', { name: 'Pat Green' }))
  const identity = { ...st.peers[P] }
  const weather = { ...st.weather[P] }
  assert.ok(host('removePeer', { peerId: P }))
  assert.equal(st.peers[P], undefined)
  assert.deepEqual(participant(st, P), identity)
  assert.equal(participants(st).length, 2)
  assert.deepEqual(st.weather[P], weather)
  assert.equal(voteCount(st, mine.id), 2)
  assert.equal(totalCast(st, P), 2)
  assert.equal(canVoteFor(st, mine, P), false)
  assert.equal(peer('castVote', ballot(mine, -1)), false)
  assert.ok(host('castVote', ballot(theirs, -1)))
  assert.equal(allVoted(st), false, 'a departed ballot does not fill a live participant’s progress')
  assert.ok(host('castVote', ballot(theirs)))
  assert.equal(allVoted(st), true)
  assert.ok(host('addPeer', { peerId: P, name: 'anon' }))
  assert.deepEqual(st.peers[P], identity)
  assert.equal(st.departed[P], undefined)
  assert.equal(participants(st).length, 2)
  assert.deepEqual(st.weather[P], weather)
  assert.equal(votesRemaining(st, P), 3)
  assert.equal(voteCount(st, mine.id), 2)
})

test('reidentification preserves a departed author’s contributions, including votes under both IDs', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  group(r)
  assert.ok(stage('vote'))
  assert.ok(peer('castVote', ballot(mine)))
  assert.ok(peer('castVote', ballot(mine)))
  assert.ok(host('addPeer', { peerId: Q, name: 'anon' }))
  assert.ok(r.send(Q, 'castVote', ballot(mine)))
  assert.ok(host('endVote'))
  assert.ok(stage('discuss'))
  assert.ok(peer('addNote', { cardId: theirs.id, text: 'Investigation notes' }))
  assert.ok(peer('addActionItem', { cardId: theirs.id, ownerId: H, text: 'Pair on CI' }))
  assert.ok(host('addActionItem', { cardId: theirs.id, ownerId: P, text: 'Fix CI' }))
  const identity = { ...st.peers[P], id: Q }
  const weather = { ...st.weather[P] }
  assert.ok(host('removePeer', { peerId: P }))
  assert.ok(reidentifyPeer(st, P, Q))
  assert.deepEqual(participant(st, Q), identity)
  assert.equal(participant(st, P), undefined)
  assert.deepEqual(participants(st).map(p => p.id), [H, Q])
  assert.deepEqual(st.weather[Q], weather)
  assert.equal(st.weather[P], undefined)
  assert.equal(st.votes[P], undefined)
  assert.equal(totalCast(st, Q), 3)
  assert.equal(voteCount(st, mine.id), 3)
  assert.equal(theirs.authorId, Q)
  assert.equal(st.notes[0].authorId, Q)
  assert.deepEqual(st.actionItems.map(a => [a.authorId, a.ownerId]), [[Q, H], [H, Q]])
  assert.ok(reidentifyPeer(st, H, 'new-host'))
  assert.equal(st.hostId, 'new-host')
  assert.equal(st.actionItems[0].ownerId, 'new-host')
  assert.equal(st.actionItems[1].authorId, 'new-host')
})

test('discussion records only topics actually focused, with stable explicit targets and separate owners', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [first, second] = twoCards(r)
  assert.ok(host('addCard', { column: 'try', text: 'Not focused' }))
  const unfocused = st.cards[2]
  discuss(r)
  assert.ok(peer('setDiscussing', { cardId: first.id }))
  assert.ok(peer('setDiscussing', { cardId: second.id }))
  assert.ok(host('addNote', { cardId: first.id, text: 'Submitted after someone changed focus' }))
  assert.ok(host('addActionItem', { cardId: first.id, ownerId: P, text: 'Set up the pipeline' }))
  assert.ok(host('setDiscussing', { cardId: first.id }))
  assert.ok(host('setDiscussing', { cardId: null }))
  assert.equal(host('setDiscussing', { cardId: 'missing' }), false)
  assert.equal(peer('addNote', { cardId: 'missing', text: 'Invalid topic' }), false)
  assert.equal(peer('addActionItem', { cardId: 'missing', text: 'Invalid topic' }), false)
  assert.equal(host('addActionItem', { cardId: second.id, ownerId: 'missing', text: 'Invalid owner' }), false)
  assert.ok(host('removePeer', { peerId: P }))
  assert.ok(host('addActionItem', { cardId: unfocused.id, ownerId: P, text: 'Confirm with Pat' }))
  assert.ok(stage('done'))
  assert.ok(host('addActionItem', { text: 'Post the summary' }))
  assert.deepEqual(st.discussed, [first.id, second.id])
  assert.deepEqual(st.notes.map(n => n.cardId), [first.id])
  assert.deepEqual(st.actionItems.map(a => [a.cardId, a.authorId, a.ownerId]), [
    [first.id, H, P], [unfocused.id, H, P], [null, H, null],
  ])
  assert.equal(st.discussing, null)
  assert.ok(host('toggleActionItem', { id: st.actionItems[0].id }))
  assert.equal(st.actionItems[0].done, true)
})

test('migration upgrades legacy booleans but does not publish private input based on stage', () => {
  const st = migrateState({
    v: 1, stage: 'done', peers: { [H]: { id: H, name: 'Alex', color: '#c98a7d' } },
    cards: [{ id: 'c1', authorId: H, hidden: true }],
    weather: { [H]: { emoji: '☀️' } }, votes: { a: { c1: true }, b: { c1: true, c2: false } },
    notes: [{ text: 'Legacy general note' }], actionItems: [{ text: 'Legacy action', authorId: H }],
  })
  assert.equal(st.v, 6)
  assert.equal(st.stage, 'weather')
  assert.equal(st.hostKey, null)
  assert.equal(weatherVisible(st), false)
  assert.deepEqual(visibleCards(st, P), [])
  assert.equal(votesVisible(st), false)
  assert.equal(st.votes.a.c1, 1)
  assert.equal(st.votes.b.c2, 0)
  assert.equal(voteCount(st, 'c1'), 2)
  assert.equal(st.peers[H].color, 'var(--group-1)')
  assert.equal(st.notes[0].cardId, null)
  assert.deepEqual(st.actionItems[0], { text: 'Legacy action', authorId: H, cardId: null, ownerId: null })
  assert.deepEqual(st.discussed, [])
  assert.deepEqual(migrateState(JSON.parse(JSON.stringify(st))), st)
})

test('migration keeps previously published results without leaking cards from a legacy backjump', () => {
  const legacy = {
    v: 4, stage: 'discuss', weatherRevealed: true, votesOpen: true,
    peers: { [H]: { id: H, name: 'Alex', color: '#8aa5c2' } },
    cards: [{ id: 'public', hidden: false, authorId: H }], discussing: 'public',
    votes: { [P]: { public: 2 } },
  }
  const published = migrateState(structuredClone(legacy))
  assert.equal(published.stage, 'discuss')
  assert.equal(published.peers[H].color, 'var(--group-4)')
  assert.equal(weatherVisible(published), true)
  assert.equal(votesVisible(published), true)
  assert.deepEqual(visibleCards(published, P).map(c => c.id), ['public'])
  assert.deepEqual(published.discussed, ['public'])
  assert.equal(voteCount(published, 'public'), 2)

  legacy.cards.push({ id: 'private', hidden: true, authorId: H })
  const mixed = migrateState(legacy)
  assert.equal(mixed.stage, 'assess')
  assert.equal(canVisitStage(mixed, 'group'), false)
  assert.deepEqual(visibleCards(mixed, P), [])
  assert.equal(canEditCard(mixed, mixed.cards[0], H), false)
  assert.equal(canEditCard(mixed, mixed.cards[1], H), true)
})

test('timers run only for active work and restart only on a new activity', () => {
  const r = room()
  const { st, host, peer, stage } = r
  assert.equal(st.timer, null)
  assert.equal(peer('updateSettings', { weatherMinutes: 2 }), false)
  assert.ok(host('updateSettings', { assessMinutes: 3, groupMinutes: 0, voteMinutes: 99 }))
  assert.ok(stage('weather'))
  assert.equal(st.timer.durationMs, 60_000)
  const { id: weather, endsAt } = st.timer
  assert.ok(stage('weather'))
  assert.equal(st.timer.id, weather)
  assert.equal(st.timer.endsAt, endsAt)
  assert.ok(stage('lobby'))
  assert.equal(st.timer, null)
  assert.ok(stage('weather'))
  assert.notEqual(st.timer.id, weather)
  assert.equal(host('updateSettings', { weatherMinutes: 3 }), false)
  assert.equal(host('extendTimer', { activity: weather }), false)
  assert.ok(host('revealWeather'))
  assert.equal(st.timer, null)
  assert.ok(stage('assess'))
  assert.equal(st.timer.durationMs, 180_000)
  const [first, second] = twoCards(r)
  assert.ok(host('revealCards'))
  assert.equal(st.timer, null)
  assert.ok(stage('group'))
  assert.equal(st.timer.durationMs, 60_000)
  assert.ok(stage('vote'))
  assert.equal(st.timer.durationMs, 3_600_000)
  assert.ok(stage('group'))
  assert.equal(st.timer, null, 'grouping is locked once voting starts')
  assert.ok(stage('vote'))
  assert.ok(host('endVote'))
  assert.equal(st.timer, null)
  assert.ok(stage('discuss'))
  assert.equal(st.timer, null)
  assert.ok(peer('setDiscussing', { cardId: first.id }))
  assert.equal(st.timer.durationMs, 300_000)
  const firstTimer = structuredClone(st.timer)
  assert.ok(peer('setReady', { activity: firstTimer.id, ready: true }))
  assert.ok(stage('discuss'))
  assert.ok(host('setDiscussing', { cardId: first.id }))
  assert.equal(st.timer.id, firstTimer.id)
  assert.equal(st.timer.endsAt, firstTimer.endsAt)
  assert.equal(isReady(st, P), true)
  assert.ok(peer('setDiscussing', { cardId: second.id }))
  assert.equal(isReady(st, P), false)
  assert.equal(peer('setReady', { activity: firstTimer.id, ready: true }), false)
  assert.ok(peer('setDiscussing', { cardId: first.id }))
  assert.notEqual(st.timer.id, firstTimer.id)
  assert.ok(peer('setDiscussing', { cardId: null }))
  assert.equal(st.timer, null)
  assert.ok(peer('setDiscussing', { cardId: second.id }))
  assert.ok(stage('done'))
  assert.equal(st.timer, null)
})

test('timer pause and resume use host time; extending after expiry does not reveal or advance', () => {
  const { st, stage, peer } = room()
  assert.ok(stage('weather'))
  const { id: activity, endsAt } = st.timer
  const sendAt = (type, now) => applyAction(st, { type, activity }, { peerId: H, isHost: true, now })
  for (const type of ['pauseTimer', 'resumeTimer', 'extendTimer']) assert.equal(peer(type, { activity }), false)
  assert.equal(sendAt('resumeTimer', endsAt - 1000), false)
  assert.ok(sendAt('pauseTimer', endsAt - 1000))
  assert.equal(sendAt('pauseTimer', endsAt), false)
  assert.equal(remainingMs(st, endsAt + 5000), 1000)
  assert.ok(sendAt('extendTimer', endsAt + 5000))
  assert.equal(remainingMs(st, endsAt + 10_000), 61_000)
  assert.equal(st.timer.durationMs, 120_000)
  assert.ok(sendAt('resumeTimer', endsAt + 10_000))
  assert.equal(st.timer.endsAt, endsAt + 71_000)
  assert.equal(remainingMs(st, endsAt + 11_000), 60_000)
  assert.equal(remainingMs(st, endsAt + 99_000), 0)
  assert.ok(sendAt('extendTimer', endsAt + 99_000))
  assert.equal(remainingMs(st, endsAt + 99_000), 60_000)
  assert.equal(st.timer.durationMs, 180_000)
  assert.equal(st.stage, 'weather')
  assert.equal(weatherVisible(st), false)
})

test('weather readiness can be undone and resubmitted without exposing the weather', () => {
  const { st, host, peer, stage } = room()
  assert.ok(host('setWeather', { emoji: '☀️' }))
  assert.ok(stage('weather'))
  const activity = st.timer.id
  assert.equal(isReady(st, H), true)
  assert.equal(canSetReady(st, P), false)
  assert.equal(peer('setReady', { activity, ready: true }), false)
  assert.ok(peer('setWeather', { emoji: '🌧️' }))
  assert.equal(canSetReady(st, P), true)
  assert.equal(isReady(st, P), true)
  assert.equal(weatherVisible(st), false)
  assert.ok(peer('setReady', { activity, ready: false }))
  assert.equal(isReady(st, P), false)
  assert.equal(isReady(st, H), true)
  assert.equal(peer('setReady', { activity, ready: 'true' }), false)
  assert.equal(peer('setReady', { ready: true }), false)
  assert.ok(peer('setReady', { activity, ready: true }))
  assert.ok(peer('setReady', { activity, ready: false }))
  assert.ok(peer('setWeather', { emoji: '🌤️' }))
  assert.equal(isReady(st, P), true)
  assert.ok(host('revealWeather'))
  assert.equal(isReady(st, P), false)
  assert.equal(peer('setReady', { activity, ready: false }), false)
})

test('vote readiness respects manual choice and follows a spent or restored vote budget', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  const [mine, theirs] = twoCards(r)
  group(r)
  assert.ok(stage('vote'))
  assert.ok(host('updateSettings', { votesPerPerson: 1 }))
  const activity = st.timer.id
  assert.ok(host('setReady', { activity, ready: true }), 'hosts can opt to leave votes unspent')
  assert.ok(peer('castVote', ballot(mine)))
  assert.equal(isReady(st, P), true)
  assert.equal(votesVisible(st), false)
  assert.ok(peer('castVote', ballot(mine, -1)))
  assert.equal(isReady(st, P), false)
  assert.ok(peer('castVote', ballot(mine)))
  assert.ok(peer('setReady', { activity, ready: false }))
  assert.equal(isReady(st, P), false)
  assert.ok(peer('castVote', ballot(mine, -1)))
  assert.ok(peer('castVote', ballot(mine)))
  assert.equal(isReady(st, P), true)
  assert.ok(host('castVote', ballot(theirs)))
  assert.ok(host('castVote', ballot(theirs, -1)))
  assert.equal(isReady(st, H), true)
  assert.ok(host('endVote'))
  assert.equal(isReady(st, P), false)
  assert.equal(isReady(st, H), false)
})

test('readiness and paused deadline survive departures, reidentification and host changes', () => {
  const { st, host, peer, send } = assess()
  const activity = st.timer.id
  assert.ok(peer('setReady', { activity, ready: true }))
  assert.ok(host('setReady', { activity, ready: true }))
  assert.ok(host('pauseTimer', { activity }))
  const paused = remainingMs(st, 200_000)
  assert.ok(host('removePeer', { peerId: P }))
  assert.equal(isReady(st, P), false)
  assert.equal(peer('setReady', { activity, ready: false }), false)
  assert.ok(host('addPeer', { peerId: P }))
  assert.equal(isReady(st, P), true)
  assert.ok(host('removePeer', { peerId: P }))
  assert.ok(host('addPeer', { peerId: Q }))
  assert.ok(send(Q, 'setReady', { activity, ready: true }))
  assert.ok(send(Q, 'setReady', { activity, ready: false }))
  assert.ok(reidentifyPeer(st, P, Q))
  assert.equal(isReady(st, Q), true)
  assert.equal(isReady(st, P), false)
  assert.ok(reidentifyPeer(st, H, 'new-host'))
  assert.equal(isReady(st, 'new-host'), true)
  assert.equal(st.timer.id, activity)
  const snapshot = migrateState(JSON.parse(JSON.stringify(st)), 200_000)
  assert.equal(remainingMs(snapshot, 200_000), paused)
  assert.equal(isReady(snapshot, Q), true)
  assert.equal(host('resumeTimer', { activity }), false)
  assert.ok(send('new-host', 'resumeTimer', { activity }))
  assert.ok(send('new-host', 'setStage', { stage: 'lobby' }))
  assert.equal(isReady(st, Q), false)
})

test('migration fills timers for active saved phases and preserves a legacy discussion deadline', () => {
  const r = assess()
  const [first] = twoCards(r)
  discuss(r)
  assert.ok(r.host('setDiscussing', { cardId: first.id }))
  const { timer, ...legacy } = r.st
  const now = 200_000
  legacy.v = 5
  legacy.discussStartedAt = 100_000
  legacy.settings = { votesPerPerson: 5, timerMinutes: 3, allowSelfVote: false }
  const migrated = migrateState(structuredClone(legacy), now)
  assert.equal(remainingMs(migrated, now), 80_000)
  assert.equal(migrated.settings.weatherMinutes, 1)
  assert.equal(migrated.settings.assessMinutes, 5)
  assert.equal(migrated.settings.groupMinutes, 2)
  assert.equal(migrated.settings.voteMinutes, 2)
  assert.equal(Object.hasOwn(migrated, 'discussStartedAt'), false)
  assert.equal(remainingMs(migrateState(JSON.parse(JSON.stringify(migrated)), now + 1000), now + 1000), 79_000)
  const vote = migrateState({ ...structuredClone(legacy), stage: 'vote', votesOpen: false }, now)
  assert.equal(remainingMs(vote, now), 120_000)
  const locked = migrateState({ ...structuredClone(legacy), stage: 'group' }, now)
  assert.equal(locked.timer, null)
})

test('host takeover: longest-joined survivor wins', () => {
  const peers = {
    a: { id: 'a', joinedAt: 100 },
    b: { id: 'b', joinedAt: 50 },
    c: { id: 'c', joinedAt: 300 },
  }
  assert.equal(nextHostId(peers, 'c', 'b'), 'a')
  assert.equal(nextHostId(peers, 'a', 'b'), 'a')
  assert.equal(nextHostId(peers, 'x', 'a'), 'b')
})

test('grouping: similar cards cluster, dissimilar do not', () => {
  assert.ok(similarity('deploy failed on friday', 'friday deploy failed') >= 0.34)
  assert.ok(similarity('deploy failed on friday', 'lunch was great') < 0.34)
  const cards = [
    { id: '1', text: 'deploy failed on friday' },
    { id: '2', text: 'friday deploy failed again' },
    { id: '3', text: 'standups too long' },
  ]
  assert.deepEqual(clusterCards(cards).map(ids => ids.sort()), [['1', '2']])
})

test('auto-group never edits manual groups; starting Vote locks every grouping action', () => {
  const r = assess()
  const { st, host, peer, stage } = r
  for (const text of ['deploy broke friday again', 'deploy broke friday', 'friday deploy broke yet again', 'nice lunch']) {
    assert.ok(peer('addCard', { column: 'well', text }))
  }
  const [manualCard, autoA, autoB, unrelated] = st.cards
  group(r)
  assert.equal(canGroup(st), true)
  assert.ok(peer('createGroup', { title: 'Manual' }))
  const manual = { ...st.groups[0] }
  assert.ok(peer('moveCard', { cardId: manualCard.id, groupId: manual.id }))
  assert.equal(peer('autoGroup'), false)
  assert.ok(host('autoGroup'))
  assert.deepEqual(st.groups[0], manual)
  assert.equal(manualCard.groupId, manual.id)
  assert.equal(autoA.groupId, st.groups[1].id)
  assert.equal(autoB.groupId, autoA.groupId)
  assert.equal(unrelated.groupId, null)
  assert.equal(host('autoGroup'), false, 'no regrouping when no similar cards remain ungrouped')
  assert.ok(stage('vote'))
  assert.ok(stage('group'))
  assert.equal(canGroup(st), false)
  assert.equal(host('createGroup', { title: 'Too late' }), false)
  assert.equal(peer('renameGroup', { groupId: manual.id, title: 'Too late' }), false)
  assert.equal(host('deleteGroup', { groupId: manual.id }), false)
  assert.equal(peer('moveCard', { cardId: manualCard.id, groupId: null }), false)
  assert.equal(host('autoGroup'), false)
  assert.deepEqual(st.groups[0], manual)
  assert.equal(manualCard.groupId, manual.id)
})
