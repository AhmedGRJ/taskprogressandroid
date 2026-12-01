# Pomodoro focus timer

Start it from anywhere: the 🍅 chip at the end of the tab bar, the 🍅 badge next to any task in the Board table, right-click a task
(or a planner block) > "Start focus session", `Alt+P`, or the console: `/pomo start`.

## What happens during a session
- **Focus, short break, long break** with your own lengths (default 25 / 5 / 15, a long break after 4 sessions). Breaks can start by themselves or wait for you.
- **The timer is based on clock time**, not on counting ticks: it stays correct after a reload, when the PC sleeps and when the tab is hidden.
- **Pause and resume**, `+5 min`, finish early (counts, with the real minutes), stop (a session of at least a minute is kept as "interrupted").
  Strict mode removes pausing during focus.
- **Floating timer** (ring, time, task, buttons): drag it anywhere, collapse it to a pill. It shows while a session is active, always, or never (Settings > This device).
- **Window title and chip** show the countdown, so you can see it from another tab or the taskbar.
- **Alerts** at the end of every phase: banner, one of five synthesised tones with volume, vibration on the phone, system notification.
  A warning comes before a meeting (default 5 minutes). Click the notification to open the app.

## Linked to your tasks
- Pick a task for the session (or let it choose: what the planner has for now, the most urgent open task, or none).
- **Time:** focus minutes are added to the task's time total next to the stopwatch (starting a focus session stops a running stopwatch so nothing is counted twice).
- **Status:** a "Not Started" task moves to "In Progress" when a session starts (can be switched off).
- **Estimates:** give a task an estimate in pomodoros (right-click > Focus estimate, or `/pomo est 4 task`). The badge shows done/estimate (🍅 3/5).
  The planner reserves estimate x session length for it, and, if you turn it on, Progress % follows finished pomodoros (never goes down, stops at 95%).
- **Per-task lengths:** a task can have its own focus and break length (Focus panel > Timer > This task).
- **Meetings:** a session is shortened to end one minute before your next planner meeting (if at least 5 minutes remain), so you never run into a call.
- **Focus Mode:** optionally switches the dashboard's Focus Mode on while you focus.

## Panel (click the chip)
Timer (ring, task picker, estimate and lengths, next meeting), Stats (today, 7 days, streak, best day, where the time went per task),
History (delete or annotate sessions), Settings (every option above, the tone with a Test button, notification permission).

## Report (hours per topic, project or task, per week)
The **Report** tab of the panel adds up your focus time. Choose to group by Topic, Project or Task and a period from 4 weeks to everything: you get the total, the average per week, a bar per week and a table with one column per week. **Export CSV** saves every week and group (one row per week and group, hours with two decimals) for a timesheet. Only finished or interrupted focus sessions count, not breaks.

## Console
`/pomo` status, `/pomo start [task # or words]`, `pause`, `resume`, `skip` (finish), `stop`, `break`, `stats`, `settings`,
`focus 50`, `short 10`, `long 20` (set lengths), `est 4 [task]`.

## On each device
- **Windows app:** taskbar icon shows the progress and flashes when a phase ends, the tray tooltip shows the time, and "Pop out mini timer"
  (Settings tab of the panel) opens an always-on-top mini window with the ring and buttons. It stays when the main window is hidden in the tray.
- **Android app:** the end of each phase is scheduled with the system, so the alert comes even with the app closed or the phone asleep, and an
  ongoing notification shows what is running. Allow notifications when asked. A home-screen widget is not included.
- **Web app / Tauri:** banner, sound and window title always work. System notifications need the browser's permission (the Tauri window may not offer them).

## Sync
Settings, history, per-task estimates and the running timer sync through Sync (see SYNC.md). Start on the PC and the phone shows the same
countdown and rings at the same moment (switch "Stay quiet for sessions started on another device" on the phone if you do not want both to ring).
Session ids are derived from the start time, so two devices finishing the same session log it once. The task stopwatch totals now sync too;
if two devices add time to the same task while apart, the later one wins.
