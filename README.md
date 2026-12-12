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
3. **Run the retro.** You move the team through the stages. Jump back anytime
   to revisit a card or check the votes.

> [!IMPORTANT]
> Use the room’s **copy link** control, not your address bar. Your host URL
> contains the key that lets you reclaim the room after a refresh.

## Around the table

| Stage | What happens |
| :--- | :--- |
| **01 · Weather** | Pick an emoji — it saves right away. The host reveals the overall weather, which locks everyone’s picks. |
| **02 · Assess** | Write independently. The board keeps everyone else’s cards out of sight until the reveal. |
| **03 · Group** | Reveal the board. Drag related cards together or let Tergo group similar ideas. |
| **04 · Vote** | Spread votes around or stack them on one idea. Totals stay hidden until the host reveals them, which locks the votes. |
| **05 · Discuss** | Start with the top vote. Put a card in focus, set a timer, and capture notes and actions. |
| **06 · Summary** | Take the results with you as Markdown or JSON. |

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
