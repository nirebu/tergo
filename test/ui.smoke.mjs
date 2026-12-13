// UI smoke test: drives the real DOM in headless Chromium in a solo room.
// Verifies the stage flow, shared activity controls and focus across re-renders.
// Run: npm run test:ui
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const PORT = 8131
const BASE = `http://127.0.0.1:${PORT}` + (process.argv.includes('--dist') ? '/dist' : '')
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium'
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
async function waitFor(page, fn, timeout = 10000, label = '', ...args) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try { if (await page.evaluate(fn, ...args)) return true } catch {}
    await sleep(200)
  }
  console.error('  ✗ timeout:', label)
  return false
}
const sub = (page, action) => page.evaluate(a => window.__tergo.session.submit(a), action)
const readyButton = '.activity-bar [data-act="setReady"]'
const readyCount = (page, count) => page.$eval('.activity-bar .ready-count', (el, expected) => {
  const text = el.textContent.trim()
  return expected === 1 ? /^(?:everyone|all 1|1 of 1) ready$/i.test(text) : /^0 of 1 ready$/i.test(text)
}, count)
const timerSeconds = (page) => page.$eval('#timerText', el => {
  const time = el.textContent.match(/\b(\d+):(\d{2})\b/)
  return time ? 60 * Number(time[1]) + Number(time[2]) : NaN
})

async function newPage(tag) {
  const p = await browser.newPage()
  p.on('pageerror', e => { failures++; console.error(`  [${tag} pageerror]`, e.message.slice(0, 200)) })
  await p.setViewport({ width: 1280, height: 900 })
  return p
}

try {
  // An unknown code never creates a room. Only the explicit create flow hosts.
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

  await page.click('form[data-form="createRoom"] button')
  assert(await page.evaluate(() => document.activeElement.id === 'nameInput' && !window.__tergo.ui.room), 'missing name focuses the shared field instead of creating a room')
  await page.type('#nameInput', 'Bob')
  await page.type('#joinCodeInput', 'abc')
  await page.click('form[data-form="joinCode"] button')
  assert(await page.$eval('#joinCodeInput', input => !input.validity.valid), 'a short code cannot start a lookup')
  await page.type('#joinCodeInput', 'defgh')
  await page.click('form[data-form="joinCode"] button')
  assert(await waitFor(page, () => !!document.querySelector('.preview-card'), 5000, 'preview'), 'code opens room preview')
  assert((await page.$eval('.bigcode', el => el.textContent)).trim() === 'ABCDEFGH', 'preview shows the full code')
  assert(await page.$eval('[data-act="confirmJoin"]', b => b.disabled), 'cannot join before discovery')
  await page.screenshot({ path: `${SHOTS}/1b-mezzanine.png` })
  await page.evaluate(() => window.__tergo.session.onMessage({
    k: 'preview', version: { protocol: 999 }, state: { room: 'ABCDEFGH', hostId: 'other' },
  }, 'other'))
  assert(await page.$eval('.preview-card [role="alert"]', el => el.innerText.includes('invite link')), 'version mismatch suggests using the host invite')
  assert(await page.$eval('[data-act="confirmJoin"]', b => b.disabled), 'incompatible preview cannot join')
  await page.click('[data-act="cancelPreview"]')
  assert(await page.$eval('#nameInput', el => el.value === 'Bob'), 'back from lookup retains display name')
  await page.click('form[data-form="createRoom"] button')
  assert(await waitFor(page, () => window.__tergo.session?.status === 'host', 5000, 'host'), 'create registers the host')
  assert(await page.$eval('#roomCode', el => /^[A-HJKMNP-Z2-9]{8}$/.test(el.textContent)), 'room code has eight unambiguous characters')
  assert(await page.$eval('.people .pname', el => el.textContent === 'Bob'), 'creator name is the live host name')
  assert(await page.$('.stepper') !== null && (await page.$$('.stepper .step')).length === 7, 'room view stepper renders')
  assert(await page.$('.sidebar') !== null, 'right sidebar renders')
  assert((await page.$eval('.sidebar', el => getComputedStyle(el).borderRadius)) === '0px', 'people sidebar is sharp-cornered (straight top rule)')
  assert((await page.$eval('.stepper .step', el => getComputedStyle(el).borderRadius)) === '0px', 'stepper pills are square')
  assert((await page.$eval('button', el => getComputedStyle(el).borderRadius)) === '0px', 'buttons are square')
  assert((await page.$$('.sidebar .people li')).length >= 1, 'sidebar lists connected people')
  assert(await page.$('.topbar .peers') === null, 'top bar no longer holds the people chips')
  assert(await page.$('.topbar .themeswitch') !== null && (await page.$$('.topbar .themeswitch button')).length === 3, 'theme switch renders in the room top bar')
  const lobbyText = (await page.$eval('#view', el => el.innerText)).toLowerCase()
  assert(lobbyText.includes('your display name') && lobbyText.includes('copy invite link'), 'lobby offers name editing and an invitation')
  assert(await page.$eval('[data-stage="assess"]', el => el.disabled), 'stepper cannot skip weather reveal')
  const phone = async stage => {
    await page.setViewport({ width: 390, height: 844 })
    await page.click('.themeswitch [data-theme="dark"]')
    assert(await page.evaluate(() => {
      const current = document.querySelector('.step.cur').getBoundingClientRect()
      return current.left >= 0 && current.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
    }), `${stage} fits a phone with its active step visible`)
    await page.screenshot({ path: `${SHOTS}/${stage}-phone.png` })
    await page.click('.themeswitch [data-theme="system"]')
  }
  const desktop = () => page.setViewport({ width: 1280, height: 900 })
  assert(await page.$eval('.about', el => /Version .+ · Build [0-9a-f]{12} · Protocol \d+/.test(el.innerText)), 'About shows the release, fingerprint and protocol without interaction')
  await phone('lobby')
  await desktop()
  await page.screenshot({ path: `${SHOTS}/2-lobby.png` })
  const timerSettings = { weatherMinutes: 1, assessMinutes: 5, groupMinutes: 2, voteMinutes: 2, timerMinutes: 5 }
  assert(await page.evaluate(settings => Object.entries(settings).every(([key, minutes]) =>
    document.querySelector(`[data-setting="${key}"]`)?.valueAsNumber === minutes
  ), timerSettings), 'lobby offers the five activity durations in minutes')
  assert(!await page.$('.activity-bar'), 'lobby has no active timer')
  await page.focus('[data-setting="weatherMinutes"]')
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await page.keyboard.type('2')

  // Shift only the browser's wall clock; timer ticks and user clicks still run normally.
  await page.evaluate(() => {
    const now = Date.now
    let shift = 0
    Date.now = () => now() + shift
    window.advanceTestClock = ms => { shift += ms }
  })
  await page.click('[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'weather', 5000, 'weather'), 'stage=weather')
  const weatherSeconds = await timerSeconds(page)
  assert(weatherSeconds >= 115 && weatherSeconds <= 120, 'weather starts with the duration changed in the lobby')
  assert(await readyCount(page, 0) && !await page.$(`${readyButton}:enabled`), 'weather cannot be marked ready before submitting')
  await page.click('.activity-bar [data-act="pauseTimer"]')
  const pausedSeconds = await timerSeconds(page)
  await page.evaluate(() => window.advanceTestClock(15_000))
  await sleep(1100) // Allow a real timer tick while the mocked wall clock is ahead.
  assert(await timerSeconds(page) === pausedSeconds, 'pausing keeps the countdown unchanged')
  await page.click('.activity-bar [data-act="resumeTimer"]')
  assert(await waitFor(page, paused => {
    const [, minutes, seconds] = document.querySelector('#timerText').textContent.match(/\b(\d+):(\d{2})\b/) || []
    const remaining = 60 * Number(minutes) + Number(seconds)
    return remaining < paused && remaining > paused - 10
  }, 5000, 'countdown resumes', pausedSeconds), 'resume continues the countdown without charging the paused time')
  await page.evaluate(() => window.advanceTestClock(125_000))
  assert(await waitFor(page, () => document.querySelector('#timerText')?.textContent.trim() === '00:00', 5000, 'timer expires'), 'weather clock reaches zero')
  assert(await page.$('[data-act="revealWeather"]') && !await page.$('.weatherlist .w'), 'expiry neither advances nor reveals weather')
  await page.click('.activity-bar [data-act="extendTimer"]')
  const extendedSeconds = await timerSeconds(page)
  assert(extendedSeconds >= 55 && extendedSeconds <= 60, 'extending an expired timer gives the activity another minute')
  // picking an emoji saves immediately — no check-in click
  await page.click('.wbtn[data-emoji="☀️"]')
  assert(await waitFor(page, () => window.__tergo.session.state.weather[window.__tergo.session.selfId]?.emoji === '☀️', 5000, 'pick saved'), 'picking an emoji saves the weather right away')
  // ...but the report stays hidden until the host reveals it
  assert(await readyCount(page, 1) && await page.$eval(readyButton, el => /undo ready/i.test(el.textContent)), 'submitting weather automatically marks the participant ready')
  await page.click(readyButton)
  assert(await readyCount(page, 0), 'Undo ready clears automatic weather readiness')
  assert(await page.$('.weatherlist .w') === null, 'weather list hidden before reveal')
  await phone('weather')
  assert(await page.$$eval('.wbtn', buttons => new Set(buttons.map(b => b.offsetTop)).size === 1), 'five weather options share the same scale')
  await page.click('[data-act="back"]')
  assert(await page.$eval('.people', el => !el.innerText.includes('☀')), 'back to lobby never exposes a private pick')
  await page.click('[data-act="next"]')
  await desktop()
  assert(await page.$('button[data-act="revealWeather"]') !== null, 'host gets a reveal button before settling')
  await page.click('button[data-act="revealWeather"]')
  assert(await waitFor(page, () => window.__tergo.session.state.weatherRevealed === true, 5000, 'revealed'), 'host reveals the weather')
  assert(await waitFor(page, () => document.querySelector('.weatherlist .w')?.textContent.includes('☀️'), 5000, 'weather shows'), 'weather renders in list after reveal')
  assert((await page.$eval('.wbtn[data-emoji="☀️"]', el => el.disabled)), 'picks locked after reveal')
  assert(!await page.$('.activity-bar'), 'revealing weather closes the timer and readiness controls')
  // once settled, the host button only advances to the next stage
  const nextLabel = (await page.$eval('button[data-act="next"]', el => el.textContent)).trim()
  assert(nextLabel.includes('Start assessing'), `after reveal the button only goes next (got "${nextLabel}")`)
  await page.click('button[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'assess', 5000, 'next'), 'next advances to assess')

  assert(await page.$('.activity-bar #timerText') && await readyCount(page, 0), 'assessment starts with a timer and no one ready')
  await page.click(readyButton)
  assert(await readyCount(page, 1) && await page.$('.addcard'), 'manual readiness counts without locking or revealing the assessment')
  // focus preservation: type into assess textarea, force re-render, focus must survive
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
  await page.click('[data-act="editCard"]')
  await page.keyboard.press('End')
  await page.keyboard.type(' afternoon')
  await sub(page, { type: 'setName', name: 'Bob' })
  assert(await page.$eval('.editing textarea', el => el.value === 'friday deploy broke afternoon'), 'remote renders keep an in-progress card edit')
  await page.click('[data-act="cancelEdit"]')
  await page.click('[data-act="editCard"]')
  assert(await page.$eval('.editing textarea', el => el.value === 'friday deploy broke'), 'cancel discards unsaved edits')
  await page.click('[data-act="cancelEdit"]')
  await sub(page, { type: 'addCard', column: 'notwell', text: 'friday deploy broke again' })
  await sub(page, { type: 'addCard', column: 'try', text: 'deploys need a smoke test' })
  await sub(page, { type: 'addCard', column: 'continue', text: 'pair on tricky migrations' })
  await waitFor(page, () => document.querySelectorAll('.col .card').length === 4, 5000, '4 cards')
  await page.screenshot({ path: `${SHOTS}/3-assess.png` })
  await phone('assess')
  await desktop()

  assert(await page.$$eval('.col', cols => cols[0].offsetTop === cols[1].offsetTop && cols[2].offsetTop === cols[3].offsetTop && cols[0].offsetTop !== cols[2].offsetTop), 'four prompts use a balanced desktop grid')
  await page.click('[data-act="revealCards"]')
  assert(await page.$('.board') && !await page.$('.addcard, [data-act="editCard"], .activity-bar'), 'card reveal locks writing and closes the timer before advancing')
  await page.click('[data-act="next"]')
  await waitFor(page, () => window.__tergo.session.state.stage === 'group', 5000, 'group')
  assert(await page.$('.activity-bar #timerText') && await readyCount(page, 0), 'grouping starts with its own timer and readiness')
  await page.click('button[data-act="autoGroup"]')
  assert(await waitFor(page, () => document.querySelectorAll('.groupbox').length >= 1, 5000, 'groups render'), 'auto-group renders group boxes')
  const groupId = await page.$eval('.groupbox', el => el.dataset.group)
  await page.select('#ungrouped select[data-move]', groupId)
  assert((await page.$$('.groupbox .card')).length === 3, 'a card can move without dragging')
  await page.focus('[data-act="editGroup"]')
  await page.keyboard.press('Enter')
  assert(await page.evaluate(() => document.activeElement.matches('[data-form="renameGroup"] input')), 'keyboard rename focuses the group title')
  await page.click('[data-act="cancelEdit"]')
  await phone('group')
  await desktop()
  await page.screenshot({ path: `${SHOTS}/4-group.png` })

  // vote: pips + −/+/count stepper (self-vote allowed so a solo host can vote)
  await page.click('[data-act="next"]')
  assert(!await page.$('[data-act="vote"]:enabled'), 'no usable plus on your own cards when self-voting is off')
  await sub(page, { type: 'updateSettings', allowSelfVote: true })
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
  assert(await readyCount(page, 0), 'an unfinished ballot does not automatically mark its voter ready')
  for (let i = 0; i < 4; i++) await page.click(plusSel)
  assert(await page.$eval('#votesLeft', el => el.textContent.trim() === '0') && await readyCount(page, 1), 'spending the full vote budget automatically marks its voter ready')
  assert(!await page.$('.card .votes') && await page.$('[data-act="endVote"]'), 'everyone ready does not reveal the votes')
  await page.click(minusSel)
  assert(await readyCount(page, 0), 'withdrawing a vote clears automatic ballot readiness')
  for (let i = 0; i < 3; i++) await page.click(minusSel)
  await page.click('.cards .card:nth-child(2) [data-act="vote"]')
  const contrast = () => page.$$eval('.card .coltag', tags => {
    const luminance = color => {
      // Chromium serializes color-mix as color(srgb ...) and solid colors as rgb(...).
      const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number)
      return rgb.map(n => color.startsWith('rgb') ? n / 255 : n)
        .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
        .reduce((l, n, i) => l + n * [0.2126, 0.7152, 0.0722][i], 0)
    }
    return tags.map(tag => {
      const fg = luminance(getComputedStyle(tag).color)
      const bg = luminance(getComputedStyle(tag.closest('.card')).backgroundColor)
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
    })
  })
  const ratios = await contrast()
  assert(ratios.length === 4 && Math.min(...ratios) >= 4.5, `light card categories meet AA (minimum ${Math.min(...ratios).toFixed(2)}:1)`)
  await page.click('.themeswitch [data-theme="dark"]')
  const nightRatios = await contrast()
  assert(nightRatios.length === 4 && Math.min(...nightRatios) >= 4.5, `dark card categories meet AA (minimum ${Math.min(...nightRatios).toFixed(2)}:1)`)
  await page.click('.themeswitch [data-theme="system"]')
  await page.screenshot({ path: `${SHOTS}/5-vote.png` })
  await phone('vote')
  await page.setViewport({ width: 320, height: 700 })
  await page.click(readyButton)
  await page.click('.activity-bar [data-act="pauseTimer"]')
  assert(await page.evaluate(() => {
    const layout = document.querySelector('.layout')
    layout.scrollTo({ top: layout.scrollHeight, behavior: 'instant' })
    const content = layout.getBoundingClientRect()
    const footer = document.querySelector('.hostbar').getBoundingClientRect()
    const visible = selector => {
      const el = document.querySelector(selector)
      if (!el) return false
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return left >= 0 && right <= innerWidth && top >= 0 && bottom <= content.top &&
        el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
    }
    return layout.scrollTop > 0 && document.documentElement.scrollWidth <= innerWidth &&
      ['.step.cur', '#votesLeft', '#timerText', '.ready-count', '[data-act="setReady"]',
        '[data-act="resumeTimer"]', '[data-act="extendTimer"]'].every(visible) &&
      content.bottom <= footer.top && footer.bottom <= innerHeight
  }), 'on a narrow phone the timer, readiness, budget and host controls stay visible while the ballot scrolls')
  await page.click('.activity-bar [data-act="resumeTimer"]')
  await page.click(readyButton)
  await desktop()

  // votes stay private until the host reveals them; the reveal locks voting
  assert(await page.$('.card .votes') === null, 'vote counts hidden before reveal (even with everyone voted)')
  assert(await page.$('button[data-act="endVote"]') !== null, 'host gets a reveal button before settling')
  await page.click('button[data-act="endVote"]')
  assert(await waitFor(page, () => window.__tergo.session.state.votesOpen === true, 5000, 'votesOpen'), 'host reveals the votes')
  assert(await waitFor(page, () => document.querySelector('.card .votes') !== null, 5000, 'counts visible'), 'vote counts render after reveal')
  assert(!await page.$('.votestep, .votebar, .activity-bar, [data-setting]'), 'results replace voting controls, budget and timer')
  assert(await page.$eval('.vote-overall', el => el.innerText.includes('tied')), 'a split result names the tie')
  assert(await page.$$eval('.rank', ranks => ranks[0].innerText === ranks[1].innerText && ranks[1].innerText !== ranks[2].innerText), 'equal totals share a rank')
  await page.screenshot({ path: `${SHOTS}/5b-results.png` })
  await page.click('button[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'discuss', 5000, 'next'), 'next advances to discuss')
  assert(!await page.$('.activity-bar'), 'discussion has no timer until a topic is selected')
  await page.click('.cards .card[data-act="discuss"]')
  assert(await waitFor(page, () => !!document.querySelector('#highlight') && !!document.querySelector('.activity-bar #timerText'), 5000, 'highlight'), 'selecting a topic starts the discussion timer')
  await page.screenshot({ path: `${SHOTS}/6-discuss.png` })
  await phone('discuss')
  await desktop()
  const topic = await page.$eval('.hl-text', el => el.textContent)
  await page.type('form[data-form="note"] [data-draft]', 'Keep the checklist')
  await page.click('.activity-bar [data-act="pauseTimer"]')
  await page.click(readyButton)
  await page.click('.cards > li:nth-child(2) > [data-act="discuss"]')
  assert(await page.$eval('form[data-form="note"] [data-draft]', el => el.value === ''), 'another topic never inherits the note draft')
  assert(await page.$('.activity-bar [data-act="pauseTimer"]:enabled') && await readyCount(page, 0), 'a new discussion topic starts running with fresh readiness')
  await page.click('.cards > li:first-child > [data-act="discuss"]')
  assert(await page.$eval('form[data-form="note"] [data-draft]', el => el.value === 'Keep the checklist'), 'returning restores the original topic draft')
  await page.click('form[data-form="note"] button')
  assert(await page.evaluate(text => {
    const st = window.__tergo.session.state
    return st.cards.find(c => c.id === st.notes[0]?.cardId)?.text === text
  }, topic), 'saved note belongs to its original topic')

  // done / summary (e2e relies on .summary innerText)
  const ownerId = await page.evaluate(() => window.__tergo.session.selfId)
  await page.type('[data-form="actionItem"] textarea', 'add smoke test after deploys')
  await page.select('[data-form="actionItem"] select', ownerId)
  await sub(page, { type: 'setName', name: 'Bob' })
  await page.click('[data-form="actionItem"] button')
  assert(await page.evaluate(() => {
    const st = window.__tergo.session.state
    return st.actionItems[0]?.ownerId === st.hostId && st.actionItems[0].cardId === st.discussing
  }), 'action keeps its selected owner and topic after a re-render')
  await page.click('[data-act="next"]')
  assert(await waitFor(page, () => window.__tergo.session.state.stage === 'done', 5000, 'done'), 'stage=done')
  const summary = await page.$eval('.summary', el => el.innerText)
  assert(!await page.$('.activity-bar'), 'summary has no active timer')
  assert(summary.includes('smoke test') && summary.includes('Owner: Bob'), 'summary shows action item and owner')
  assert(summary.includes('friday deploy'), 'summary shows cards')
  assert(summary.includes('Keep the checklist'), 'discussion notes survive into the summary')
  await phone('summary')
  await desktop()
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
