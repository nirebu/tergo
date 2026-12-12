import {
  COLUMNS, canEditCard, canGroup, canVoteFor, participant, sortedByVotes,
  totalCast, visibleCards, voteCount, votesRemaining, votesVisible,
} from './state.js'
import { esc, hostBar, isHost } from './view.js'

function moveMenu(st, card) {
  if (!st.groups.length) return ''
  return `<label class="move">Move to
    <select data-move="${card.id}" aria-label="Move ${esc(card.text)} to group">
      <option value="">Ungrouped</option>
      ${st.groups.map(g => `<option value="${g.id}" ${card.groupId === g.id ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}
    </select></label>`
}

function voteControls(st, card, me, count) {
  const allowed = canVoteFor(st, card, me)
  if (!count && !st.settings.allowSelfVote && card.authorId === me) return '<span class="own-card">Your card</span>'
  return `<span class="votestep" title="Your votes on this card">
    <button class="sm" data-act="unvote" data-id="${card.id}" ${count ? '' : 'disabled'} aria-label="Remove one vote from this card">−</button>
    <b>${count}</b>
    <button class="sm" data-act="vote" data-id="${card.id}" ${allowed ? '' : 'disabled'} aria-label="Add one vote to this card">+</button>
  </span>`
}

function cardEl(st, session, ui, card, rank = 0) {
  const me = session.selfId
  const col = COLUMNS.find(c => c.id === card.column)
  const author = participant(st, card.authorId)
  const editable = canEditCard(st, card, me)
  const grouping = st.stage === 'group' && canGroup(st)
  const voting = st.stage === 'vote' && !votesVisible(st)
  const myVotes = voting ? st.votes[me]?.[card.id] || 0 : 0
  if (editable && ui.editingCard === card.id) {
    const draft = `edit:${card.id}`
    return `<div class="card editing" style="--c:${col.color}">
      <form data-form="saveCard" data-id="${card.id}">
        <textarea data-draft="${draft}" aria-label="Edit card" rows="3" maxlength="500" required>${esc(ui.drafts[draft] ?? card.text)}</textarea>
        <div class="row"><button class="primary sm">Save</button><button type="button" class="sm" data-act="cancelEdit">Cancel</button></div>
      </form></div>`
  }
  let result = ''
  if (rank) {
    const count = voteCount(st, card.id)
    const voters = Object.entries(st.votes).filter(([, votes]) => votes[card.id])
      .map(([id]) => esc(participant(st, id)?.name)).join(', ')
    result = `<span class="votes">${count} vote${count === 1 ? '' : 's'}${voters ? ` · ${voters}` : ''}</span>`
  }
  return `<div class="card ${voting ? 'votable' : ''} ${myVotes ? 'myvote' : ''}" style="--c:${col.color}"
      ${grouping ? `draggable="true" data-card="${card.id}"` : ''}>
    ${rank ? `<b class="rank">#${rank}</b>` : ''}
    ${st.stage === 'assess' ? '' : `<span class="coltag">${col.label}</span>`}
    <p>${esc(card.text)}</p>
    <div class="meta">
      <span class="author" style="--c:${author?.color || 'var(--dim)'}">${esc(author?.name || 'Unknown author')}</span>
      ${result}
      ${voting ? voteControls(st, card, me, myVotes) : ''}
      ${grouping ? moveMenu(st, card) : ''}
      ${editable ? `<span class="tools"><button class="sm" data-act="editCard" data-id="${card.id}">Edit</button><button class="sm" data-act="deleteCard" data-id="${card.id}">Delete</button></span>` : ''}
    </div>
  </div>`
}

export function assessView(st, session, ui) {
  const shown = visibleCards(st, session.selfId)
  const peers = Object.keys(st.peers)
  const authors = new Set(st.cards.map(c => c.authorId))
  return `<section>
    <h2>Assess</h2>
    ${st.cardsRevealed ? `<p>${shown.length} cards revealed. Writing is closed.</p>` : `
      <p class="dim">Write independently. Teammates won’t see your cards on the board until the host reveals them.</p>
      ${isHost(session) ? `<p class="progress" role="status">${peers.filter(id => authors.has(id)).length} of ${peers.length} people have added cards</p>` : ''}`}
    <div class="board">${COLUMNS.map(col => {
      const cards = shown.filter(c => c.column === col.id)
      return `<div class="col" style="--c:${col.color}">
        <h3>${col.label}</h3>
        ${st.cardsRevealed ? '' : `<form data-form="addCard" data-column="${col.id}" class="addcard">
          <textarea data-draft="col:${col.id}" aria-label="${col.label}" rows="2" maxlength="500" placeholder="Add a thought…" required>${esc(ui.drafts['col:' + col.id])}</textarea>
          <button class="sm">Add</button>
        </form>`}
        <div class="cards">${cards.map(c => cardEl(st, session, ui, c)).join('') || (st.cardsRevealed ? '<span class="dim">No cards</span>' : '')}</div>
      </div>`
    }).join('')}</div>
    ${hostBar(st, session, 'Group cards')}
  </section>`
}

function groupTitle(g, ui, editable) {
  if (editable && ui.editingGroup === g.id) {
    const draft = `ren:${g.id}`
    return `<form data-form="renameGroup" data-id="${g.id}" class="inline">
      <input data-draft="${draft}" aria-label="Group name" maxlength="120" required value="${esc(ui.drafts[draft] ?? g.title)}">
      <button class="sm">Save</button><button type="button" class="sm" data-act="cancelEdit">Cancel</button>
    </form>`
  }
  return `<div class="ghead"><h3>${esc(g.title)}</h3>${editable ? `
    <button class="sm ghost" data-act="editGroup" data-id="${g.id}">Rename</button>
    <button class="sm ghost" data-act="deleteGroup" data-id="${g.id}" title="Return cards to Ungrouped">Remove</button>` : ''}</div>`
}

export function groupView(st, session, ui) {
  const editable = canGroup(st)
  const loose = st.cards.filter(c => !c.groupId)
  const list = (cards, empty) => `<div class="cards">${cards.map(c => cardEl(st, session, ui, c)).join('') || `<div class="empty">${empty}</div>`}</div>`
  return `<section>
    <h2>Group related ideas</h2>
    ${editable ? `<p class="dim">Create a group, then use Move to or drag cards into it. Auto-group only considers ungrouped cards.</p>
      <div class="toolbar">
        <form data-form="newGroup" class="inline"><input data-draft="newGroupTitle" aria-label="New group title" maxlength="120" placeholder="Group title" value="${esc(ui.drafts.newGroupTitle)}" required><button>+ Group</button></form>
        ${isHost(session) ? `<button data-act="autoGroup" ${loose.length < 2 ? 'disabled' : ''}>Auto-group similar</button>` : ''}
      </div>` : '<p class="dim">Grouping closed when voting started.</p>'}
    <div class="sorting">
      <div id="ungrouped" class="dropzone" data-group="">
        <h3>Ungrouped · ${loose.length}</h3>
        ${list(loose, st.cards.length ? 'All cards are grouped' : 'No cards were added')}
      </div>
      <div class="groups">${st.groups.map(g => `<div class="groupbox dropzone" data-group="${g.id}">
        ${groupTitle(g, ui, editable)}
        ${list(st.cards.filter(c => c.groupId === g.id), editable ? 'Move or drop cards here' : 'No cards')}
      </div>`).join('') || `<div class="empty">${editable ? 'Your groups will appear here' : 'No groups'}</div>`}</div>
    </div>
    ${hostBar(st, session, 'Start voting')}
  </section>`
}

export function voteBudget(st, session) {
  const left = votesRemaining(st, session.selfId)
  const total = st.settings.votesPerPerson
  return `<div class="votebar" role="status">
    <span><b id="votesLeft">${left}</b> of ${total} votes left</span>
    <span class="pips" aria-hidden="true">${'<i class="on"></i>'.repeat(left)}${'<i></i>'.repeat(total - left)}</span>
  </div>`
}

export function voteView(st, session, ui) {
  if (votesVisible(st)) {
    const ordered = sortedByVotes(st)
    const best = ordered.length && voteCount(st, ordered[0].id)
    const leaders = best ? ordered.filter(c => voteCount(st, c.id) === best) : []
    const total = Object.keys(st.votes).reduce((sum, id) => sum + totalCast(st, id), 0)
    let rank = 0, previous
    return `<section><h2>Voting results</h2>
      <p class="vote-overall">${total ? `${total} vote${total === 1 ? '' : 's'} cast. ${leaders.length > 1 ? `${leaders.length} cards tied for first with ${best} each.` : `Top card: ${esc(leaders[0].text)} (${best}).`}` : 'No votes cast.'} Voting is closed.</p>
      <div class="cards">${ordered.map((card, i) => {
        const count = voteCount(st, card.id)
        if (count !== previous) rank = i + 1
        previous = count
        return cardEl(st, session, ui, card, rank)
      }).join('')}</div>
      ${hostBar(st, session, 'Discuss results')}
    </section>`
  }
  const peers = Object.values(st.peers)
  const voted = peers.filter(p => totalCast(st, p.id) > 0)
  const section = (title, cards) => cards.length ? `<h3 class="gtitle">${esc(title)}</h3>
    <div class="cards">${cards.map(c => cardEl(st, session, ui, c)).join('')}</div>` : ''
  return `<section><h2>Choose what to discuss</h2>
    <p class="dim">Spread your votes or stack them on one card.${st.settings.allowSelfVote ? '' : ' You can’t vote for your own cards.'} Votes stay hidden until the host reveals them.</p>
    <p class="progress">${voted.length} of ${peers.length} people have voted${voted.length ? ` · ${voted.map(p => esc(p.name)).join(', ')}` : ''}</p>
    ${st.groups.map(g => section(g.title, st.cards.filter(c => c.groupId === g.id))).join('')}
    ${section('Ungrouped', st.cards.filter(c => !c.groupId))}
    ${st.cards.length ? '' : '<div class="empty">No cards to vote on</div>'}
    ${hostBar(st, session, 'Discuss results')}
  </section>`
}
