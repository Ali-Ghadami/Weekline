# Linux release verification

Weekline 1.0.0 targets x86-64 Linux. The initial Windows review in this directory describes the approved architecture and workflow. The platform changed to Linux before implementation. This release uses Electron 45.8.2, React 19.3.1, TypeScript and the Node SQLite driver in an isolated worker. esbuild bundles the code, fonts and assets. GNU tar and dpkg-deb package Electron and the application.

## Platform decisions

- A single application instance handles the regular launcher and the widget shortcut. The renderer is sandboxed and context-isolated, with Node access disabled. Validated IPC requests reach one worker. After each commit, both windows refresh from SQLite. A unique request ID and content fingerprint protect against replay. Every session has its own identity.
- One active hierarchy supplies the tree in either window. Independent completion timestamps belong to missions and scheduled sessions. SQLite derives parent IDs through a view. Session rows retain wall dates, offsets, UTC endpoints and snapshot labels. A change journal records session moves, completions, cancellations and edits.
- The planner shows a scrollable seven-day grid. On smaller screens the panel icon hides the sidebar. Selecting the date range jumps directly to a week. The hierarchy, booking form and goal list share controls with the floating widget.
- Login startup uses an opt-in XDG desktop entry. XWayland is preferred when available for positioning and pinning. Desktop preferences are stored separately from task data. The installer includes an application menu entry, a widget shortcut and icons. Automatic updates and cloud sync are outside this build.

## Checks completed

| Check | Result |
| --- | --- |
| TypeScript and bundling | Passed on Linux with Node 24.22.3 |
| Store, time, progress and desktop preferences | 24 tests passed, including retries, duplicate completion, adjacent bookings, daylight-saving gaps and folds, midnight conflicts, target changes, week transitions, archived data, stale confirmations, disk-full rollback, failed migrations and process termination around commit |
| Planner and widget test | Passed on the extracted Debian application. Created a three-level hierarchy, preserved a draft through a conflicting widget edit, changed completion and goals independently, reordered and archived missions, verified history, changed settings in quick succession and restarted |
| Calendar input test | Passed on the extracted portable application. Exercised native mission drag, movement, both resize handles, keyboard entry, overlap rejection, Escape, completion and a confirmed transfer of weekly credit |
| Desktop shell test | Passed on the extracted Debian application. Checked second-instance routing, widget pin and position state, window restoration, XDG startup entry changes, close behavior and quit |
| Package consistency | Extracted and compared both application directories and checked each application bundle against the build output. Debian desktop file validation and APT dependency simulation passed on Debian 13 |
| Normal launch | Started the extracted portable executable with no special application flags on a virtual X11 display outside the restricted build sandbox. Verified the Weekline window and SQLite file appeared |

The automated Electron suites use Playwright on Xvfb with temporary profiles. The packaged launchers keep Chromium sandboxing enabled. The cloud build sandbox blocks nested namespace creation. On systems with similar restrictions, use the Debian installer with its properly owned sandbox helper. The installer was inspected and simulated without making a system-wide installation.

## Performance sample

One Linux benchmark with 10,000 missions and 100,000 sessions measured 50.9 ms to open the store and read the first snapshot on a warm filesystem. Over 50 session updates followed by a full read, the median was 11.6 ms and the 95th percentile was 17.5 ms. These measurements vary with machine load. They cover SQLite and snapshot construction. They exclude Electron message transport and rendering.

## Remaining environment checks

A full desktop login, visible tray icon, native Wayland compositor behavior, physical multi-monitor changes, accessibility with an actual screen reader, and install, upgrade and removal on a clean machine have not been verified. Cold launch and total idle memory targets remain unverified. The packages are unsigned.
