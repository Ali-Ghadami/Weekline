import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  powerMonitor,
  screen,
  session,
  Tray,
} from 'electron'
import type { IpcMainInvokeEvent, Rectangle } from 'electron'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from './client'
import { fit, readPreferences, replaceFile, sizes, startupEntry } from './preferences'
import type { Mode } from './preferences'
import type { Command, ShellAction, ShellState } from '../shared/model'

// XWayland permits global positioning and the "above" hint on most Linux desktops.
// Respect explicit platform selection, including a user's native Wayland preference.
if (!app.commandLine.hasSwitch('ozone-platform') && process.env.DISPLAY) {
  app.commandLine.appendSwitch('ozone-platform', 'x11')
}
app.setName('Weekline')
app.setDesktopName('weekline.desktop')
const isolated = process.env.WEEKLINE_DATA_DIR
if (isolated && !isAbsolute(isolated)) throw new Error('WEEKLINE_DATA_DIR must be an absolute path.')
const profile = isolated || join(app.getPath('appData'), 'weekline')
mkdirSync(profile, { recursive: true, mode: 0o700 })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
const settingsFile = join(profile, 'windows.json')
const loginFile = join(isolated || app.getPath('appData'), 'autostart', 'weekline.desktop')
const icon = join(__dirname, 'icon.png')
const page = pathToFileURL(join(__dirname, 'index.html')).href
const widgetPage = page + '?widget=1'

let state: ReturnType<typeof readPreferences>
let client: Client
let main: BrowserWindow | undefined
let widget: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let drained = false

function save() {
  try {
    replaceFile(settingsFile, JSON.stringify(state))
  } catch (error) {
    console.error('Could not save window settings.', error)
  }
}

function changed() {
  for (const win of [main, widget]) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('changed')
  }
}

function setStartup(enabled: boolean, widgetOnly: boolean) {
  if (enabled) {
    const args = app.isPackaged
      ? [process.env.APPIMAGE || process.execPath]
      : [process.execPath, app.getAppPath()]
    if (widgetOnly) args.push('--widget')
    replaceFile(loginFile, startupEntry(args))
  } else if (state.startup) {
    rmSync(loginFile, { force: true })
  }
  state.startup = enabled
  state.startupWidget = widgetOnly
}

function widgetMode(): Mode {
  return state.compact ? 'compact' : 'expanded'
}

function remember(win: BrowserWindow) {
  if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return
  if (win === main) state.maximized = win.isMaximized()
  if (win.isMaximized()) return
  const bounds = win.getBounds()
  const mode = win === main ? 'main' : widgetMode()
  const { id, workArea } = screen.getDisplayMatching(bounds)
  state.windows[mode] = { ...bounds, display: id }
  if (win === widget) {
    if (bounds.x === workArea.x) state.windows[mode].dock = 'left'
    else if (bounds.x + bounds.width === workArea.x + workArea.width) state.windows[mode].dock = 'right'
  }
}

function applyBounds(win: BrowserWindow, mode: Mode, area: Rectangle, bounds: Rectangle) {
  const min = sizes[mode]
  win.setMinimumSize(Math.min(min.minWidth, area.width), Math.min(min.minHeight, area.height))
  const before = win.getBounds()
  if (
    bounds.width !== before.width ||
    bounds.height !== before.height ||
    before.x !== bounds.x ||
    before.y !== bounds.y
  )
    win.setBounds(bounds)
}

// Snap only after movement has settled. Dragging over another display must be possible.
function positionWidget(edge?: 'left' | 'right', changeSize = false) {
  if (!widget || widget.isDestroyed() || widget.isMinimized()) return
  const old = widget.getBounds()
  const area = screen.getDisplayMatching(old).workArea
  const mode = widgetMode()
  const desired = changeSize ? (state.windows[mode] ?? sizes[mode]) : old
  const next = fit(mode, area, { width: desired.width, height: desired.height, x: old.x, y: old.y })
  const right = area.x + area.width
  if (edge === 'left' || (!edge && old.x <= area.x + 14)) next.x = area.x
  else if (edge === 'right' || old.x + old.width >= right - 14) next.x = right - next.width
  applyBounds(widget, mode, area, next)
  remember(widget)
}

function checkDisplays() {
  if (
    main &&
    !main.isDestroyed() &&
    !main.isMaximized() &&
    !main.isMinimized() &&
    !main.isFullScreen()
  ) {
    const old = main.getBounds()
    const area = screen.getDisplayMatching(old).workArea
    applyBounds(main, 'main', area, fit('main', area, old))
    remember(main)
  }
  positionWidget(state.windows[widgetMode()]?.dock)
  save()
}

function hide(win: BrowserWindow) {
  remember(win)
  win.hide()
  if (win === widget) state.widget = false
  if (!main?.isVisible() && !widget?.isVisible()) {
    if (!state.tray) setImmediate(() => app.quit())
    else if (!state.explainedTray && Notification.isSupported()) {
      new Notification({
        title: 'Weekline is still running',
        icon,
        body: 'Reopen Weekline from your app launcher or tray. Change close behavior in Settings.',
      }).show()
      state.explainedTray = true
    }
  }
  save()
  changed()
}

function createWindow(mode: Mode) {
  const small = mode !== 'main'
  const maximizeOnShow = !small && state.maximized
  const saved = state.windows[mode]
  const display =
    screen.getAllDisplays().find((item) => item.id === saved?.display) ?? screen.getPrimaryDisplay()
  const area = display.workArea
  const bounds = fit(mode, area, saved)
  const win = new BrowserWindow({
    ...bounds,
    minWidth: Math.min(sizes[mode].minWidth, area.width),
    minHeight: Math.min(sizes[mode].minHeight, area.height),
    title: small ? 'Weekline widget' : 'Weekline',
    icon,
    show: false,
    frame: !small,
    maximizable: !small,
    fullscreenable: !small,
    autoHideMenuBar: true,
    alwaysOnTop: small && state.pinned,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#18191e' : '#fafafa',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  win.on('page-title-updated', (event) => event.preventDefault())

  let pending: NodeJS.Timeout | undefined
  function moved() {
    clearTimeout(pending)
    pending = setTimeout(() => {
      if (quitting || win.isDestroyed()) return
      if (small) positionWidget()
      else remember(win)
      save()
    }, 250)
  }
  win.on('move', moved)
  win.on('resize', moved)
  win.on('maximize', moved)
  win.on('unmaximize', moved)
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      hide(win)
    }
  })
  win.on('closed', () => {
    clearTimeout(pending)
    if (small) widget = undefined
    else main = undefined
  })
  win.once('ready-to-show', () => {
    if (quitting || (small && !state.widget)) return
    if (maximizeOnShow) win.maximize()
    win.show()
  })
  win.loadURL(small ? widgetPage : page).catch((error) => {
    if (!win.isDestroyed() && !quitting) {
      dialog.showErrorBox('Could not open Weekline', error.message)
      app.quit()
    }
  })
  return win
}

function showWindow(small: boolean) {
  if (quitting) return
  let win = small ? widget : main
  if (small) state.widget = true
  if (!win) {
    win = createWindow(small ? widgetMode() : 'main')
    if (small) widget = win
    else main = win
  } else {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}

function updateTray() {
  if (!state.tray) {
    tray?.destroy()
    tray = undefined
    return
  }
  if (!tray) {
    try {
      tray = new Tray(icon)
    } catch (error) {
      console.warn('Tray unavailable. Reopen from the app launcher.', error)
      state.tray = false
      return
    }
    tray.setToolTip('Weekline')
    tray.on('click', () => showWindow(false))
  }
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Weekline', click: () => showWindow(false) },
      { label: 'Show widget', click: () => shell('openWidget') },
      {
        label: 'Always on top',
        type: 'checkbox',
        checked: state.pinned,
        click: () => shell('togglePin'),
      },
      {
        label: 'Compact widget',
        type: 'checkbox',
        checked: state.compact,
        click: () => shell('toggleCompact'),
      },
      { type: 'separator' },
      { label: 'Quit Weekline', click: () => app.quit() },
    ]),
  )
}

function shell(action?: ShellAction): ShellState {
  switch (action) {
    case undefined:
      break
    case 'openMain':
      showWindow(false)
      break
    case 'openWidget':
      showWindow(true)
      break
    case 'hideWidget':
      if (widget) hide(widget)
      break
    case 'togglePin':
      state.pinned = !state.pinned
      widget?.setAlwaysOnTop(state.pinned)
      break
    case 'toggleCompact':
      if (widget) remember(widget)
      state.compact = !state.compact
      positionWidget(undefined, true)
      break
    case 'dockLeft':
    case 'dockRight':
      showWindow(true)
      positionWidget(action === 'dockLeft' ? 'left' : 'right')
      break
    case 'toggleStartup':
      setStartup(!state.startup, state.startupWidget)
      break
    case 'toggleStartupWidget':
      setStartup(state.startup, !state.startupWidget)
      break
    case 'toggleTray':
      state.tray = !state.tray
      break
    case 'quit':
      setImmediate(() => app.quit())
      break
    default:
      throw new Error('Unknown window action.')
  }
  if (action && action !== 'hideWidget') {
    if (action === 'toggleTray' || action === 'togglePin' || action === 'toggleCompact') updateTray()
    save()
    changed()
  }
  const { widget: visible, pinned, compact, startup, startupWidget, tray: enabled } = state
  return { widget: visible, pinned, compact, startup, startupWidget, tray: enabled }
}

function trusted(event: IpcMainInvokeEvent) {
  const expected =
    event.sender === main?.webContents
      ? page
      : event.sender === widget?.webContents
        ? widgetPage
        : undefined
  if (
    quitting ||
    !expected ||
    event.senderFrame !== event.sender.mainFrame ||
    event.senderFrame?.url !== expected
  )
    throw new Error('Window unavailable.')
}

function start() {
  state = readPreferences(settingsFile)
  state.startup = existsSync(loginFile)
  client = new Client(join(profile, 'weekline.sqlite'), changed)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, done) => done({ cancel: true }),
  )
  ipcMain.handle('snapshot', (event, anchor?: string) => {
    trusted(event)
    if (anchor !== undefined && (typeof anchor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(anchor))) {
      throw new Error('Invalid week.')
    }
    return client.snapshot(anchor)
  })
  ipcMain.handle('execute', (event, command: Command) => {
    trusted(event)
    if (
      !command ||
      typeof command.type !== 'string' ||
      typeof command.requestId !== 'string' ||
      JSON.stringify(command).length > 128 * 1024
    )
      throw new Error('Invalid command.')
    return client.execute(command)
  })
  ipcMain.handle('shell', (event, action?: ShellAction) => {
    trusted(event)
    return shell(action)
  })

  Menu.setApplicationMenu(null)
  updateTray()
  screen.on('display-added', checkDisplays)
  screen.on('display-removed', checkDisplays)
  screen.on('display-metrics-changed', checkDisplays)
  powerMonitor.on('suspend', save)
  powerMonitor.on('resume', () => {
    checkDisplays()
    changed()
  })
  powerMonitor.on('shutdown', () => app.quit())
  app.on('activate', () => showWindow(false))
  app.on('second-instance', (_event, argv) =>
    shell(argv.includes('--widget') ? 'openWidget' : 'openMain'),
  )
  if (!process.argv.includes('--widget')) showWindow(false)
  if (state.widget || process.argv.includes('--widget')) shell('openWidget')
}

// Give already-submitted transactions a chance to commit before closing the windows.
function shutdown() {
  quitting = true
  if (main) remember(main)
  if (widget) remember(widget)
  save()
  const timeout = setTimeout(() => app.exit(1), 8000)
  client
    .close()
    .catch((error) => console.error('Database shutdown failed.', error))
    .finally(() => {
      clearTimeout(timeout)
      drained = true
      app.quit()
    })
}

if (app.requestSingleInstanceLock()) {
  app.on('before-quit', (event) => {
    if (client && !drained) {
      event.preventDefault()
      if (!quitting) shutdown()
    }
  })
  process.on('SIGTERM', () => app.quit())
  process.on('SIGINT', () => app.quit())
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      dialog.showErrorBox('Weekline could not start', error.message)
      app.quit()
    })
} else {
  app.quit()
}
