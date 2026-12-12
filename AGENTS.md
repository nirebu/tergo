# Tergo

Serverless retrospectives over Trystero/WebRTC. Keep `index.html` usable as a
standalone file. The [screen flow and dominant objects](README.md#around-the-table)
are the product contract. Update that table when the workflow changes, not for
implementation details.

## Build and verify

- Always run `npm run build` after changing `src/`. The page loads the tracked
  `bundle.js`, not the source modules. Include the rebuilt bundle when shipping.
- `npm test` covers reducer, protocol and export behavior without networking.
- `npm run test:ui` drives the real DOM in headless Chromium offline. For visual
  changes inspect populated screens at desktop and phone widths, light and dark.
- `npm run e2e` runs two real WebRTC peers and requires public tracker/relay access.
- `npm run serve` serves the folder at http://localhost:8000.

## Room invariants

- Only Create starts a new room. Use the same unambiguous 8-character alphabet
  for generation and validation. Code lookup previews people and stage without
  joining. Invite links auto-join. Never share the host recovery key in invites.
- `src/state.js` owns permissions, visibility and stage transitions. Use the
  same predicates in controls and reducer actions. An explicit, stage-gated
  host reveal locks that input permanently, even for the host. Advance separately.
  Apply visibility to every surface including preview, People and exports. This
  is interface privacy, not encryption against peers who hold a full snapshot.
- Distinguish connected people from historical contributors. Keep attribution,
  ownership and results through departures and host changes. Migrate saved rooms
  when the state shape changes.
- The UI re-renders on shared updates. Keep local drafts in `ui` keyed by
  `data-draft` and the object being edited. Preserve focus, caret and scroll
  within an activity. Never submit one topic’s draft to another.

## Interface

- Warm paper, serif headings, straight rules and square corners throughout.
  Define colors in `styles.css`, not JS or markup. Keep light/system/dark,
  `tergo:theme` persistence and pre-paint selection in `index.html` in sync.
- Landing is one centered card. One labeled display name spans both halves
  above Create and Join, with aligned full-width buttons and a labeled room
  code. Preserve the short pitch and stage flow. Validate the shared name in
  both submit paths. It names the participant, never the room.
- Keep brand, room sharing, theme and stage navigation in the header. People
  belongs on the right at 1000px and up, above the activity on smaller screens.
  Keep current stage, budget and primary action visible without obscuring work.
- Provide keyboard and touch alternatives to dragging. Use native controls,
  accessible names, visible focus, at least 4.5:1 normal text contrast and
  reduced-motion support. Custom buttons must respond to Enter and Space.
- Preserve integration hooks: `#nameInput`, `data-draft="name"`, the
  `createRoom` and `joinCode` forms and their buttons, `data-draft="joinCode"`,
  `.summary`, `window.__tergo` and delegated `data-act` / `data-form` attributes.
