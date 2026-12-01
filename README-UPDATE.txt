TASK PROGRESS - UPDATE 2026-12-01
=================================

WHAT IS NEW
- Move rows: buttons on every row (top / bottom), "To top / To bottom" for ticked rows,
  Ctrl+Alt+Up / Down, and the same in the right-click menu.
- Ctrl+K searches everything: tasks, notes, evidence file names, planner events, action log.
- Daily pages: "Carried over from yesterday" block (print option "Carried over").
- Pomodoro > Report tab: hours per topic / project / task and per week, CSV export.
- Password lock (auto-lock, Ctrl+Alt+L) and encrypted backups (.tpbak, AES-256).
- Syncthing sync: Sync devices > "Syncthing folder" (Windows and Android).
- Fix: "prompt() is and will not be supported" in Send to Boss, and the Board table that
  stopped taking typing. All native alert/confirm/prompt popups are now in-app dialogs.

1) WINDOWS (portable folder TaskProgress-win-x64)
   Close Task Progress, then in PowerShell:
       cd <this folder>\windows
       .\Update-TaskProgress.ps1 -Target "D:\Vecchio_D\PYTHON\PyCharmMiscProject\HTML\task-progress-1127\TaskProgress-win-x64"
   (If PowerShell blocks scripts: keep a copy of the old resources\app.asar, then copy
    windows\app.asar over TaskProgress-win-x64\resources\app.asar.)
   Your data stays in %APPDATA%\Task Progress and is not touched.

2) ANDROID
   The APK cannot be built on this side, so the project is included ready to build:
       android\npm-console-android\   (replace your npm-console-android folder with it)
   It now has the Filesystem plugin and the storage permissions needed for Syncthing.
   Build it either way:
     a) GitHub: copy the folder into your repository (keep .github\workflows\build-android-apk.yml),
        push, open Actions > Build Android APK > download the artifact.
     b) Locally (Android Studio + SDK installed):
            cd npm-console-android
            npm install
            npm run apk
   After installing the new APK on the phone:
     Settings > Apps > Task Progress > Permissions > Files and media > "Allow management of all files".
   Without this permission the Syncthing folder mode says "Android blocked the folder".

3) SYNCTHING SETUP (both devices)
   - In Syncthing share one folder, e.g. D:\Sync\TaskProgress on the PC and Sync/TaskProgress on the phone.
     Optional: add the ignore pattern  *.writing
   - Task Progress > Sync devices > Syncthing folder:
       PC: press Choose... and pick the folder.   Phone: type  Sync/TaskProgress
   - Type the SAME sync passphrase on every device, turn automatic sync on, Save & sync now.
   Each device writes only its own file (taskprogress-<device>.tpsync), so Syncthing makes no conflicts.

4) KEEPING YOUR SOURCE TREE IN STEP
   task-progress-complete.zip (separate file) is the full updated source. Unzip it over your
   task-progress-1127 folder so the next rebuild keeps all of this:
       cd npm-console-desktop ; npm run dist:win:zip

NOT TESTED ON REAL HARDWARE
- The Android build, and Syncthing on a real phone (permission flow).
- The new app.asar was run inside a real Electron 31 on Linux (dialogs, typing, row moves, the Syncthing
  folder written to disk, password lock all checked), not yet on your Windows PC.
