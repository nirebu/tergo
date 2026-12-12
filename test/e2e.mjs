// E2E: two headless Chromium pages join the same room over real WebRTC
// (trystero/torrent signaling via public trackers) and run a full retro.
// Run: npm run e2e   (needs network for tracker signaling)
import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const PORT = 8129
const BASE = `http://127.0.0.1:${PORT}`
const CHROME = '/usr/bin/chromium'

const log = (...a) => { console.log(new Date().toISOString().slice(11, 19), ...a); process.stdout.write('') }
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' })
await new Promise(r => setTimeout(r, 800))
log('server up')

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--js-flags=--max-old-space-size=1024'],
})
log('browser launched')

const fail = msg => { console.error('E2E FAIL:', msg); process.exitCode = 1 }
const ok = msg => console.log('  ✓', msg)
const assert = (cond, msg) => { if (cond) ok(msg); else fail(msg) }

async function newPage(tag) {
  const p = await browser.newPage()
  p.on('pageerror', e => console.error(`  [${tag} pageerror]`, e.message.slice(0, 200)))
  p.on('console', m => { const t = m.text(); if (m.type() === 'error' || t.includes('WebSocket')) console.error(`  [${tag} console]`, t.slice(0, 160)) })
  return p
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function waitFor(page, fn, timeout = 30000, label = '', ...args) {
  const t0 = Date.now()
  let n = 0
  while (Date.now() - t0 < timeout) {
    try {
      const v = await page.evaluate(fn, ...args)
      if (v) return true
      if (++n % 10 === 0) log(`  … waiting ${label} (${Math.round((Date.now()-t0)/1000)}s)`)
    } catch (e) { log('  evaluate error:', e.message.slice(0, 120)) }
    await sleep(300)
  }
  fail(`timeout waiting: ${label}`)
  return false
}

try {
  log("newPage A"); const A = await newPage('A')
  log('newPage B'); const B = await newPage('B'); log('B page made')
  console.log("goto A"); await A.goto(BASE + '/index.html', { waitUntil: 'load' })
  log('goto B'); await B.goto(BASE + '/index.html', { waitUntil: 'load' }); log('B loaded')

  // A creates a room
  log('A dom:', await A.evaluate(() => document.body.innerHTML.slice(0, 120)));
  await A.bringToFront(); await A.type('form[data-form="createRoom"] input', 'Alice'); log('typed name')
  await A.click('form[data-form="createRoom"] button')
  const created = await waitFor(A, () => window.__tergo?.ui?.room?.length === 8, 10000, 'room created')
  const room = await A.evaluate(() => window.__tergo.ui.room)
  assert(created && !!room, `A created room ${room}`)

  // B joins with the code (drive via the app handle to avoid background-tab click hangs)
  log('B joining room', room)
  await B.evaluate(r => { window.__tergo.start(r); window.__tergo.session.submit({ type: 'setName', name: 'Bob' }) }, room)
  log('B join submitted')

  // both should see 2 participants (WebRTC connect via trackers can take a few seconds)
  const peers2 = await waitFor(A, () => Object.keys(window.__tergo.session.state?.peers || {}).length === 2, 120000, 'A sees 2 peers')
  await waitFor(B, () => Object.keys(window.__tergo.session.state?.peers || {}).length === 2, 120000, 'B sees 2 peers')
  assert(peers2, 'both peers see each other (P2P connected)')
  const bIsPeer = await B.evaluate(() => window.__tergo.session.status)
  assert(bIsPeer === 'peer', `B is a peer (status=${bIsPeer})`)

  // set names
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setName', name: 'Alice' }))
  await B.evaluate(() => window.__tergo.session.submit({ type: 'setName', name: 'Bob' }))
  await waitFor(A, () => Object.values(window.__tergo.session.state.peers).some(p => p.name === 'Bob'), 10000, 'names synced')

  // host refreshes the page — the host key in the URL must re-identify A as host
  const hostKeyBefore = await A.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('host'))
  assert(!!hostKeyBefore, 'host URL carries a host key')
  const invite = await A.evaluate(() => location.origin + location.pathname + '#room=' + window.__tergo.ui.room)
  assert(!invite.includes('host='), 'invite-style URL has no host key')
  await A.reload({ waitUntil: 'load' })
  const rehosted = await waitFor(A, () => window.__tergo.session?.status === 'host', 25000, 'A host again after reload')
  assert(rehosted, 'host re-identified via URL host key after refresh')
  const aSelf = await A.evaluate(() => window.__tergo.session.selfId)
  await waitFor(B, id => window.__tergo.session.state.hostId === id, 25000, 'B sees A as host again', aSelf)
  await waitFor(B, () => Object.keys(window.__tergo.session.state.peers).length === 2, 25000, 'ghost peer cleaned up')

  // A (host) advances: lobby -> weather
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'weather' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'weather', 10000, 'stage=weather on B')

  // weather check-in from both
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setWeather', emoji: '☀️', word: 'smooth' }))
  await B.evaluate(() => window.__tergo.session.submit({ type: 'setWeather', emoji: '🌧️', word: 'rainy' }))
  await waitFor(A, () => Object.keys(window.__tergo.session.state.weather).length === 2, 10000, 'weather synced')

  // host reveals the weather: syncs to B and locks everyone's picks
  await A.evaluate(() => window.__tergo.session.submit({ type: 'revealWeather' }))
  await waitFor(B, () => window.__tergo.session.state.weatherRevealed === true, 10000, 'reveal synced to B')
  await B.evaluate(() => window.__tergo.session.submit({ type: 'setWeather', emoji: '☀️' }))
  await sleep(500)
  const bWeather = await B.evaluate(() => window.__tergo.session.state.weather[window.__tergo.session.selfId]?.emoji)
  assert(bWeather === '🌧️', `picks locked after reveal (B's weather is ${bWeather})`)

  // -> assess
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'assess' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'assess', 10000, 'stage=assess')
  await A.evaluate(() => window.__tergo.session.submit({ type: 'addCard', column: 'well', text: 'deploy broke on friday' }))
  await B.evaluate(() => window.__tergo.session.submit({ type: 'addCard', column: 'notwell', text: 'friday deploy broke again' }))
  await sleep(500)
  // privacy: A sees only own card in assess
  const aSees = await A.evaluate(() => window.__tergo.session.state.cards.filter(c => !c.hidden || c.authorId === window.__tergo.session.selfId).length)
  assert(aSees === 1, `A sees only own hidden card during assess (sees ${aSees})`)

  // -> group: reveal
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'group' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'group' && window.__tergo.session.state.cards.every(c => !c.hidden), 10000, 'revealed on B')
  const bSees = await B.evaluate(() => window.__tergo.session.state.cards.length)
  assert(bSees === 2, `B sees both cards after reveal (sees ${bSees})`)

  // auto-group (host): the two cards share tokens -> should cluster
  await A.evaluate(() => window.__tergo.session.submit({ type: 'autoGroup' }))
  const grpOk = await waitFor(B, () => window.__tergo.session.state.groups.length === 1, 30000, 'auto-group on B')
  assert(grpOk, 'auto-group clustered the two similar cards')

  // -> vote
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'vote' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'vote', 10000, 'stage=vote')
  const bobCard = await B.evaluate(() => window.__tergo.session.state.cards.find(c => c.text.includes('broke again')).id)
  const aliceCard = await A.evaluate(() => window.__tergo.session.state.cards.find(c => c.text.includes('broke on friday')).id)
  await A.evaluate(id => window.__tergo.session.submit({ type: 'castVote', cardId: id, delta: 1 }), bobCard)
  // stack a second vote on the same card — allowed
  await A.evaluate(id => window.__tergo.session.submit({ type: 'castVote', cardId: id, delta: 1 }), bobCard)
  await B.evaluate(id => window.__tergo.session.submit({ type: 'castVote', cardId: id, delta: 1 }), aliceCard)
  const votesOk = await waitFor(A, () => {
    const st = window.__tergo.session.state
    return Object.values(st.votes).reduce((n, v) => n + Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 1), 0), 0) === 3
  }, 20000, 'all three votes counted')
  assert(votesOk, 'votes synced across peers (3 total incl. stacked vote, no duplicates)')
  // votes stay private until the host reveals them — even though both voted
  const vis = await B.evaluate(() => {
    const st = window.__tergo.session.state
    const peers = Object.keys(st.peers)
    const all = peers.every(pid => Object.values(st.votes[pid] || {}).reduce((a, b) => a + (typeof b === 'number' ? b : 1), 0) > 0)
    return { all, open: st.votesOpen, stage: st.stage }
  })
  assert(vis.all, 'both participants have voted (allVoted)')
  assert(vis.open === false, 'votes stay private until the host reveals (votesOpen still false)')

  // host reveals the votes: syncs to B and locks everyone's votes
  await A.evaluate(() => window.__tergo.session.submit({ type: 'endVote' }))
  await waitFor(B, () => window.__tergo.session.state.votesOpen === true, 10000, 'vote reveal synced to B')
  await B.evaluate(id => window.__tergo.session.submit({ type: 'castVote', cardId: id, delta: 1 }), bobCard)
  await sleep(500)
  const totalAfterLock = await B.evaluate(() => Object.values(window.__tergo.session.state.votes).reduce((n, v) => n + Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 1), 0), 0))
  assert(totalAfterLock === 3, `votes locked after reveal (still ${totalAfterLock} total)`)

  // -> discuss: top card highlighted
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'discuss' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'discuss', 10000, 'stage=discuss')
  await A.evaluate(id => window.__tergo.session.submit({ type: 'setDiscussing', cardId: id }), bobCard)
  const discOk = await waitFor(B, id => window.__tergo.session.state.discussing === id, 30000, 'discussing highlighted on B', bobCard)
  assert(discOk, 'discussion highlight synced')
  const top = await A.evaluate(() => {
    const st = window.__tergo.session.state
    const cnt = id => Object.values(st.votes).reduce((n, v) => n + (typeof v[id] === 'number' ? v[id] : (v[id] ? 1 : 0)), 0)
    const sorted = [...st.cards].sort((a, b) => cnt(b.id) - cnt(a.id))
    return sorted[0].text
  })
  assert(top.includes('broke'), `top card by votes = "${top}"`)

  // host jumps back to the vote stage for consultation, then forward again
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'vote' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'vote', 10000, 'back to vote on B')
  assert(await B.evaluate(() => window.__tergo.session.state.stage === 'vote'), 'host moved retro back to vote stage')
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'discuss' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'discuss', 10000, 'forward to discuss again')

  // action item + note
  await B.evaluate(() => window.__tergo.session.submit({ type: 'addActionItem', text: 'add smoke test after deploys' }))
  assert(await waitFor(A, () => window.__tergo.session.state.actionItems.length === 1, 20000, 'action item on A'), 'action item synced to A exactly once')

  // -> done + summary export
  await A.evaluate(() => window.__tergo.session.submit({ type: 'setStage', stage: 'done' }))
  await waitFor(B, () => window.__tergo.session.state.stage === 'done', 10000, 'stage=done')
  const summaryText = await A.evaluate(() => document.querySelector('.summary')?.innerText || '')
  const md = await A.evaluate(() => window.__tergo.exportMd())
  assert(summaryText.includes('smoke test'), 'summary shows action item')
  assert(summaryText.includes('friday') || summaryText.includes('broke'), 'summary shows cards')
  assert(md.includes('# Team retro') && md.includes('smoke test') && md.includes('🌧️'), 'markdown export complete')
  ok('summary stage renders with action items')

  await A.close(); await B.close()
} finally {
  await browser.close()
  server.kill()
}
console.log(process.exitCode ? 'E2E: FAILURES' : 'E2E: all good')
