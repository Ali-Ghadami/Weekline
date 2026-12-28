import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type {
  Action,
  Activity,
  Kind,
  Mission,
  Session,
  ShellAction,
  ShellState,
  Slot,
  Snapshot,
  Stage,
} from '../shared/model'
import { addDays } from '../shared/time'

export type Entry = Activity | Stage | Mission
export type Editor =
  | { type: 'node'; kind: Kind; parentId?: string; entry?: Entry }
  | { type: 'booking'; session?: Session; slot?: Slot; missionId?: string }
  | { type: 'week'; activityId: string }
  | { type: 'widgetOptions' }
export interface State {
  data: Snapshot
  shell: ShellState
  desktop: (action: ShellAction) => void
  submit: (action: Action) => Promise<boolean>
  edit: (value: Editor | null) => void
  go: (date?: string) => void
  widget: boolean
  tell: (text: string) => void
}
export const Context = createContext<State>(null!)
export const usePlan = () => useContext(Context)
export const allMissions = (a: Activity) => a.stages.flatMap((s) => s.missions)
export function progress(entity: Activity | Stage) {
  const missions = 'stages' in entity ? allMissions(entity) : entity.missions
  const n = missions.filter((m) => m.completedAt !== null).length
  const done =
    !!n &&
    n === missions.length &&
    (!('stages' in entity) || entity.stages.every((s) => s.missions.length))
  return { n, total: missions.length, done }
}
export const shortDate = (
  day: string,
  opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' },
) => new Date(day + 'T12:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
export function rangeLabel({ start, end }: Snapshot) {
  const last = addDays(end, -1)
  const left = shortDate(start, {
    month: 'short',
    day: 'numeric',
    year: start.slice(0, 4) !== last.slice(0, 4) ? 'numeric' : undefined,
  })
  const right = shortDate(last, {
    month: last.slice(0, 7) === start.slice(0, 7) ? undefined : 'short',
    day: 'numeric',
  })
  return left + ' – ' + right + ', ' + last.slice(0, 4)
}
export function IconButton({
  label,
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={'icon ' + className} title={label} aria-label={label} {...props}>
      {children}
    </button>
  )
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target !== ref.current) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.x || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <IconButton label="Close" onClick={close}>
          <X />
        </IconButton>
      </div>
      {children}
    </dialog>
  )
}
