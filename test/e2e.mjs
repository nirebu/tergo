// A full retro over the real Trystero mesh; public tracker/relay access required.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const PORT = 8129
const BASE = `http://127.0.0.1:${PORT}/index.html`
const LINK_TIMEOUT = 40_000
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' })
const wait = async (page, label, predicate, args = [], timeout = 8000) => {
  try { await page.waitForFunction(predicate, { timeout, polling: 150 }, ...args) }
  catch (cause) { throw new Error(`Timed out: ${label}`, { cause }) }
  console.log('  ✓', label)
}
const submit = (page, action) => page.evaluate(a => window.__tergo.session.submit(a), action)
const load = (page, url = BASE) => page.goto(url, { waitUntil: 'load' })

let browser
try {
  browser = await puppeteer.launch({
    executablePath: '/usr/bin/chromium', headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  })
  async function newPage(tag) {
    const context = await browser.createBrowserContext()
    const page = await context.newPage()
    page.on('pageerror', e => console.error(`[${tag}]`, e.message))
    return page
  }
  const A = await newPage('A')
  const B = await newPage('B')
  await load(A)
  await load(B, BASE + '#room=BAD-CODEEXTRA')
  assert(await B.$('[role="alert"]'), 'malformed invites show an error')
  assert.equal(await B.evaluate(() => window.__tergo.session), null)

  await A.bringToFront()
  await A.type('#nameInput', 'Alice')
  await A.click('form[data-form="createRoom"] button')
  await wait(A, 'Alice created a room with her entered name', () => {
    const { session, ui } = window.__tergo
    return ui.room?.length === 8 && session.status === 'host' && session.state.peers[session.selfId]?.name === 'Alice'
  })
  const room = await A.evaluate(() => window.__tergo.ui.room)
  const invite = BASE + '#room=' + room
  const firstHost = await A.evaluate(() => window.__tergo.session.selfId)
  assert(await A.evaluate(() => new URLSearchParams(location.hash.slice(1)).has('host')), 'host URL includes recovery key')

  await B.bringToFront()
  await B.type('#nameInput', 'Bob')
  await B.type('form[data-form="joinCode"] input[data-draft="joinCode"]', room)
  const preview = async () => {
    await B.click('form[data-form="joinCode"] button')
    await wait(B, 'code preview shows Alice and the current stage', () => {
      const panel = document.querySelector('.preview-card')
      return panel?.innerText.includes('Alice') && panel.innerText.includes('Lobby') &&
        !panel.querySelector('[data-act="confirmJoin"]').disabled
    }, [], LINK_TIMEOUT)
    assert.deepEqual(await A.evaluate(() => Object.values(window.__tergo.session.state.peers).map(peer => peer.name)), ['Alice'])
  }
  await preview()
  await B.click('[data-act="cancelPreview"]')
  await wait(B, 'Back leaves preview without joining', () => !!document.querySelector('.joinpanel') && !window.__tergo.session)
  await preview()
  await B.click('[data-act="confirmJoin"]')
  await wait(A, 'Alice sees Bob only after he confirms', () => Object.values(window.__tergo.session.state.peers).some(peer => peer.name === 'Bob'))
  await wait(B, 'Bob enters the existing room', () => {
    const { session, ui } = window.__tergo
    return !ui.preview && session.status === 'peer' && !!document.querySelector('.sidebar') && session.state?.peers[session.selfId]?.name === 'Bob'
  })
  const bob = await B.evaluate(() => window.__tergo.session.selfId)

  const stage = async name => {
    await submit(A, { type: 'setStage', stage: name })
    await wait(B, `Bob sees the ${name} stage`, name => window.__tergo.session.state.stage === name, [name])
  }
  await stage('weather')
  await submit(A, { type: 'setWeather', emoji: '☀️' })
  await submit(B, { type: 'setWeather', emoji: '🌧️' })
  await wait(A, 'both check-ins synced', () => Object.keys(window.__tergo.session.state.weather).length === 2)
  await submit(A, { type: 'revealWeather' })
  await wait(B, 'weather reveal shows both tied outcomes', () => {
    const overall = document.querySelector('.weather-overall')?.textContent
    return window.__tergo.session.state.weatherRevealed &&
      overall?.includes('Tied') && overall.includes('☀️') && overall.includes('🌧️')
  })
  await stage('assess')

  await submit(A, { type: 'addCard', column: 'well', text: 'deploy broke on friday' })
  await submit(B, { type: 'addCard', column: 'notwell', text: 'friday deploy broke again' })
  await wait(A, 'both authors submitted a card', () => window.__tergo.session.state.cards.length === 2)
  assert(await A.evaluate(() => !document.querySelector('#view').textContent.includes('friday deploy broke again')), 'private card text is hidden in the assessment UI')
  assert.equal(await submit(A, { type: 'setStage', stage: 'group' }), false)
  await submit(A, { type: 'revealCards' })
  await wait(B, 'card reveal synced without changing the stage', () => {
    const st = window.__tergo.session.state
    return st.cardsRevealed && st.cards.every(card => !card.hidden) && st.stage === 'assess'
  })
  assert.equal(await B.$('.card .tools'), null, 'revealing cards removes editing tools from Assess')
  await stage('group')
  assert.equal(await B.$('.card .tools'), null, 'grouping does not restore card editing tools')
  await submit(A, { type: 'autoGroup' })
  await wait(B, 'similar cards cluster on both peers', () => window.__tergo.session.state.groups.length === 1)

  await stage('vote')
  const [aliceCard, bobCard] = await A.evaluate(() => window.__tergo.session.state.cards.map(c => c.id))
  await submit(A, { type: 'castVote', cardId: bobCard, delta: 1 })
  await submit(A, { type: 'castVote', cardId: bobCard, delta: 1 })
  await submit(B, { type: 'castVote', cardId: aliceCard, delta: 1 })
  await wait(B, 'each vote synced once, including stacked votes', (alice, bob, onAlice, onBob) => {
    const st = window.__tergo.session.state
    return st.votes[alice]?.[onBob] === 2 && st.votes[bob]?.[onAlice] === 1 && !st.votesOpen
  }, [firstHost, bob, aliceCard, bobCard])
  await submit(A, { type: 'endVote' })
  await wait(B, 'vote reveal synced', () => window.__tergo.session.state.votesOpen)
  assert.equal(await submit(A, { type: 'castVote', cardId: bobCard, delta: 1 }), false)
  await stage('discuss')
  await submit(A, { type: 'setDiscussing', cardId: bobCard })
  await wait(B, 'discussion focus synced', id => window.__tergo.session.state.discussing === id, [bobCard])
  await submit(B, { type: 'addNote', cardId: bobCard, text: 'Agree on the follow-up' })
  await submit(B, { type: 'addActionItem', cardId: bobCard, ownerId: firstHost, text: 'add smoke test after deploys' })
  await wait(A, 'notes and commitment synced', () => {
    const st = window.__tergo.session.state
    return st.notes.length === 1 && st.actionItems.length === 1
  })

  await A.reload({ waitUntil: 'load' })
  await wait(A, 'Alice reclaims the room after refreshing', () => window.__tergo.session?.status === 'host', [], LINK_TIMEOUT)
  const refreshed = await A.evaluate(() => window.__tergo.session.selfId)
  assert.notEqual(refreshed, firstHost)
  await wait(B, 'refresh keeps both names, attribution, votes and commitment owner', (id, oldId, bob, aliceCard, bobCard) => {
    const st = window.__tergo.session.state
    return st.hostId === id && Object.keys(st.peers).length === 2 && !st.peers[oldId] && !st.departed[oldId] &&
      st.peers[id]?.name === 'Alice' && st.peers[bob]?.name === 'Bob' && st.weather[id]?.emoji === '☀️' &&
      st.cards.find(c => c.id === aliceCard)?.authorId === id && st.votes[id]?.[bobCard] === 2 && st.actionItems[0]?.ownerId === id
  }, [refreshed, firstHost, bob, aliceCard, bobCard], LINK_TIMEOUT)

  await load(B, 'about:blank')
  await wait(A, 'Bob leaves People but his records remain', (id, card) => {
    const st = window.__tergo.session.state
    return !st.peers[id] && st.departed[id]?.name === 'Bob' && st.weather[id]?.emoji === '🌧️' &&
      st.votes[id]?.[card] === 1 && st.actionItems[0]?.authorId === id && st.notes[0]?.authorId === id
  }, [bob, aliceCard], LINK_TIMEOUT)
  await load(B, invite)
  await wait(B, 'invite auto-joins with saved display name and no preview', () => {
    const { session, ui } = window.__tergo
    return !ui.preview && session?.status === 'peer' && session.state?.peers[session.selfId]?.name === 'Bob'
  }, [], LINK_TIMEOUT)
  await stage('done')
  const summary = await A.$eval('.summary .actionitems', el => el.innerText)
  assert(summary.includes('smoke test'), 'summary shows the commitment')
  assert.match(summary, /Owner:\s*Alice\s*·\s*Recorded by Bob/)
  const markdown = await A.evaluate(() => window.__tergo.exportMd())
  assert(markdown.includes('smoke test') && markdown.includes('🌧️') && markdown.includes('Bob'), 'export preserves the record')
  console.log('E2E: all good')
} finally {
  await browser?.close()
  server.kill()
}
