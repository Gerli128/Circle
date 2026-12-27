# Circle Phase 3 · Network

[Desktop overview](network-desktop.png) · [Phone focus](network-mobile.png) · [Master brief](../Circle-Codex-Master-Brief.md)

## Starting point

The remote Phase 2 head matched the reviewed f31de21e8dd0296ba1679c62de0b8927feb8bb32 and its [passing workflow](https://github.com/Gerli128/Circle/actions/runs/52097844030). Read the complete brief and both phase reports, inspected directory rendering, the React session and snapshot lifecycle, SQL and tests. All 11 unit and 12 isolated Chromium tests passed locally before implementation.

The old Network included isolates, direct focus, a legend, manual connections and profile access. It projected depth onto Canvas 2D and synchronously relaxed every pair on each draw, including photo refreshes. Distant conflicts could attract. Pan, component isolation, filters, label controls, camera fitting and an equivalent list needed work. Using the table benchmark's offline harness with a chain of strength-3 Friends, median Network click through forced layout over three fresh pages was 552, 1345, 1907 and 1808 ms respectively at 50, 250, 500 and 1,000 people. The old iteration cap changes with size. This synthetic baseline differs from the mixed fixtures below.

## Interaction and data flow

- Search by English or Chinese name or text student ID. Select a result or press Enter on a single match. People provides a keyboard-accessible list with direct matches first and their type and strength. Open profile shows the existing card and its complete connections even when graph filters are active.
- Tap a marker to focus on its immediate neighborhood. Select another to move through the network. Isolate group follows every currently eligible link, including explicit conflicts. Direct connections narrows it again. All people brings back isolates. Fit all frames the visible set. Reset clears search and filters and restores the original view. Reduced motion skips the camera tween.
- Use left drag to orbit, right drag to pan and the wheel to zoom. Touch uses one finger for rotation and two for pan and pinch. Gesture capture stays on the canvas. Scroll from outside it. The People list and profile controls also work if WebGL2 or the layout worker is unavailable.
- Editors and administrators can start a connection with the selected person, or edit from a profile. Remove asks for confirmation and is limited to the author or an administrator. Viewers have read access only. Pair plus type is unique in either order. Different types on one pair have separate offsets. No new endpoint, storage, migration, data inference or external service.
- The existing authorized snapshot enters through the directory adapter. Realtime revision notifications, reconnect and fallback polling use the existing reload path. A modal draft retains the old revision. The server still checks role, revision, endpoints, strength and uniqueness and records the transaction. Pending snapshots flush after close. Only IDs, endpoint pairs, type, strength and prior coordinates enter the local worker. Labels use the existing display name. Graph code sends no analytics or profile data off-site.

## File map and design

| Files | Responsibility |
| --- | --- |
| package.json, package-lock.json | Pin Three.js 0.188.0, the only new runtime package. Review WebGL and OrbitControls changes together on upgrades. |
| web/src/directory.mjs, circle.css | Replace the canvas lifecycle, reuse profile and connection dialogs, validate references and style responsive controls. |
| web/src/graph.mjs, layout.mjs, layout.worker.mjs | Shared palette, filters, traversal, deterministic simulation and worker entry. |
| web/src/network.mjs | Search, list, controls, snapshot comparison and worker cancellation. |
| web/src/scene.mjs | Camera, batched geometry, picking, labels and cleanup. |
| scripts/graph-fixture.mjs, benchmark-graph.mjs, graph-screenshots.mjs | Local fictional Vite fixture, performance harness and screenshot generation. |
| tests/unit/graph.test.mjs, tests/browser/graph.spec.mjs | Semantics, interactions, touch, fallback, lifecycle and draft guards. |
| tests/browser/directory.spec.mjs, tests/integration/stack.test.mjs | Cross-session graph changes, backend rejection, ownership and stale writes. |
| docs/phase-3.md, docs/network-*.png | Acceptance notes and fictional screenshots. |

Three.js provides a maintained perspective camera, WebGL resources and touch-aware controls. Raw WebGL would require custom camera math and gesture handling. A graph framework would duplicate the snapshot and layout logic. The scene loads only on entering Network. The unconfigured build can tree-shake the signed-in directory, so also run a configured build with fictional loopback settings.

Positive components start from deterministic 3D spiral seeds or previous positions. Each runs 72 cooling steps with short-range pair repulsion, weak centering, capped displacement and degree-adjusted springs. For strength s the positive rest length is 108 − 14s, with increasing stiffness. Conflict never creates a positive component. Within one, it only repels below 120 + 10s. Across components it adds packing clearance. Spiral packing separates bounding spheres and reuses old centroids when possible. The simulation is bounded but still quadratic within a single large component. Updates can move adjacent groups. A filtered view retains the underlying layout.

Color distinguishes all seven types. Link half-width grows from 0.9 to 2.58 world units with an overview minimum proportional to strength. Node size conveys selection or a search match only. Depth-tested camera-facing markers and ribbons use real XYZ coordinates, perspective and two indexed WebGL batches. A separate pointer-transparent canvas culls overlapping labels and marks hover and selection. Picking uses projected screen distance with touch tolerance. Closely overlapping targets can require rotation or list selection.

A snapshot with unchanged topology and names skips graph work. Name changes reuse positions. Relationship changes cancel superseded work and reseed from settled coordinates. The renderer draws on demand. Navigation disconnects the resize observer, controls and handlers, cancels frames, terminates workers, disposes buffers, materials and renderer, and relinquishes the context.

## Performance

Run `npm ci`, install Chromium with `npx playwright install chromium`, then run `node scripts/benchmark-graph.mjs` or `node scripts/graph-screenshots.mjs`. Set CIRCLE_TEST_CHROMIUM to use a system binary. The screenshot harness uses a fictional header and sync status around the real directory module. It does not authenticate.

Node 24.22.3, system headless Chromium 156.0.8078.79, Linux Cloud VM on Xeon Platinum 8573C, two CPU quota, 8 GiB memory, ANGLE Vulkan SwiftShader, 1280 × 800. One fresh page per row, same browser and loopback Vite server. Groups of 19 with one isolate per 20, alternating strength and type, additional local and inter-group links on the denser runs. All times in ms except fps and heap.

| People | Links | Click | Layout | Ready | First | fps | Search | Pick | Filter | Update | Cycle | Heap MiB before → after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 87 | 20.9 | 55.6 | 1528.5 | 1802.9 | 44 | 12.4 | 12.8 | 4.4 | 345.6 | 448.2 | 7.67 → 7.74 |
| 50 | 124 | 13.5 | 91.4 | 697.5 | 908.7 | 43.6 | 8 | 12.4 | 2.8 | 241 | 439.2 | 7.67 → 7.75 |
| 250 | 437 | 12.7 | 133.3 | 755.1 | 963 | 39.4 | 11.5 | 6.2 | 4.6 | 243.1 | 505.8 | 8.16 → 7.91 |
| 250 | 632 | 20 | 288.6 | 997.7 | 1217 | 30.1 | 12.5 | 4 | 3.4 | 385.6 | 548.6 | 7.95 → 7.96 |
| 500 | 875 | 22.2 | 267.6 | 872.5 | 1195.3 | 29.6 | 17.1 | 6.2 | 4.3 | 442.6 | 473.7 | 8.84 → 8.16 |
| 500 | 1269 | 22.7 | 276.3 | 958.5 | 1214.4 | 22.3 | 16.1 | 9.2 | 6.2 | 518.4 | 497.6 | 8.72 → 8.21 |
| 1000 | 1750 | 23.4 | 197.8 | 765 | 1079 | 21.9 | 31 | 5.8 | 4.2 | 540.8 | 560.4 | 8.61 → 8.60 |
| 1000 | 2539 | 15.9 | 346.5 | 793.8 | 1031.5 | 15.8 | 24.3 | 11.1 | 5.6 | 573.3 | 614.1 | 8.98 → 8.76 |

Click measures synchronous Network entry. Layout is worker initialization of coordinates through the final cooling step and packing. Ready includes module loading and worker startup from click. First adds two animation frames as a proxy for presentation. FPS measures 30 alternating wheel zoom frames. Search by one exact fixture ID, synthetic pointer selection at the highlighted marker and filtering to Friends measure handlers through forced layout, excluding paint and the 360 ms focus animation. Update changes one strength in a returned snapshot and waits for the new layout. Cycle averages three Cards → Table → Network returns including first frames. Heap is CDP used JS heap after forced collection. These are short client samples. Cache, VM contention and scheduling vary. No database latency, native memory, long soak, physical touch hardware or production GPU measurements are implied.

At 500 people and 875 edges the initial tessellated version measured 2.5 fps. Instanced quads reached 9.4 fps and combined vertex buffers reached 29.6 fps. Software rendering still drops below 20 fps in the largest dense case. The measurements support further hardware testing. They do not establish smooth performance on a representative desktop.

## Verification and acceptance

The configured production build emitted 562.50 kB for the lazy scene (139.41 kB gzip, Vite size warning), a 2.53 kB worker and a 142.70 kB gzipped entry. Reproduce with `VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_PUBLISHABLE_KEY=fictional npm run build`. No server credential is needed to build.

The [first Phase 3 workflow](https://github.com/Gerli128/Circle/actions/runs/52109882761) at 5a84111 passed npm ci, build, 13 unit, 6 integration and 17 browser tests. The [PR checks](https://github.com/Gerli128/Circle/pull/3/checks) track the final revision including the later rendering optimization and added interaction tests. The full workflow runs npm run test:integration and npm run test:browser against two disposable local Supabase stacks on the Actions runner. No hosted data was used.

Local clean install, configured build, 13 unit tests, 12 isolated core browser tests and five isolated graph browser tests passed. The benchmark precedes a small depth-bias adjustment that aligns the rendered center and pointer target when zoomed in. The final workflow result is reported on the PR to avoid modifying the commit under test.

| Master brief requirement | Status | Evidence and scope |
| --- | --- | --- |
| §1–2 Existing dark directory, navigation and responsive design | Implemented | Existing session shell and tabs, collapsed controls, simulated phone and tablet widths |
| §3–4 Cards, comparison, commands and edits | Regression covered | Existing core and authenticated browser suites, no command or search changes |
| §5 Manual relationship types, strength, notes and author | Implemented | Existing form, seven colors, numeric strength and profile details |
| §5 Prevent inverse duplicates, self-links and missing references | Implemented | Editor validation and SQL constraint tests including reversed pairs |
| §5 Edit, confirm removal, role, audit and concurrent writes | Implemented | Same circle_apply path, author and admin removal, stale revision rejection and retained draft |
| §6 Table filtering, validation, editing and paging | Regression covered | Existing browser and transaction suites |
| §7 Genuine 3D perspective and camera control | Implemented | Three.js WebGL2 scene, depth buffer, orbit, pan, zoom, fit and reset |
| §7 All people, isolated and disconnected records | Implemented | Packing tests, snapshots, isolate tap and list |
| §7 Focus and explore relevant connections | Implemented | Focus, direct neighbors, filtered component traversal, return to all and profile opening |
| §7 Weighted force clustering and separate conflict behavior | Implemented | Worker, deterministic tests, short-range repulsion and component spacing |
| §7 Relationship legend and filters | Implemented | Type colors, 1–5 width mapping and minimum strength filter |
| §7 Search and highlight, labels and profile access | Implemented | Search by name or ID, highlight, labels checkbox and existing modal |
| §7 Touch and mobile | Partially verified | Chromium emulation at 320 × 700, 760 × 390 and 820 × 1024, CDP rotation, pinch and pan. Physical devices untested |
| §7 Several hundred nodes and resource management | Partially verified | Eight runs, context release after three cycles. Representative desktop GPU, long soak and native memory untested |
| §7 Manual-only interpretation and empty states | Implemented | On-screen caveat, no people, no connections, filtered empty and 3D unavailable states |
| §8 Access, gate, sync, backups and restoration | Regression covered | Disposable loopback stacks, independent users, viewer denial, revision events and restore test. No policy changes |
| §9–11 Real source import and production checks | Deferred | No private spreadsheet, real profiles or hosted services accessed |
| §12–13 Phase boundaries and review | Implemented | Separate draft based on Phase 2. No merges, deployment or release work |

## Remaining work outside Phase 3

Interrupted or uncertain photo writes may leave unreferenced private objects. Retired photos await an approved retention policy. Directory-wide revisions can reject unrelated changes. Full snapshots and limits of 1,000 changes per kind and 2,000,000 bytes per transaction remain. CI has historically printed disposable Supabase credentials. Treat runner logs accordingly.

Phase 4 still needs hosted security, secret and logging review, deployment, accessibility and load verification. Phase 5 still needs production login, permission, export and recovery drills plus administrator, consent, retention and incident procedures. No production readiness claim.
