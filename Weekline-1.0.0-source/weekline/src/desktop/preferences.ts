import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Rectangle } from 'electron'
import type { ShellState } from '../shared/model'

export type Mode = 'main' | 'expanded' | 'compact'
export interface Placement extends Rectangle {
  display: number
  dock?: 'left' | 'right'
}
export interface Preferences extends ShellState {
  windows: Partial<Record<Mode, Placement>>
  maximized: boolean
  explainedTray: boolean
}
export const sizes = {
  main: { width: 1330, height: 865, minWidth: 840, minHeight: 560 },
  expanded: { width: 370, height: 675, minWidth: 320, minHeight: 430 },
  compact: { width: 330, height: 300, minWidth: 300, minHeight: 210 },
}

export function readPreferences(path: string): Preferences {
  const result: Preferences = {
    widget: false,
    pinned: true,
    compact: false,
    startup: false,
    startupWidget: false,
    tray: true,
    windows: {},
    maximized: false,
    explainedTray: false,
  }
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    for (const key of [
      'widget',
      'pinned',
      'compact',
      'startup',
      'startupWidget',
      'tray',
      'maximized',
      'explainedTray',
    ] as const) {
      if (typeof raw?.[key] === 'boolean') result[key] = raw[key]
    }
    for (const mode of ['main', 'expanded', 'compact'] as const) {
      const saved = raw?.windows?.[mode]
      if (
        saved &&
        [saved.x, saved.y, saved.width, saved.height, saved.display].every(Number.isSafeInteger)
      ) {
        const { x, y, width, height, display, dock } = saved
        result.windows[mode] = { x, y, width, height, display }
        if (mode !== 'main' && (dock === 'left' || dock === 'right')) result.windows[mode].dock = dock
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('Ignoring invalid window settings.', error)
  }
  return result
}

/** Only ephemeral window preferences and the XDG startup entry go through here. */
export function replaceFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID()
  try {
    writeFileSync(temp, content, { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

/** Desktop Entry Exec fields are parsed twice. Never pass the command through a shell. */
export function startupEntry(argv: string[]): string {
  const command = argv
    .map((arg) => {
      if (/[\x00-\x1f]/.test(arg)) throw new Error('Cannot register this executable path at login.')
      const quoted = arg.replace(/["$`\\]/g, '\\$&').replace(/%/g, '%%')
      return '"' + quoted.replace(/\\/g, '\\\\') + '"'
    })
    .join(' ')
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Weekline',
    'Exec=' + command,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}

/** Work areas and window bounds are both logical pixels. Never apply another DPI factor. */
export function fit(
  mode: Mode,
  area: Rectangle,
  saved?: Rectangle & Pick<Placement, 'dock'>,
): Rectangle {
  const size = sizes[mode]
  const width = Math.min(area.width, Math.max(size.minWidth, saved?.width ?? size.width))
  const height = Math.min(area.height, Math.max(size.minHeight, saved?.height ?? size.height))
  const right = area.x + area.width - width
  const bottom = area.y + area.height - height
  const x =
    saved?.dock === 'right'
      ? right
      : saved?.dock === 'left'
        ? area.x
        : (saved?.x ?? (mode === 'main' ? Math.round((area.x + right) / 2) : right))
  const y = saved?.y ?? (mode === 'main' ? Math.round((area.y + bottom) / 2) : area.y + 24)
  return {
    x: Math.max(area.x, Math.min(right, x)),
    y: Math.max(area.y, Math.min(bottom, y)),
    width,
    height,
  }
}
