export type Kind = 'activity' | 'stage' | 'mission'
export interface Base {
  id: string
  title: string
  description: string
  version: number
  createdAt: number
}
export interface Mission extends Base {
  estimate: number | null
  priority: 'low' | 'medium' | 'high' | null
  completedAt: number | null
}
export interface Stage extends Base {
  missions: Mission[]
}
export interface Activity extends Base {
  color: string
  target: number
  stages: Stage[]
}
export interface Slot {
  date: string
  start: number
  end: number // ISO local date, minutes 0..1440
  startFold?: 'earlier' | 'later'
  endFold?: 'earlier' | 'later'
}
export interface Session extends Slot {
  id: string
  version: number
  missionId: string
  activityId: string
  stageId: string
  title: string
  activityTitle: string
  color: string
  completedAt: number | null
  status: 'planned' | 'completed' | 'missed'
  duration: number
}
export interface Weekly {
  activityId: string
  title: string
  color: string
  target: number
  planned: number
  completed: number
  missed: number
}
export interface Settings {
  version: number
  theme: 'system' | 'light' | 'dark'
  interval: 15 | 30 | 60
  fromHour: number
  toHour: number
  firstDay: 1 | 6
  zone: string
  autoAdvance: boolean
}
export interface Snapshot {
  canLoadExample?: boolean
  revision: number
  today: string
  nowMinute: number
  start: string
  end: string // inclusive start, EXCLUSIVE end
  settings: Settings
  activities: Activity[]
  sessions: Session[]
  weekly: Weekly[]
  history?: { at: number; action: string; title: string; before: string; after: string }[]
  trend: { start: string; completed: number; missed: number; planned: number }[]
}
export interface NodeFields {
  title: string
  description: string
  color?: string
  target?: number
  estimate?: number | null
  priority?: Mission['priority']
}
export type Action =
  | { type: 'create'; kind: Kind; parentId?: string; fields: NodeFields }
  | { type: 'edit'; kind: Kind; id: string; version: number; fields: NodeFields }
  | {
      type: 'archive'
      kind: Kind
      id: string
      version: number
      confirm: boolean
      reviewedRevision?: number
    }
  | { type: 'reorder'; kind: Kind; id: string; version: number; index: number }
  | { type: 'missionDone' | 'sessionDone'; id: string; version: number; done: boolean }
  | { type: 'schedule'; missionId: string; slot: Slot }
  | { type: 'move'; id: string; version: number; slot: Slot; confirm?: boolean }
  | { type: 'cancel'; id: string; version: number }
  | { type: 'settings'; settings: Settings }
  | { type: 'preferences'; patch: Partial<Omit<Settings, 'zone' | 'version'>> }
  | { type: 'example' }
export type Command = Action & { requestId: string }
export type ShellAction =
  | 'openMain'
  | 'openWidget'
  | 'hideWidget'
  | 'togglePin'
  | 'toggleCompact'
  | 'dockLeft'
  | 'dockRight'
  | 'toggleStartup'
  | 'toggleStartupWidget'
  | 'toggleTray'
  | 'quit'
export interface ShellState {
  widget: boolean
  pinned: boolean
  compact: boolean
  startup: boolean
  startupWidget: boolean
  tray: boolean
}
export interface Bridge {
  snapshot(anchor?: string): Promise<Snapshot>
  execute(command: Command): Promise<void>
  shell(action?: ShellAction): Promise<ShellState>
  subscribe(cb: () => void): () => void
}
