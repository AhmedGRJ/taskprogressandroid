# Hand-over: Task Progress (read this first)

A personal work-tracking dashboard for a network performance engineer (NPM, 4G/5G/VoLTE). One web codebase, shipped as a web app, a Windows
desktop app (Electron), a second desktop wrapper (Tauri) and an Android app (Capacitor). Vanilla JavaScript/CSS/HTML, **no build step, no
framework, no bundler**: open `npm-progress-pwa/index.html` through any static server (`python server.py 8082`) and it runs.

User-facing guides: `README.md` (overview), `SYNC.md` (syncing devices), `POMODORO.md` (focus timer). This file is for whoever edits the code.

## Folder map
| Folder | What it is |
|---|---|
| `npm-progress-pwa/` | **The source of truth.** The whole dashboard. Edit here. |
| `npm-console-desktop/` | Electron shell. `main.js` (window, tray, global hotkey, storage file, calendar feed server, sync hub, Pomodoro mini window), `preload.js` (the `window.desktop` bridge), `widget.html` + `widget-preload.js` (mini timer), `tools/ensure-electron.js`, `app/` = copy of the web app. |
| `npm-console-tauri/` | Tauri shell (Rust in `src-tauri/src/main.rs`) + `app/` copy of the web app + `tauri-bridge.js` (same `window.desktop` idea). Client-only: no sync hub, no shared-file sync, no mini window. |
| `npm-console-android/` | Capacitor project. `tools/make-www.js` builds `www/` from the web app; `android/` is the generated native project (committed). |
| `sync-relay/` | The stand-alone sync server (one Node file + Dockerfile). |
| `tests/` | Node tests, no framework. See "Tests". |
| `tools/sync-shared.js` | Copies shared files from `npm-progress-pwa/` into the other builds. |
| `.github/workflows/build-android-apk.yml` | Cloud build of the APK. |

## Keeping the copies in step (important)
The Electron and Tauri apps each hold their own copy of the web files (`app/`), the Android `www/` is generated.
After editing anything in `npm-progress-pwa/` run `node tools/sync-shared.js` (`--check` to only report, `--index` to see how the three
`index.html` files differ). The tool knows one deliberate difference: Tauri's `console.css` = the web app's plus a block of
window-control styles (marker comment "Custom window controls (Tauri build"), which it preserves.
**`index.html` is not copied**: the three copies differ by a few lines on purpose (desktop/Tauri call `window.desktopFetch` for AI requests,
skip the service worker, Tauri also loads `tauri-bridge.js`) and every change to it must be made in all three. A real improvement here would be
to generate the per-build index.html from one template.
After syncing, for Android run `npm run sync` in `npm-console-android/` (`npm install` once first).

## Architecture of the web app (`npm-progress-pwa/`)
- `index.html` (~5,700 lines) holds markup, most CSS and the main script: tasks table, cards, Today, Insights, Reports, Settings, notes, AI helpers.
  Caution: it contains a JS **template string with a `</body></html>` inside** (a generated report page, around line 4144). Any tool that edits
  "the closing body tag" must use the *last* occurrence (make-www.js does).
- **Data model:** `HEADERS` (array of column names) and `ROWS` (array of arrays, one per task); the `Index` column is the task id (string/number).
  Helpers: `colIdx(name)`, `rowHistoryKey(i)` (= the Index value), `commitChange()` (saves + re-renders), `renderBody()`, `renderAll()`.
  Statuses used by the code include Not Started, In Progress, Done, Suspended and Routine (check the status list in `index.html` before relying on others). Progress % is stored as 0..1.
- **Storage:** `AppStorage.get/set(key, value, shared)` (a global `const`, not on `window`). Browser: `localStorage` with prefix `npmconsole:`;
  Electron/Tauri: a JSON file through `window.storage`. Keys include `npm-tasks-v2` ({headers, rows}), `subtasks`, `notes-journal`, `time-log`,
  `planner-v1`, `pomodoro-v1`, `ai-config`, `archived-tasks`, `row-history`, UI prefs (list them with `grep -o "AppStorage.set('[^']*'"`). Evidence attachments (files, screenshots) are kept in IndexedDB.
- `planner.js` + `planner-engine.js`: a Motion-style auto-scheduling planner (day/week/month). Public API object `window.planner`
  (`agenda(offset)`, `setDuration`, `updateRow`, `reload`, ...). Planner task keys are Index values; recurring tasks use `r:<id>`.
- `console.js` (+ `console.css`): the command bar at the bottom ("/" commands: `/sync`, `/pomo`, `/focus`, `/print`, ...) and the AI chat that turns
  sentences into task updates. `ctxmenu.js`: right-click menus built from providers (`window.__ctxProviders`).
- `evidence.js`, `printpages.js` (daily notebook pages as PDF), `movable.js` (draggable dialogs), `zoom.js`, `uikit.css`, `mobile.css` (phone layout, only under 720px).
- `window.desktop` exists only inside Electron/Tauri (hub, shared-file sync, Pomodoro window, tray). Code must check for it.
- Script order matters: `index.html` inline script first (defines `AppStorage`, `ROWS`, ...), then planner/console/evidence, then `pomodoro.js`, `sync-core.js`, `sync.js`.

## Sync (`sync-core.js`, `sync.js`, `sync-relay.js`)
- Data is cut into **items** (one task row, one planner event, one note, one Pomodoro session ...). Each has `t` (hybrid logical clock), `by` (device),
  optional tombstone `d`. Merge = per-item last-writer-wins, so different rows never overwrite each other.
- **Adapters** in `sync-core.js` (`ADAPTERS`) map a storage key to items: tasks (rows keyed by a hidden uid, stored as objects by column name, so
  column order is local and added columns propagate; duplicate Index values are renumbered deterministically), subtasks, notes, time-log,
  planner (events, recurring, per-task meta, done occurrences, settings without the calendar-feed token), pomodoro. **To sync a new store, add an adapter.**
- `Engine.scan()` finds local edits by comparing hashes, so the rest of the app does not know sync exists. `applyIncoming()` writes merged data to storage
  and calls `onApplied(ids)`, which `sync.js` turns into UI reloads (`loadState`, `renderAll`, `planner.reload`, `pomodoro.reload`).
- Transports: relay/hub (`POST /v1/sync`, delta by server sequence number), WebDAV file, shared file (Electron only). Optional end-to-end encryption (AES-GCM,
  key from a passphrase via PBKDF2; item ids stay visible, values do not).
- Not synced: evidence files, archive list, undo history, AI config, theme.

## Pomodoro (`pomodoro.js`, `pomodoro.css`)
Timestamp-based engine (state: phase, running, endAt, remaining, total, cycle, task, ...), ticked from a Web Worker so hidden tabs cannot throttle it.
Session log entries have deterministic ids (start time + kind) so two devices completing the same session do not duplicate it. Integrations: task time total
(`taskSeconds` used by `timeTrackHtml`), status/progress updates through `planner.updateRow`, estimates -> `planner.setDuration`, meetings from
`planner.agenda(0)`, Focus Mode button, Electron IPC (`desktop.pomo`), Android local notifications (`Capacitor.Plugins.LocalNotifications`).
Public API: `window.pomodoro` (`command`, `toggle`, `state`, `log`, `stats`, `badgeHtml`, `menuItems`, ...).

## Added after the first handoff (Dec 2026)
- `security.js`: password lock (PBKDF2-SHA256 hash in storage key `lock-v2`, device-local), idle auto-lock, `.tpbak` encrypted backups (AES-256-GCM, PBKDF2 250k). `DATA_KEYS` lists what a backup holds; **add any new storage key there**. A restore freezes `AppStorage.set` for those keys until the reload, otherwise the running app writes its old rows back. The lock gates the UI only; the files on disk are not encrypted (documented in the dialog).
- `gsearch.js`: Ctrl+K search providers (tasks, notes, evidence via `evidence.all()`, planner via `planner.searchEvents/gotoEvent`, action log). Do not name an inner function `evidence` (it shadows `window.evidence`).
- `sync-core.js` `syncFolder/probeFolder`: Syncthing mode. One `taskprogress-<dev>.tpsync` file per device, all others are merged. Change detection compares item versions (`k:t:by`), never bytes (random IV per encryption). Desktop IPC `syncdir:*` in `main.js` (+ `desktop.syncFolder` in `preload.js`), Android through `@capacitor/filesystem` with `Directory.ExternalStorage` and the `MANAGE_EXTERNAL_STORAGE` permission. Tauri has no folder bridge yet (the tab is hidden there).
- Rows: `moveRowTo/moveSelectedTo` in `index.html`, Ctrl+Alt+arrows handler, entries in `ctxmenu.js`.
- Pomodoro Report tab (`reportData/reportHtml/exportReportCsv` in `pomodoro.js`).
- Print pages: `planner.js dayData()` adds `carry` per day, `printpages.js` draws it (option `carry`).
- `tests/browser/` holds the Playwright scripts (see its README). Native dialogs are gone: use `askText/askConfirm/notify`.
- Not verified on real hardware: the Syncthing folder on a real phone (permission flow), the rebuilt `app.asar` inside Electron on Windows, the APK build.

## Electron specifics
- `npm install` runs `tools/ensure-electron.js`, which downloads/unpacks Electron itself because npm may skip the install script and, on Node 26, Electron's
  unzip library hangs silently. Run `npm run setup` to repeat it. Node 22/24 LTS is the safe choice.
- **Windows builds.** On a Windows PC `npm run dist:win` produces the installer (NSIS) and icon-stamped exe. `npm run dist:win:zip` produces a portable folder zip
  (`dist/TaskProgress-<version>-win-x64.zip`) and also works on Linux/macOS because it needs no Wine. The prebuilt zip delivered with this package was made that way in a Linux
  sandbox with `-c.win.signAndEditExecutable=false`, so it has the default Electron icon in Explorer (no rcedit/Wine there). NSIS/portable-exe targets need working Wine on Linux.
  The app stores its data in `%APPDATA%\Task Progress` (same folder as `npm start`).
- IPC in `main.js`: storage, `net:fetch` (with one safe retry), feed server, `hub:*`, `sync:*` (file transport, content-hash conflict check), `pomo:*`.

## Tests (`tests/`, plain Node)
- `node tests/sync-test.js` (merge engine, relay, encryption, WebDAV/file transports, Pomodoro data) and `node tests/hub-test.js`, `node tests/pomo-desktop-test.js`
  (load the real `main.js` against a stubbed Electron) need no dependencies.
- `tests/e2e.js`, `desk-ui.js`, `pomo-e2e.js`, `pomo-sync-e2e.js` drive real browsers with Playwright (`npm i playwright`), need the web app on :8082 and a relay on
  :8083 (`python server.py 8082`, `node sync-relay.js --port 8083 --data /tmp/rd`), and use a fake clock for the Pomodoro tests.
- Handy traps when scripting: never `pkill -f <pattern>` if the pattern appears in your own command line; background servers can die between tool calls, so start
  them in the same command as the test.

## Status: verified vs not
Verified by automated tests: sync engine and relay, two-browser sync (including encryption, offline merges, Index collisions), Pomodoro in a real browser with
a fake clock (pause/resume, breaks, long break, task time/progress, meetings, reload, widget, panel, two-device sync), Electron hub / shared-file / mini-window
handlers (stubbed Electron), the phone layout (screenshots), `ensure-electron.js` on Linux with Node 22 and Node 26 (including the unzip hang).
**Never run on real hardware:** the prebuilt Windows zip (the packaged files were verified byte-identical to the source and a PE32+ x64 executable was produced, but it was never started), the Android APK itself (never built; CI workflow untested on GitHub), Android local notifications/exact alarms, the Electron hub and
mini window inside a real Windows app (firewall prompt, always-on-top), the Windows `tar`/PowerShell unpack steps in `ensure-electron.js`, the small Rust change in
`npm-console-tauri/src-tauri/src/main.rs` (response headers in `net_fetch`; no Rust toolchain was available), WebDAV against a real server.

## Build limits of the environment this was made in
No APK could be built there: dl.google.com, Google Maven, Gradle and Maven Central are unreachable, so the Android build only exists as a project + the GitHub Actions workflow. The Windows installer
could not be built either (Wine crashes there). Anyone with normal internet access can build both: see `npm-console-android/README.md` and the section above.

## Ideas to improve (not done)
1. Split `index.html` into modules and add a tiny build step; generate the three per-build index.html files from one template (removes the manual-copy risk).
2. Sync evidence files (needs a file-capable server), and the archive list.
3. Time-log sync is last-writer-wins per task; make it per-device components so concurrent additions add up.
4. Android: native home-screen widget, background sync, a share/save dialog for exports and printing.
5. More tests around `index.html` logic (it has none); accessibility pass (focus order, ARIA on custom controls, contrast in each theme).
6. Row-level column delete/reorder sync; renumbering also fixes "Blocked By" references.
7. Native dialogs are gone: never call `prompt()`, `confirm()` or `alert()` (Electron throws on prompt(), and its native alert/confirm popups can leave the window unable to take keyboard input on Windows). Use `await askText(msg, default, {title,type,placeholder})`, `await askConfirm(msg, {title,okLabel})` (returns true/false) and `notify(msg)` (non-blocking). All are defined in `index.html` and exposed on `window` for the shared scripts. The functions that call `askConfirm` must be `async`.

## Suggested instruction for the next Claude
"Read HANDOFF.md, README.md, SYNC.md and POMODORO.md. Edit only `npm-progress-pwa/` (plus the shell folders when a task needs it), run `node tools/sync-shared.js` after
every change, keep `index.html` consistent across the three builds, and run the relevant tests from `tests/` before handing back. Say clearly what you could not test."
