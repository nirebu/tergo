# tergo — serverless team retrospectives

A teamretro-style staged retro that runs for **$0 with no server you operate**.
Humans at the center; nothing is sent anywhere except directly between the
participants' browsers.

## Run it

Open `index.html` in a browser (double-click works — no build, no server), or
serve the folder if you like:

```bash
npm run serve        # http://localhost:8000
```

Hosting is optional: drop the folder on GitHub Pages / Cloudflare Pages / any
static host to get a shareable link. Collaboration does not depend on hosting.

## Use it

1. **Create room** → you get a 5-letter code (also in the URL: `#room=CODE`).
   The creator's browser is the *host*: it anchors the retro state and everyone
   holds a full copy, so if the host's laptop sleeps, the longest-connected
   peer automatically takes over.
   The host's URL also carries a random **host key** (`#room=CODE&host=KEY`).
   If you refresh or reopen your own URL, the key re-identifies you as the
   host (your browser gets a new P2P id on every load; the key is what makes
   it *you* again). The **invite link strips the key**, so sharing it never
   transfers hosting. It's an identifier, not a secret — anyone who has the
   room's key can claim host, which is fine for a team retro.
2. Share the code or the invite link. Joiners pick a name and enter the code.
3. Walk the stages (top stepper). The **host can click any stage in the
   stepper (or use ← back) to jump back for consultation** — e.g. re-open the
   vote to re-read the cards:
   - **Weather report** — emoji + optional word per person.
   - **Assess (private)** — cards in four columns: *Went well / Didn't go well /
     Should continue / Want to try next*. Other participants' cards are hidden
     until the reveal.
   - **Group** — all cards revealed; drag cards into groups, rename groups,
     or let the host **auto-group** similar cards.
   - **Vote** — everyone gets N votes (the host sets N right on the voting
     screen), click a card to spend a vote — you can **stack several votes on
     the same card**, and use −1 to take one back. Vote counts stay **hidden
     until everyone has voted or the host reveals them early**.
   - **Discuss** — cards sorted by votes (now visible); click one to highlight
     it as "now discussing" with a timer, notes, and shared action items.
   - **Summary** — weather, grouped cards with votes, action items; export as
     Markdown or JSON.

The host advances stages; everyone else contributes cards, votes, notes and
action items. State also persists in the host browser's localStorage, so a
refresh mid-retro doesn't lose anything.

## How collaboration works without a server

- **Transport:** WebRTC data channels between participants (via
  [trystero](https://github.com/dmotz/trystero)). The one-time handshake is
  signaled through free public BitTorrent trackers **and** Nostr relays —
  whichever is faster; each peer pair still gets a direct connection, so the
  session is a full mesh.
- **State:** host-authoritative snapshots broadcast over the mesh. Every peer
  keeps a full copy (enabling instant host takeover). Actions carry a sequence
  number so duplicate deliveries over multiple transports are applied once.
- **Privacy:** the "private" phase is hidden-by-convention — hidden cards are
  concealed in every client's UI until the reveal. (P2P means a technically
  savvy peer could inspect the data channel; if you need cryptographic privacy,
  that's the natural phase-2 add-on: a room passphrase deriving an AES-GCM key.)

## Develop

```bash
npm install
npm run build     # bundle src/ -> bundle.js (esbuild)
npm test          # unit tests: reducer + protocol (node --test)
npm run e2e       # two headless Chromium peers run a full retro over real WebRTC
```

Layout: `src/state.js` (pure reducer), `src/protocol.js` (host-relay + takeover,
transport-agnostic), `src/net.js` (trystero), `src/ui.js`, `src/export.js`,
`src/main.js`. `index.html` + `styles.css` + `bundle.js` are the runnable app.
