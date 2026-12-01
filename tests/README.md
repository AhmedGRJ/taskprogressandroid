# Tests

    node tests/sync-test.js     merge engine + relay + encryption + file/WebDAV transport (no dependencies)
    node tests/hub-test.js      the Windows app's embedded hub and shared-file handlers (stubs Electron)
    node tests/e2e.js           two real browsers syncing through a relay (needs: npm i playwright, a relay on :8083
                                and the web app on :8082, see the comments at the top of the file)
    node tests/desk-ui.js       the hub / shared-file parts of the Sync dialog with a mocked desktop bridge (needs playwright, web app on :8082)
    node tests/pomo-desktop-test.js   the Windows app's mini timer window, taskbar progress and command relay (stubs Electron)
    node tests/pomo-e2e.js        the Pomodoro timer in a real browser with a fake clock: pause/resume, breaks, long break,
                                  task time and progress, meetings, reload, panel, widget, two-device sync (about 4 minutes;
                                  needs playwright, the web app on :8082 and a relay on :8083)
    node tests/pomo-sync-e2e.js   only the two-device part of the above (about 30 seconds)
