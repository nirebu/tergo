import { STAGES, STAGE_LABELS } from './state.js'

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const isHost = session => session.state?.hostId === session.selfId

const nextLabels = {
  lobby: 'Start retro', weather: 'Start assessing', assess: 'Group cards',
  group: 'Start voting', vote: 'Discuss results', discuss: 'Finish & summarize',
}

export function hostBar(st, session) {
  const prev = STAGES[STAGES.indexOf(st.stage) - 1]
  let label = st.stage === 'lobby' && st.weatherRevealed ? 'View weather' : nextLabels[st.stage]
  if (!label) return ''
  let action = 'next'
  if (st.stage === 'weather' && !st.weatherRevealed) {
    action = 'revealWeather'; label = 'Reveal weather'
  } else if (st.stage === 'assess' && !st.cardsRevealed) {
    action = 'revealCards'; label = 'Reveal all cards'
  } else if (st.stage === 'vote' && !st.votesOpen) {
    action = 'endVote'; label = 'Reveal votes'
  }
  if (!isHost(session)) {
    return `<p class="dim waiting">Waiting for the host to ${action === 'next' ? 'continue' : label.toLowerCase()}…</p>`
  }
  return `<div class="hostbar row">
    ${prev ? `<button data-act="back">← ${esc(STAGE_LABELS[prev])}</button>` : ''}
    <button class="primary" data-act="${action}">${esc(label)}${action === 'next' ? ' →' : ''}</button>
  </div>`
}
