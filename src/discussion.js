import { MAX_NOTE, MAX_TEXT } from './state.js'
import { discussionRecord, summaryRecord, ownerName, participantName, voteLabel } from './export.js'
import { esc, hostBar } from './view.js'

const draftKey = (field, cardId) => `${field}:${cardId}`
const rankLabel = topic => `${topic.tied ? 'Tied at' : 'Rank'} ${topic.rank}`
const shortText = text => text.length > 58 ? `${text.slice(0, 57).trimEnd()}…` : text

function topicMeta(st, { card, column, group, votes }) {
  return `<div class="topic-meta">
    <span>${esc(participantName(st, card.authorId))}</span>
    ${column ? `<span>${esc(column)}</span>` : ''}
    ${group ? `<span>${esc(group)}</span>` : ''}
    ${votes != null ? `<span class="votes">${voteLabel(votes)}</span>` : ''}
  </div>`
}

function notesList(st, notes) {
  return `<ul class="notes">${notes.map(n => `<li><span class="decision-text">${esc(n.text)}</span> <span class="dim">— ${esc(participantName(st, n.authorId))}</span></li>`).join('')}</ul>`
}

function actionList(st, actions, topics) {
  // Without a topic lookup this is the current topic's editable list.
  return `<ul>${actions.map(a => {
    const topic = topics?.get(a.cardId)
    return `<li class="${a.done ? 'done' : ''}">
      ${topics
        ? `<span class="action-state">${a.done ? 'Done' : 'Open'}</span>`
        : `<button type="button" class="sm" data-act="toggleAction" data-id="${esc(a.id)}" aria-label="Mark action ${a.done ? 'open' : 'done'}: ${esc(a.text)}">${a.done ? '✓ Done' : 'Mark done'}</button>`}
      <div class="action-copy">
        <p class="decision-text">${esc(a.text)}</p>
        <small>Owner: <strong>${esc(ownerName(st, a.ownerId))}</strong> · Recorded by ${esc(participantName(st, a.authorId))}</small>
        ${topic ? `<small>Topic: ${esc(topic.card.text)}</small>` : ''}
      </div>
      ${topics ? '' : `<button type="button" class="sm ghost rm" data-act="deleteAction" data-id="${esc(a.id)}" aria-label="Remove action: ${esc(a.text)}">Remove</button>`}
    </li>`
  }).join('')}</ul>`
}

function capture(st, { card, notes, actions }, people, ui) {
  const note = draftKey('note', card.id)
  const text = draftKey('actionText', card.id)
  const owner = draftKey('actionOwner', card.id)
  return `<div class="topic-capture">
    <section class="panel topic-notes" aria-labelledby="topic-notes">
      <h3 id="topic-notes">Notes</h3>
      ${notes.length ? notesList(st, notes) : '<p class="dim">No notes yet.</p>'}
      <form data-form="note" data-card-id="${esc(card.id)}" class="topic-form">
        <label><span>Note for this topic</span>
          <textarea name="text" data-draft="${esc(note)}" rows="2" maxlength="${MAX_NOTE}" required>\n${esc(ui.drafts[note])}</textarea>
        </label>
        <button type="submit">Add note</button>
      </form>
    </section>
    <section class="panel actionitems" aria-labelledby="topic-actions">
      <h3 id="topic-actions">Action items</h3>
      ${actions.length ? actionList(st, actions) : '<p class="dim">No actions yet.</p>'}
      <form data-form="actionItem" data-card-id="${esc(card.id)}" class="topic-form">
        <label><span>Action for this topic</span>
          <textarea name="text" data-draft="${esc(text)}" rows="2" maxlength="${MAX_TEXT}" required>\n${esc(ui.drafts[text])}</textarea>
        </label>
        <label><span>Owner</span>
          <select name="ownerId" data-draft="${esc(owner)}">
            <option value="">Unassigned</option>
            ${people.map(p => `<option value="${esc(p.id)}"${ui.drafts[owner] === p.id ? ' selected' : ''}>${esc(p.name)}${Object.hasOwn(st.departed, p.id) ? ' (left the room)' : ''}</option>`).join('')}
          </select>
        </label>
        <button type="submit">Add action</button>
      </form>
    </section>
  </div>`
}

function timer(st) {
  const total = st.settings.timerMinutes * 60
  const left = Math.min(total, Math.max(0, total - Math.floor((Date.now() - st.discussStartedAt) / 1000)))
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  const low = left <= 60 ? 'low' : ''
  return `<span class="timer ${low}" id="timerText" role="timer" aria-label="Time remaining">${text}</span>
    <div class="timerbar" aria-hidden="true"><i id="timerBar" class="${low}" style="width:${100 * left / total}%"></i></div>`
}

export function discussView(st, session, ui) {
  const { current, topics, people } = discussionRecord(st)
  const next = topics.find(topic => !topic.visited && topic !== current)
  const nextButton = next ? `<button type="button" class="primary" data-act="discuss" data-id="${esc(next.card.id)}">
    ${current ? 'Next topic' : 'Start discussion'} <span aria-hidden="true">→</span> ${esc(shortText(next.card.text))}</button>` : ''
  return `<section class="discussion" aria-labelledby="discussion-heading">
    <h2 id="discussion-heading">Discussion</h2>
    ${current ? `<section class="highlight" id="highlight" aria-labelledby="current-topic">
      <div class="hl-head">Now discussing</div>
      ${timer(st)}
      <h3 class="hl-text" id="current-topic">${esc(current.card.text)}</h3>
      ${topicMeta(st, current)}
      <div class="row topic-controls">${nextButton}<button type="button" class="ghost" data-act="clearDiscussing">Clear topic</button></div>
    </section>
    ${capture(st, current, people, ui)}` : `<div class="highlight">
      <h3>${topics.length ? 'Choose a topic' : 'No topics to discuss'}</h3>
      <p class="dim">${next ? 'Start with the highest-ranked topic left or choose one from the queue.' : topics.length ? 'Every topic has been discussed. Choose one from the queue to revisit it.' : 'There are no revealed cards to discuss.'}</p>
      ${nextButton}
    </div>`}
    <section class="discussion-queue" aria-labelledby="queue-heading">
      <h3 id="queue-heading">Ranked queue</h3>
      ${topics.length ? `<ol class="cards">${topics.map(topic => `<li>
        <button type="button" class="card queue-topic" data-act="discuss" data-id="${esc(topic.card.id)}" ${topic === current ? 'aria-current="true"' : ''}>
          <span class="queue-status">${topic.rank == null ? '' : `<span>${rankLabel(topic)}</span>`}
            <span>${topic === current ? 'Current topic' : topic.visited ? 'Discussed' : 'Not yet focused'}</span>
          </span>
          <span class="queue-text">${esc(topic.card.text)}</span>
          <span class="topic-meta">${topic.votes == null ? '' : `<span class="votes">${voteLabel(topic.votes)}</span>`}${topic.group ? `<span>${esc(topic.group)}</span>` : ''}</span>
        </button>
      </li>`).join('')}</ol>` : '<p class="dim">Nothing in the queue.</p>'}
    </section>
    ${hostBar(st, session, 'Finish & summarize')}
  </section>`
}

export function doneView(st, session, ui) {
  const { actions, byId, outcomes, unlinkedNotes, ranked, remaining, people, weather, cardsRevealed, weatherRevealed, votesOpen } = summaryRecord(st)
  return `<section class="panel summary" aria-labelledby="summary-heading">
    <h2 id="summary-heading">Retro summary — room ${esc(st.room)}</h2>
    <section class="summary-plan actionitems" aria-labelledby="plan-heading">
      <h3 id="plan-heading">Action items</h3>
      ${actions.length ? actionList(st, actions, byId) : '<p class="dim">No action items recorded.</p>'}
    </section>
    <section aria-labelledby="outcomes-heading">
      <h3 id="outcomes-heading">Discussion outcomes</h3>
      ${outcomes.map(topic => `<article class="summary-topic">
        <h4>${esc(topic.card.text)}</h4>
        ${topicMeta(st, topic)}
        ${topic.notes.length ? notesList(st, topic.notes) : ''}
        ${topic.actions.length
          ? `<p class="dim">${topic.actions.length} ${topic.actions.length === 1 ? 'action item' : 'action items'} in the plan.</p>`
          : topic.notes.length ? '' : '<p class="dim">No notes or actions recorded.</p>'}
      </article>`).join('')}
      ${unlinkedNotes.length ? `<h4>General notes</h4>${notesList(st, unlinkedNotes)}` : ''}
      ${outcomes.length || unlinkedNotes.length ? '' : '<p class="dim">No topics discussed.</p>'}
    </section>
    <section aria-labelledby="rankings-heading">
      <h3 id="rankings-heading">Votes</h3>
      ${!votesOpen ? '<p class="dim">Not revealed.</p>' : ranked.length ? `<ul class="summary-rankings">${ranked.map(topic => `
        <li><span class="ranking-count">${rankLabel(topic)} · ${voteLabel(topic.votes)}</span><span class="decision-text">${esc(topic.card.text)}</span></li>`).join('')}</ul>` : '<p class="dim">No votes cast.</p>'}
    </section>
    <section aria-labelledby="remaining-heading">
      <h3 id="remaining-heading">Remaining ideas</h3>
      ${!cardsRevealed ? '<p class="dim">Cards not revealed.</p>' : remaining.length ? `<ul class="remaining-ideas">${remaining.map(topic => `<li class="summary-topic">
        <div class="decision-text">${esc(topic.card.text)}</div>${topicMeta(st, topic)}</li>`).join('')}</ul>` : '<p class="dim">No ideas left undiscussed.</p>'}
    </section>
    <section aria-labelledby="team-heading">
      <h3 id="team-heading">Team weather and participants</h3>
      ${weatherRevealed ? '' : '<p class="dim">Weather not revealed.</p>'}
      <ul class="weatherlist">${people.map(p => {
        const pick = weather[p.id]
        return `<li><strong>${esc(p.name)}</strong>${Object.hasOwn(st.departed, p.id) ? '<small class="dim">Left the room</small>' : ''}
          ${pick?.word ? `<span class="dim">${esc(pick.word)}</span>` : ''}
          ${pick ? `<span class="w">${esc(pick.emoji)}</span>` : weatherRevealed ? '<span class="dim">No check-in</span>' : ''}</li>`
      }).join('')}</ul>
    </section>
    <section class="summary-export" aria-labelledby="export-heading">
      <h3 id="export-heading">Take the record with you</h3>
      <div class="row">
        <button type="button" data-act="exportMd">Download Markdown</button>
        <button type="button" data-act="exportJson">Download JSON</button>
        <button type="button" class="ghost" data-act="copyMd">Copy Markdown</button>
      </div>
    </section>
  </section>`
}

export function submitDiscussion(form, session, ui) {
  const { form: type, cardId } = form.dataset
  const data = new FormData(form)
  const text = data.get('text')?.trim()
  if (!cardId || !text) return
  // Use the form's topic, not the current snapshot; it may have changed remotely.
  if (type === 'note') {
    if (session.submit({ type: 'addNote', cardId, text })) delete ui.drafts[draftKey('note', cardId)]
  } else if (type === 'actionItem') {
    const ownerId = data.get('ownerId') || null
    if (session.submit({ type: 'addActionItem', cardId, text, ownerId })) {
      delete ui.drafts[draftKey('actionText', cardId)]
      delete ui.drafts[draftKey('actionOwner', cardId)]
    }
  }
}
