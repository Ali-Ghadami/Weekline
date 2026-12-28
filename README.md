# Weekline 1.0.0 for Linux x86-64

Weekline is an offline desktop planner with a separate, editable side widget. The two windows use one SQLite database. This release targets Linux. The original Windows proposal is included for its requirements, diagrams and interaction design.

## Install on Debian or Ubuntu

Save the .deb and run the following command in its directory. APT resolves desktop library dependencies. The package is unsigned.

```sh
sudo apt install ./Weekline_1.0.0_amd64.deb
weekline
```

Open **Weekline** from your application menu or use `weekline --widget` to open the widget directly. Starting Weekline again brings the existing window forward. The package installs under `/opt/weekline`. You can remove the application with `sudo apt remove weekline`. Turn off **Start at login** before removing or moving a copy. Your local plan stays in your profile.

## Portable build

On a compatible glibc-based 64-bit Linux desktop with GTK 3, Chromium runtime libraries and unprivileged user namespaces available, extract the complete directory and run the included executable as your normal desktop user.

```sh
tar -xzf Weekline-1.0.0-linux-x64.tar.gz
cd Weekline-1.0.0-linux-x64
./weekline
```

Keep the executable and its supporting files together. Both distributions include Electron and local fonts. No Node installation or online account is required to run the packages. If your system blocks namespace sandboxing, use the Debian installer on a supported distribution. Keep the Chromium sandbox enabled.

## First session

1. Choose **Create activity**, name it, select a color and set a weekly session target. Use **Add first stage** and **Add mission** in the planner. In **Activities**, every level has its own editing controls. Select a mission title to edit it. Hover or focus an activity or stage to expose its pencil and plus buttons.
2. Drag a mission into the calendar. A drop uses its estimated minutes rounded up to the grid interval. You can also use **Add session**, click a time slot, or navigate slots with the arrow keys and press Enter. In the time form, an end time of 00:00 means the end of the selected day.
3. Drag a block to move it. Use its top or bottom edge to adjust one endpoint. Escape cancels a preview. Open a block to change the date, cancel it, or use **Schedule again** for a separate session. Conflicting bookings are rejected. Adjacent sessions may touch.
4. Use the calendar checkmark to count a session. The checkbox beside the mission in the tree tracks permanent completion separately. A completed mission is still available for practice. Reorder siblings by dragging or by pressing Alt + Up or Down while focused on a row.
5. The arrows move between weeks. Select the displayed date range to jump to a date or use **Today**. The panel button hides or shows the mission list. Go to **Statistics** to inspect week totals, reopen a session, see the last eight periods or review the change history.

The optional **Load an example week** action writes four real activities and sample bookings into an empty planner. Archiving keeps historical records. To explore with a disposable profile instead, fully quit Weekline first and run `WEEKLINE_DATA_DIR="$(mktemp -d)" weekline`. The test directory is independent of your regular profile.

## Widget and desktop

Use **Show widget**. Drag its header to move it, pin or unpin it, or choose **Dock left** or **Dock right** in the options menu. The compact view switches between goals and activities. Selecting a goal opens its sessions. The default close behavior keeps the app available in the tray. Use **Settings → Quit Weekline** to exit fully.

Desktop behavior depends on your Linux session. Weekline prefers X11 or XWayland when available. Native Wayland compositors can limit pinning and positioning. Tray visibility depends on the panel or desktop extension. If there is no tray, reopen Weekline from the launcher and disable **Close to system tray** in Settings. Login startup is optional and uses the XDG autostart directory.

## History and backups

- Weekly totals count each completed, uncancelled session once in the week of its scheduled start. Late completion stays with that week. Moving completed work across weeks prompts for confirmation and transfers the credit while retaining the original completion timestamp.
- The planner takes its time zone from the first launch. It rejects skipped local times and asks which offset to use for repeated times. Weekly boundaries use calendar dates. Changes from Monday to Saturday or back start after the current week, with one shorter transition period.
- A target change applies from the current period onward. Archived branches disappear from the active tree. Weekline lists the outstanding sessions it will cancel before archiving. Past and completed sessions remain in the history. No permanent mission flag resets at rollover.
- Local data lives at `$XDG_CONFIG_HOME/weekline`, typically `~/.config/weekline`. To back up, choose **Quit Weekline**, wait for the process to exit and copy the whole folder, including any SQLite companion files. Restore with Weekline closed. The database is local and unencrypted. Store backups in a private location.

## Build and test from source

Use Node.js 24, npm, GNU tar and dpkg-deb on x86-64 Linux. The dependency installation needs network access to the npm registry and Electron release downloads. The lockfile pins the dependencies. Inter and all program assets are bundled locally.

```sh
npm ci
npm test
npm run build
npm start
```

| Command | Purpose |
| --- | --- |
| `npm run test:ui` | Build and run real Electron workflow, calendar and desktop shell checks in temporary profiles. Requires a desktop display. |
| `xvfb-run -a -s "-screen 0 1600x1080x24" npm run test:ui` | Run those checks with a virtual X11 display and Xauth. |
| `npm run benchmark` | Run 50 commit and snapshot pairs against 10,000 missions and 100,000 sessions. This measures the store only. |
| `npm run package` | Typecheck, build and create the .deb and .tar.gz in release/. |
| `WEEKLINE_EXE=/opt/weekline/weekline node tests/ui.mjs` | Exercise an installed binary. The same variable works with tests/calendar.mjs and tests/shell.mjs. |

## Source map

| Location | Responsibility |
| --- | --- |
| src/shared/model.ts and time.ts | Typed commands, snapshots, date arithmetic and DST resolution |
| src/desktop/main.ts and preferences.ts | Single instance, XDG startup, tray, native windows and monitor placement |
| src/desktop/preload.ts, client.ts and worker.ts | Restricted renderer API, request routing and serialized SQLite access |
| src/desktop/schema.ts and store.ts | Schema, migrations, constraints, change receipts, auditing and mutations |
| src/desktop/weeks.ts and projections.ts | Weekly periods, targets, status, history and trend queries |
| src/ui/app.tsx and context.tsx | Navigation, shared state and cross-window refresh |
| src/ui/tree.tsx, Calendar.tsx, editors.tsx and views.tsx | Activity tree, calendar input, dialogs, widget, statistics and settings |
| scripts/ | esbuild bundles and Linux packaging |
| tests/ | Unit, integration, recovery, UI and performance checks |

The release has no update service. A new installer or archive is required for an upgrade. Third-party notices ship beside the executable.
