<div align="center">
  <img src="./tergo.svg" width="104" alt="">
  <h1>tergo</h1>
  <p><strong>Look back together. Leave with a plan.</strong></p>
  <p>Team retrospectives in the browser.<br>No accounts. No app server to run. Just share a link.</p>
  <p>
    <a href="#start-a-retro">Start a retro</a> ·
    <a href="#around-the-table">Around the table</a> ·
    <a href="#under-the-hood">Under the hood</a> ·
    <a href="#develop">Develop</a>
  </p>
</div>

---

## Start a retro

Open `index.html` directly, or serve the folder locally:

```bash
npm run serve        # http://localhost:8000
```

1. **Create a room.** Pick your display name. You’re the host.
2. **Bring the team in.** Share the invite link for instant entry, or send the
   8-character code so teammates can preview the room before joining.
3. **Run the retro.** Guide the team through each activity. You can revisit
   earlier stages without reopening inputs or revealing anything new.

> [!IMPORTANT]
> Use the room’s **copy link** control, not your address bar. Your host URL
> contains the key that lets you reclaim the room after a refresh.

## Around the table

Each screen has one **dominant object**. Give it the most space and put the
next meaningful action beside it. Settings, navigation and status should
support that activity, not compete with it.

| Screen | Dominant object | What to do next |
| :--- | :--- | :--- |
| **Landing** | Your way into the room | Enter your display name and create a room or look up an 8-character code. Only creation starts a new room. |
| **Preview** | The team you’re joining | Check the room, stage and people before joining. An invite link skips this step. |
| **Lobby** | The invitation | Copy the invite link or code, check who’s here, and adjust activity times and voting settings before starting. |
| **Weather** | Your check-in | Pick your weather. It saves immediately. The host reveals the spread, including ties. |
| **Assess** | Your thoughts | Write independently across four prompts. The host can see participation without reading other people’s cards. |
| **Group** | Related ideas | Move cards into groups by menu or drag. Auto-group works on ungrouped cards only. |
| **Vote** | Your remaining choices | Spread votes or stack them on one idea. After reveal, compare ranked results and ties. |
| **Discuss** | The current topic and decisions | Work through the ranked queue. Capture notes, actions and owners alongside the topic. |
| **Summary** | The agreed plan | Review commitments and discussion outcomes first, then votes, remaining ideas and team weather. Take the record with you as Markdown or JSON. |

**Shared timers.** Weather starts with 1 minute, Assess with 5, Group and
Vote with 2 each, and each discussion topic with 5. The host can pause,
resume or add a minute, even after time runs out. At 00:00 you can keep working.

**Ready to move on?** Choose **I’m done** or **Undo ready**. Picking weather
or spending your last vote marks you ready automatically. Everyone sees the
connected team’s progress and who’s ready in People. Neither readiness nor
the clock reveals anything or moves the retro forward.

**Reveal, lock, advance.** Weather, cards and votes stay hidden from teammates
in the interface until the host explicitly reveals each set. Revealing locks
that input for everyone. Advancing is a separate choice. Stage navigation
never substitutes for a reveal.

**Presence is not history.** People shows who’s connected now. Leaving the
room doesn’t erase a person’s contributions, votes or credit. Recording an
action and taking responsibility for it are separate jobs.

### Four prompts to get people writing

| Went well | Didn’t go well | Should continue | Want to try next |
| :--- | :--- | :--- | :--- |
| The release was boring, finally. | Reviews piled up on Friday. | Pairing on tricky migrations. | Rotate a daily reviewer. |

## Under the hood

Peers exchange retro data directly over WebRTC. Public trackers and relays
help browsers find each other. You can host the static files on GitHub Pages
or Cloudflare Pages without running a backend.

- **Transport:** [Trystero](https://github.com/dmotz/trystero) races BitTorrent
  trackers and Nostr relays to establish a full mesh of peer connections.
- **State:** host-authoritative snapshots broadcast over the mesh. Every peer
  keeps a full copy (enabling instant host takeover). Actions carry a sequence
  number so duplicate deliveries over multiple transports are applied once.
- **Privacy:** the interface hides unrevealed cards and votes, but other
  participants can inspect the underlying data. The host’s browser also saves
  the room in local storage.

## Develop

```bash
npm install
npm run build     # bundle src/ -> bundle.js (esbuild)
npm test          # unit tests: reducer + protocol (node --test)
npm run test:ui   # offline Chromium smoke test
npm run e2e       # two headless Chromium peers run a full retro over real WebRTC
```

Layout: `src/state.js` (pure reducer), `src/protocol.js` (host-relay + takeover,
transport-agnostic), `src/net.js` (trystero), `src/ui.js`, `src/export.js`,
`src/main.js`. Keep `index.html`, `styles.css`, `tergo.svg`, and `bundle.js` together when deploying.
