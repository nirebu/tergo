// UI smoke test: drives the real DOM in headless Chromium (no WebRTC needed —
// a solo room works because the host applies its own actions). Verifies the
// redesigned UI renders every stage and that focus survives re-renders.
// Run: npm run test:ui
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const PORT = 8131
const BASE = `http://127.0.0.1:${PORT}`
const CHROME = '/usr/bin/chromium'
const SHOTS = process.env.SHOTS || '/tmp/tergo-shots'
mkdirSync(SHOTS, { recursive: true })

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' })
await new Promise(r => setTimeout(r, 800))

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})

let failures = 0
const ok = msg => console.log('  ✓', msg)
const assert = (cond, msg) => { if (cond) ok(msg); else { failures++; console.error('  ✗ FAIL:', msg) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function waitFor(page, fn, timeout = 10000, label = '') {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try { if (await page.evaluate(fn)) return true } catch {}
    await sleep(200)
  }
  console.error('  ✗ timeout:', label)
  return false
}
const sub = (page, action) => page.evaluate(a => window.__tergo.session.submit(a), action)

async function newPage(tag) {
  const p = await browser.newPage()
  p.on('pageerror', e => { failures++; console.error(`  [${tag} pageerror]`, e.message.slice(0, 200)) })
  await p.setViewport({ width: 1280, height: 900 })
  return p
}

try {
  // --- page 1: join-by-code mezzanine, then a full retro as the joining host ---
  const page = await newPage('main')
  await page.goto(BASE + '/index.html', { waitUntil: 'load' })

  // landing: one card — shared name band on top, then two halves
  assert(await page.$('form[data-form="createRoom"] button') !== null, 'landing shows create-room form')
  assert((await page.$eval('.landing h1', el => el.textContent)).trim() === 'tergo', 'landing wordmark renders')
  assert(await page.$('.joinpanel') !== null && (await page.$$('.joinpanel .half')).length === 2, 'landing is ONE card split in two halves')
  assert((await page.$$('.joinpanel input[data-draft="name"]')).length === 1, 'landing has exactly ONE name field (shared band above the halves)')
  assert(await page.$('.joinpanel .kicker') === null, 'no curved eyebrow kickers')
  assert((await page.$eval('.joinpanel', el => getComputedStyle(el).borderRadius)) === '0px', 'landing card is sharp-cornered (straight top rule)')
  assert((await page.$eval('.joinpanel .half button', el => getComputedStyle(el).borderRadius)) === '0px', 'landing CTAs are square')
  assert((await page.$$('.topbar .themeswitch button')).length === 3, 'theme switch shows 3 steps at the top of the landing')
  assert(await page.$eval('.themeswitch button[data-theme="system"]', el => el.classList.contains('on')), 'system is the default theme step')
  assert((await page.$eval('.themeswitch button[data-theme="dark"]', el => getComputedStyle(el).borderRadius)) === '0px', 'theme switch is square')
  assert(await page.$('.landing .sub') !== null, 'landing keeps its sub-pitch')
  assert((await page.$eval('label[for="nameInput"]', el => el.textContent)).trim() === 'Your display name', 'name field is labeled "Your display name"')
  assert((await page.$eval('label[for="joinCodeInput"]', el => el.textContent)).trim() === 'Room code', 'code input is labeled "Room code"')
  await page.screenshot({ path: `${SHOTS}/1-landing.png` })

  // join by code -> mezzanine preview
  await page.type('#nameInput', 'Bob')
  await page.type('form[data-form="joinCode"] input[data-draft="joinCode"]', 'SMOKE001')
  await page.click('form[data-form="joinCode"] button')
  assert(await waitFor(page, () => !!document.querySelector('.preview-card'), 8000, 'mezzanine renders'), 'code join shows mezzanine preview')
  assert((await page.$eval('.bigcode', el => el.textContent)).trim() === 'SMOKE001', 'mezzanine shows the 8-char room code')
  assert(await waitFor(page, () => document.querySelector('.preview-card') && !document.querySelector('.preview-card .peers'), 8000, 'empty room'), 'mezzanine empty room shows no peer chips')
  assert(await waitFor(page, () => document.querySelector('.preview-card')?.innerText.includes('Lobby'), 8000, 'stage shown'), 'mezzanine shows current stage')
  assert((await page.$$('.preview-card .stepper .step')).length === 7, 'mezzanine stepper shows all 7 stages')
  await page.screenshot({ path: `${SHOTS}/1b-mezzanine.png` })
  await page.click('button[data-act="confirmJoin"]')
  assert(await waitFor(page, () => window.__tergo.ui.room === 'SMOKE001' && window.__tergo.ui.preview === null && !!window.__tergo.session.state, 8000, 'joined'), 'confirm joins the room (8-char code, preview cleared)')
  assert(await waitFor(page, () => window.__tergo.session.state.peers[window.__tergo.session.selfId]?.name === 'Bob', 5000, 'name set'), 'joiner name applied on confirm')
  assert(await page.$('.stepper') !== null && (await page.$$('.stepper .step')).length === 7, 'room view stepper renders')
  assert(await page.$('.sidebar') !== null, 'right sidebar renders')
  assert((await page.$eval('.sidebar', el => getComputedStyle(el).borderRadius)) === '0px', 'people sidebar is sharp-cornered (straight top rule)')
  assert((await page.$eval('.stepper .step', el => getComputedStyle(el).borderRadius)) === '0px', 'stepper pills are square')
  assert((await page.$eval('button', el => getComputedStyle(el).borderRadius)) === '0px', 'buttons are square')
  assert((await page.$$('.sidebar .people li')).length >= 1, 'sidebar lists connected people')
  assert(await page.$('.topbar .peers') === null, 'top bar no longer holds the people chips')
  assert(await page.$('.topbar .themeswitch') !== null && (await page.$$('.topbar .themeswitch button')).length === 3, 'theme switch renders in the room top bar')
  const lobbyText = (await page.$eval('#view', el => el.innerText)).toLowerCase()
  assert(lobbyText.includes('your display name') && lobbyText.includes('smoke001'), 'lobby shows the display-name field and the room code')

  // --- page 2: Back from mezzanine, then create-room form yields an 8-char code ---
  const page2 = await newPage('second')
  await page2.goto(BASE + '/index.html', { waitUntil: 'load' })
  await page2.type('#nameInput', 'Eve')
  await page2.type('form[data-form="joinCode"] input[data-draft="joinCode"]', 'OTHER999')
  await page2.click('form[data-form="joinCode"] button')
  assert(await waitFor(page2, () => !!document.querySelector('.preview-card'), 8000, 'p2 mezzanine'), 'second page mezzanine renders')
  await page2.click('button[data-act="cancelPreview"]')
  assert(await waitFor(page2, () => !!document.querySelector('.joinpanel') && !window.__tergo.ui.room && !window.__tergo.ui.preview, 5000, 'p2 back'), 'Back from mezzanine returns to landing')
  await page2.evaluate(() => { const el = document.querySelector('#nameInput'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
  await page2.type('#nameInput', 'Alice')
  await page2.click('form[data-form="createRoom"] button')
  assert(await waitFor(page2, () => window.__tergo?.ui?.room?.length === 8, 8000, 'p2 room created'), 'create-room form creates an 8-character room')
  await page2.close()

  // --- full retro flow on page 1 ---
  await page.screenshot({ path: `${SHOTS}/2-lobby.png` })

  // lobby -> weather
  await sub(page, { type: 'setStage', stage: 'weather' })
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'weather', 5000, 'weather'), 'stage=weather')
  // picking an emoji saves immediately — no check-in click
  await page.click('.wbtn[data-emoji="☀️"]')
  assert(await waitFor(page, () => window.__tergo.session.state.weather[window.__tergo.session.selfId]?.emoji === '☀️', 5000, 'pick saved'), 'picking an emoji saves the weather right away')
  // ...but the report stays hidden until the host reveals it
  assert(await page.$('.weatherlist .w') === null, 'weather list hidden before reveal')
  assert(await page.$('button[data-act="revealWeather"]') !== null, 'host gets a reveal button before settling')
  await page.click('button[data-act="revealWeather"]')
  assert(await waitFor(page, () => window.__tergo.session.state.weatherRevealed === true, 5000, 'revealed'), 'host reveals the weather')
  assert(await waitFor(page, () => document.querySelector('.weatherlist .w')?.textContent.includes('☀️'), 5000, 'weather shows'), 'weather renders in list after reveal')
  assert((await page.$eval('.wbtn[data-emoji="☀️"]', el => el.disabled)), 'picks locked after reveal')
  // once settled, the host button only advances to the next stage
  const nextLabel = (await page.$eval('button[data-act="next"]', el => el.textContent)).trim()
  assert(nextLabel.includes('Start assessing'), `after reveal the button only goes next (got "${nextLabel}")`)
  await page.click('button[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'assess', 5000, 'next'), 'next advances to assess')

  // focus preservation: type into assess textarea, force re-render, focus must survive
  await sub(page, { type: 'setStage', stage: 'assess' })
  await waitFor(page, () => window.__tergo.session.state.stage === 'assess', 5000, 'assess')
  await page.type('textarea[data-draft="col:well"]', 'friday deploy broke')
  await sub(page, { type: 'setName', name: 'Bob' }) // triggers full re-render
  await sleep(300)
  const focusInfo = await page.evaluate(() => {
    const el = document.activeElement
    return { draft: el?.dataset?.draft || null, val: el?.value ?? null, caret: el?.selectionStart ?? null }
  })
  assert(focusInfo.draft === 'col:well' && focusInfo.val === 'friday deploy broke', `focus + draft survive re-render (got ${JSON.stringify(focusInfo)})`)

  // submit the card via the form button
  await page.click('form[data-form="addCard"][data-column="well"] button')
  assert(await waitFor(page, () => !!document.querySelector('.col .card'), 5000, 'card renders'), 'added card renders in column')
  await sub(page, { type: 'addCard', column: 'notwell', text: 'friday deploy broke again' })
  await sub(page, { type: 'addCard', column: 'try', text: 'deploys need a smoke test' })
  await waitFor(page, () => document.querySelectorAll('.col .card').length === 3, 5000, '3 cards')
  await page.screenshot({ path: `${SHOTS}/3-assess.png` })

  // group
  await sub(page, { type: 'setStage', stage: 'group' })
  await waitFor(page, () => window.__tergo.session.state.stage === 'group', 5000, 'group')
  await page.click('button[data-act="autoGroup"]')
  assert(await waitFor(page, () => document.querySelectorAll('.groupbox').length >= 1, 5000, 'groups render'), 'auto-group renders group boxes')
  await page.screenshot({ path: `${SHOTS}/4-group.png` })

  // vote: pips + −/+/count stepper (self-vote allowed so a solo host can vote)
  await sub(page, { type: 'updateSettings', allowSelfVote: true })
  await sub(page, { type: 'setStage', stage: 'vote' })
  await waitFor(page, () => window.__tergo.session.state.stage === 'vote', 5000, 'vote')
  assert(await page.$('.votebar') !== null, 'votebar renders')
  assert((await page.$eval('#votesLeft', el => el.textContent)).trim() === '5', 'vote budget starts at 5')
  assert((await page.$$('.votebar .pips i.on')).length === 5, '5 filled pips')
  const plusSel = '.card.votable .votestep [data-act="vote"]'
  const minusSel = '.card.votable .votestep [data-act="unvote"]'
  assert(await page.$eval(minusSel, b => b.disabled), 'minus disabled at 0 votes on the card')
  await page.click(plusSel)
  assert(await waitFor(page, () => document.querySelector('.card.myvote') !== null, 5000, 'myvote'), 'plus button marks my vote')
  assert((await page.$eval('#votesLeft', el => el.textContent)).trim() === '4', 'budget drops to 4 after voting')
  assert((await page.$eval('.card.votable .votestep b', el => el.textContent)).trim() === '1', 'stepper count shows 1')
  // keyboard: Enter on the focused plus button casts a vote
  await page.focus(plusSel)
  await page.keyboard.press('Enter')
  assert(await waitFor(page, () => window.__tergo.session.state && Object.values(window.__tergo.session.state.votes).reduce((n, v) => n + Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 1), 0), 0) === 2, 5000, '2 votes'), 'Enter key on plus button casts a vote')
  await page.click(minusSel)
  assert(await waitFor(page, () => window.__tergo.session.state && Object.values(window.__tergo.session.state.votes).reduce((n, v) => n + Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 1), 0), 0) === 1, 5000, '1 vote'), 'minus button withdraws a vote')
  assert((await page.$eval('#votesLeft', el => el.textContent)).trim() === '4', 'budget restored after withdraw')
  await page.screenshot({ path: `${SHOTS}/5-vote.png` })

  // votes stay private until the host reveals them; the reveal locks voting
  assert(await page.$('.card .votes') === null, 'vote counts hidden before reveal (even with everyone voted)')
  assert(await page.$('button[data-act="endVote"]') !== null, 'host gets a reveal button before settling')
  await page.click('button[data-act="endVote"]')
  assert(await waitFor(page, () => window.__tergo.session.state.votesOpen === true, 5000, 'votesOpen'), 'host reveals the votes')
  assert(await waitFor(page, () => document.querySelector('.card .votes') !== null, 5000, 'counts visible'), 'vote counts render after reveal')
  assert((await page.$eval(plusSel, b => b.disabled)), 'vote buttons locked after reveal')
  const voteNext = (await page.$eval('button[data-act="next"]', el => el.textContent)).trim()
  assert(voteNext.includes('See results'), `after reveal the button only goes next (got "${voteNext}")`)
  await page.click('button[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'discuss', 5000, 'next'), 'next advances to discuss')
  await page.click('.cards .card[data-act="discuss"]')
  assert(await waitFor(page, () => document.querySelector('#highlight') !== null && document.querySelector('#timerBar') !== null, 5000, 'highlight'), 'discuss highlight + timer bar render')
  await sleep(1200)
  const timer = await page.$eval('#timerText', el => el.textContent)
  assert(/^\d+:\d{2}$/.test(timer), `timer ticking (${timer})`)
  await page.screenshot({ path: `${SHOTS}/6-discuss.png` })

  // done / summary (e2e relies on .summary innerText)
  await sub(page, { type: 'addActionItem', text: 'add smoke test after deploys' })
  await sub(page, { type: 'setStage', stage: 'done' })
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'done', 5000, 'done'), 'stage=done')
  const summary = await page.$eval('.summary', el => el.innerText)
  assert(summary.includes('smoke test'), 'summary shows action item')
  assert(summary.includes('friday deploy'), 'summary shows cards')
  await page.screenshot({ path: `${SHOTS}/7-summary.png` })

  // theme switch: 3 steps, follows the OS on "system", forced steps beat the OS and persist
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  await page.goto(BASE + '/index.html', { waitUntil: 'load' })
  const sysDarkBg = await page.$eval('body', el => getComputedStyle(el).backgroundColor)
  assert(sysDarkBg === 'rgb(25, 23, 18)', `system step follows dark OS (bg ${sysDarkBg})`)
  await page.click('.themeswitch button[data-theme="light"]')
  assert(await page.$eval('html', el => el.dataset.theme) === 'light', 'light step sets data-theme=light')
  assert(await page.$eval('.themeswitch button[data-theme="light"]', el => el.classList.contains('on')), 'clicked step is marked active')
  const lightBg = await page.$eval('body', el => getComputedStyle(el).backgroundColor)
  assert(lightBg === 'rgb(243, 239, 230)', `forced light beats dark OS (bg ${lightBg})`)
  await page.click('.themeswitch button[data-theme="dark"]')
  assert(await page.$eval('html', el => el.dataset.theme) === 'dark', 'dark step sets data-theme=dark')
  await page.goto(BASE + '/index.html', { waitUntil: 'load' })
  assert(await page.$eval('html', el => el.dataset.theme) === 'dark' && (await page.evaluate(() => localStorage.getItem('tergo:theme'))) === 'dark', 'theme choice survives reload')
  assert((await page.$eval('body', el => getComputedStyle(el).backgroundColor)) === 'rgb(25, 23, 18)', 'forced dark palette renders after reload')
  await page.screenshot({ path: `${SHOTS}/8-landing-dark.png` })

  await page.close()
} finally {
  await browser.close()
  server.kill()
}
console.log(failures ? `UI SMOKE: ${failures} FAILURES` : 'UI SMOKE: all good')
process.exitCode = failures ? 1 : 0
