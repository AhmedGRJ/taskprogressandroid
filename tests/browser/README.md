# Browser tests (Playwright, Python)

These drive the real web app in Chromium. They need Python with Playwright:

    pip install playwright
    playwright install chromium

Run one from the `npm-progress-pwa` folder (each test starts its own `server.py` on port 8082):

    cd npm-progress-pwa
    python ../tests/browser/row-moves-and-pomodoro-report.py

| File | What it checks |
|---|---|
| `dialogs.py` | in-app confirm/notice dialogs, no native dialog ever opens, typing works afterwards |
| `send-to-boss.py` | Send to Boss with `prompt()` forced to throw (as in Electron) |
| `prompt-replacements.py` | add column, quarterly goal, save view, new task from template |
| `search-everything.py` | Ctrl+K searches tasks, notes, evidence names and jumps to the row |
| `password-lock-and-backup.py` | password lock, wrong password, lock on reload, encrypted backup and restore |
| `syncthing-tab.py` | Syncthing folder mode in the sync dialog, encrypted own file written |
| `row-moves-and-pomodoro-report.py` | move to first/last (buttons, bulk, Ctrl+Alt+arrows, right-click) and the Pomodoro time report with CSV |
| `daily-page-carry-over-data.py` | planner data behind the "carried over from yesterday" block |

The plain Node tests (`node tests/sync-test.js`, `hub-test.js`, `pomo-desktop-test.js`) need nothing installed.
