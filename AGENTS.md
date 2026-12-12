# tergo — repo guidelines

Serverless team retrospectives: staged retro, P2P over WebRTC (trystero), no
server. `index.html` runs standalone; `bundle.js` is built from `src/`.

## Commands

- `npm run build` — rebuild `bundle.js` from `src/` with esbuild. **Always run
  after editing anything in `src/`** (the page loads `bundle.js`, not `src/`).
- `npm test` — unit tests for the state reducer + protocol (no network).
- `npm run test:ui` — headless-Chromium UI smoke test, drives the real DOM
  through every stage; no network needed.
- `npm run e2e` — full two-browser P2P e2e over real WebRTC; needs public
  tracker/relay network access.
- `npm run serve` — static server on http://localhost:8000

## UI / design guidelines

- **Theme**: warm "calm paper". All colors come from the CSS variables in
  `styles.css` (`:root`, overridden under `prefers-color-scheme: dark` or a
  forced `:root[data-theme="dark"]`; `data-theme="light"` pins light even on a
  dark OS). Never hardcode colors in markup or JS; dark mode must work via
  variables. The light/system/dark switch persists to `localStorage`
  (`tergo:theme`) and is applied pre-paint by the inline script in
  `index.html`.
- **Straight lines only — no curved anything.** `--radius` and `--radius-sm`
  are `0px` and every `border-radius` in `styles.css` is `0`: panels, cards,
  the people sidebar, columns, buttons, chips, stepper pills, inputs, tags,
  even the small dots/pips are squares. The 3px top rules (landing card,
  mezzanine, sidebar, assess columns) are perfectly straight lines. Never
  introduce `border-radius` > 0 or rounded "eyebrow" labels.
- **Landing page**: ONE card. A full-width name band on top (`#nameInput`,
  `data-draft="name"`, labeled "Your display name") spans the card, then the
  card divides in two halves — create (left) | join (right) — split by a
  straight vertical divider; the band is separated from the halves by a
  straight horizontal rule. Both CTAs are full-width and anchored at the bottom
  of their half at the same level (flex column with `margin-top: auto`), so the
  two buttons always align; each half's content block (`.body`) is vertically
  centered in the space above its CTA so the halves stay visually balanced.
  The landing content is vertically centered in the viewport (flex column on
  `body:has(.landing)`). There is exactly ONE name field — it lives
  outside both forms, so the submit handler guards emptiness in JS and focuses
  `#nameInput`. The landing keeps a short sub-pitch + one-line stage flow under
  the wordmark, and every input has an uppercase `fldlbl` label ("Your display
  name" / "Room code") — do not strip this copy again; it is what makes the
  inputs legible.
- **Room codes are 8 characters** (alphabet excludes ambiguous chars).
  Keep these in sync: `roomCode()` in `src/net.js`, the `slice(0, …)` in
  `boot()` in `src/main.js`, the join input `maxlength` in `src/ui.js`, and the
  length assertions in `test/e2e.mjs` / `test/ui.smoke.mjs`.
- **Joining by code shows a mezzanine screen first**: the room code, the
  current stage (label + static stepper), and who is already in the room
  (participant chips with host tag + weather) before committing. Invite links
  (`#room=CODE` in the URL hash) auto-join without the mezzanine.
- **Top bar holds only**: brand, room-code chip (copy/link), the light/system/
  dark theme switch (`.themeswitch`, also at the top of the landing and
  mezzanine screens), and the stage stepper. Connected users live in a
  **right sidebar** (`.sidebar`, "People"
  list + connection status) on wide screens (≥1000px); on narrow screens the
  sidebar collapses to a horizontal chip strip above the stage view.
- **Name field semantics**: "set name" always sets *your own display name*
  (shown next to your cards/votes/weather and in the People list) — never the
  room's name; rooms are identified by their code, shown in the room chip and
  the stage heading. The lobby and landing name fields are labeled "Your
  display name"; the landing join field for the code is labeled "Room code".
- **Rendering model**: full re-render on every state change. Ephemeral UI
  state (drafts, editing, preview) lives in the `ui` object keyed by
  `data-draft` so re-renders don't wipe it. `renderApp` must preserve
  focus/caret/scroll across the re-render.
- **Reveal → lock → advance for private-input stages** (weather picks, votes,
  hidden cards — any per-participant input that must not leak early):
  - The input saves immediately on click; no separate "submit/check in" step.
  - A visibility helper in `src/state.js` (e.g. `weatherVisible`,
    `votesVisible`) hides the input on EVERY surface — stage view, sidebar
    chips, mezzanine preview, summary/export — until the host reveals it.
  - The reveal is a host-only, stage-gated action that sets a flag in state
    (`weatherRevealed`, `votesOpen`, `hidden` on cards); it syncs like any
    other action.
  - The reveal LOCKS the input: the reducer rejects further changes to it,
    even for the host, even if the host jumps back to the stage. Once
    revealed, the flag never resets.
  - Until revealed, the stage's primary host button IS the reveal; once
    revealed ("settled"), that button only advances to the next stage
    (`data-act="next"`), and non-hosts see a waiting line.
  - After reveal, show an "overall" aggregate (mode pick / vote totals + top
    card) next to the revealed list.
- **Stable test hooks** — do not rename: the landing's shared name field
  `#nameInput` (`data-draft="name"`; e2e types it) plus
  `form[data-form="createRoom"]` with its button (e2e clicks it),
  `form[data-form="joinCode"]` with its `data-draft="joinCode"` input + button,
  `.summary` on the done view, `window.__tergo` debug handle, and
  `data-act`/`data-form` attributes.
- **Accessibility**: `:focus-visible` rings, `aria-label`s on icon-only
  buttons, `--dim` text must keep ≥4.5:1 contrast, respect
  `prefers-reduced-motion`, and anything with `role="button"` must be
  keyboard-activatable (Enter/Space via the delegated keydown in `bindUI`).
