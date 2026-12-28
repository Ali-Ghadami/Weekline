import { useEffect, useRef, useState, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AlarmClock,
  CalendarDays,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  Layers3,
  PanelLeft,
  PanelRightOpen,
  Plus,
  Settings2,
  Sparkles,
  Check,
  ArrowRight,
} from 'lucide-react'
import type { Action, Session, ShellAction, ShellState, Slot, Snapshot } from '../shared/model'
import { addDays } from '../shared/time'
import { Context, Dialog, IconButton, rangeLabel, type Editor, usePlan } from './context'
import { Editors } from './editors'
import { Activities, Tree, Goals } from './tree'
import { Widget, Statistics, Settings } from './views'
import { Calendar } from './Calendar'
import './app.css'
const api = window.weekline
const widget = new URLSearchParams(location.search).has('widget')
const pages = [
  ['Planner', CalendarDays],
  ['Activities', Layers3],
  ['Statistics', ChartNoAxesColumn],
  ['Settings', Settings2],
] as const
type Page = (typeof pages)[number][0]

function App() {
  const [data, setData] = useState<Snapshot>(),
    [shell, setShell] = useState<ShellState>()
  const [error, setError] = useState(''),
    [loadError, fail] = useState(''),
    [editor, edit] = useState<Editor | null>(null)
  const [confirm, ask] = useState<{ body: string; archive: boolean; resolve: (v: boolean) => void }>()
  const [page, setPage] = useState<Page>('Planner')
  const anchor = useRef<string | undefined>(undefined),
    serial = useRef(0),
    timer = useRef<number>(0)
  const tell = useCallback((text: string) => {
    setError(text)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setError(''), 6200)
  }, [])
  const refresh = useCallback(async () => {
    const request = ++serial.current
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    if (request !== serial.current) return
    try {
      const [snapshot, s] = await Promise.all([api.snapshot(anchor.current), api.shell()])
      if (request !== serial.current) return
      if (!anchor.current && !snapshot.settings.autoAdvance && !widget) anchor.current = snapshot.start
      setData(snapshot)
      setShell(s)
      fail('')
    } catch (e) {
      fail(message(e))
      tell(message(e))
    }
  }, [])
  function go(date?: string) {
    anchor.current = date
    refresh()
  }
  useEffect(() => {
    refresh()
    const off = api.subscribe(refresh)
    const t = setInterval(() => {
      if (!document.hidden) refresh()
    }, 20000)
    window.addEventListener('focus', refresh)
    return () => {
      off()
      clearInterval(t)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)')
    function theme() {
      const p = data?.settings.theme
      document.documentElement.dataset.theme = p === 'system' || !p ? (m.matches ? 'dark' : 'light') : p
    }
    theme()
    m.addEventListener('change', theme)
    return () => m.removeEventListener('change', theme)
  }, [data?.settings.theme])
  async function desktop(action: ShellAction) {
    try {
      setShell(await api.shell(action))
    } catch (e) {
      tell(message(e))
    }
  }
  async function submit(action: Action): Promise<boolean> {
    try {
      await api.execute({ ...action, requestId: crypto.randomUUID() })
      if (action.type === 'preferences' && action.patch.autoAdvance && !data?.settings.autoAdvance)
        anchor.current = undefined
      await refresh()
      return true
    } catch (e) {
      const text = message(e)
      if (
        text.includes('CONFIRM:') &&
        (action.type === 'archive' || action.type === 'move') &&
        !action.confirm
      ) {
        const agreed = await new Promise<boolean>((resolve) =>
          ask({
            body: text.split('CONFIRM:').pop()!.trim(),
            archive: action.type === 'archive',
            resolve,
          }),
        )
        if (agreed)
          return submit(
            action.type === 'archive'
              ? { ...action, confirm: true, reviewedRevision: data?.revision }
              : { ...action, confirm: true },
          )
      } else tell(text)
      return false
    }
  }
  function resolve(value: boolean) {
    confirm?.resolve(value)
    ask(undefined)
  }
  if (!data || !shell)
    return (
      <div className="center stack">
        <img src="icon.png" width="42" alt="Weekline" />
        {loadError || 'Opening your week…'}
        {loadError && (
          <button className="btn" onClick={refresh}>
            Retry
          </button>
        )}
      </div>
    )
  return (
    <Context.Provider value={{ data, shell, desktop, submit, edit, go, widget, tell }}>
      {widget ? (
        <Widget />
      ) : (
        <div className="app">
          <header className="top">
            <div className="wordmark">
              <img src="icon.png" width="32" alt="" /> Weekline
            </div>
            <nav>
              {pages.map(([name, Icon]) => (
                <button
                  key={name}
                  onClick={() => setPage(name)}
                  aria-current={page === name ? 'page' : undefined}
                >
                  <Icon />
                  {name}
                </button>
              ))}
            </nav>
            <button
              className="btn widget-toggle"
              onClick={() => desktop(shell.widget ? 'hideWidget' : 'openWidget')}
            >
              <PanelRightOpen />
              {shell.widget ? 'Hide' : 'Show'} widget
            </button>
          </header>
          <main>
            {page === 'Planner' ? (
              <Planner />
            ) : page === 'Activities' ? (
              <Activities />
            ) : page === 'Settings' ? (
              <Settings />
            ) : (
              <>
                <WeekBar stats />
                <Statistics />
              </>
            )}
          </main>
        </div>
      )}
      {editor && <Editors key={editor.type} editor={editor} />}
      {confirm && (
        <Dialog
          title={confirm.archive ? 'Archive item?' : 'Move completed session?'}
          close={() => resolve(false)}
        >
          <p>{confirm.body}</p>
          <div className="actions">
            <button className="btn" onClick={() => resolve(false)}>
              Cancel
            </button>
            <button
              className={'btn ' + (confirm.archive ? 'danger' : 'primary')}
              onClick={() => resolve(true)}
            >
              {confirm.archive ? 'Archive' : 'Move session'}
            </button>
          </div>
        </Dialog>
      )}
      {error && <Toast text={error} clear={() => setError('')} />}
    </Context.Provider>
  )
}
function message(e: unknown) {
  return String(e instanceof Error ? e.message : e)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/^Error: /, '')
}
function Toast({ text, clear }: { text: string; clear: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showPopover()
    return () => el.hidePopover()
  }, [text])
  return (
    <button ref={ref} popover="manual" className="toast" onClick={clear} role="alert">
      {text}
    </button>
  )
}
function WeekBar({
  stats = false,
  aside,
  toggle,
}: {
  stats?: boolean
  aside?: boolean
  toggle?: () => void
}) {
  const [jump, setJump] = useState(false)
  const { data, go, edit, submit } = usePlan()
  return (
    <div className="toolbar">
      {toggle && (
        <IconButton
          className="sidebar-toggle"
          label={aside ? 'Hide missions' : 'Show missions'}
          onClick={toggle}
        >
          <PanelLeft />
        </IconButton>
      )}
      <div className="row nav-arrows">
        <IconButton label="Previous week" onClick={() => go(addDays(data.start, -1))}>
          <ChevronLeft />
        </IconButton>
        <IconButton label="Next week" onClick={() => go(data.end)}>
          <ChevronRight />
        </IconButton>
      </div>
      <h1>
        <button className="week-range" title="Go to date" onClick={() => setJump(true)}>
          {rangeLabel(data)}
        </button>
      </h1>
      {jump && (
        <Dialog title="Go to date" close={() => setJump(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              go(String(new FormData(e.currentTarget).get('date')))
              setJump(false)
            }}
          >
            <label>
              Show the week containing
              <input
                data-focus
                required
                type="date"
                min="0002-01-01"
                max="9998-12-31"
                name="date"
                defaultValue={data.start}
              />
            </label>
            <div className="actions">
              <span className="spacer" />
              <button className="btn primary">Show week</button>
            </div>
          </form>
        </Dialog>
      )}
      <button className="btn today" onClick={() => go()}>
        Today
      </button>
      <div className="spacer" />
      {stats ? (
        <span className="muted">Weekly overview</span>
      ) : (
        <>
          <label className="interval">
            <AlarmClock />
            <select
              aria-label="Time interval"
              value={data.settings.interval}
              onChange={(e) =>
                submit({ type: 'preferences', patch: { interval: +e.target.value as 15 | 30 | 60 } })
              }
            >
              {[15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" onClick={() => edit({ type: 'booking' })}>
            <Plus />
            Add session
          </button>
        </>
      )}
    </div>
  )
}
function Planner() {
  const { data, edit, submit } = usePlan()
  const [aside, toggle] = useState(true)
  const blank = !data.activities.length && !data.sessions.length
  function onNew(slot: Slot, missionId?: string) {
    edit({ type: 'booking', slot, missionId })
  }
  function onEdit(session: Session) {
    edit({ type: 'booking', session })
  }
  return (
    <>
      <WeekBar aside={aside} toggle={() => toggle(!aside)} />
      <section className={aside ? 'workspace' : 'workspace wide'}>
        <aside hidden={!aside}>
          <div className="panel tree-panel">
            <Tree />
          </div>
          <div className="panel goals-panel">
            <Goals />
          </div>
        </aside>
        <section className="panel calendar-wrap">
          <Calendar data={data} onNew={onNew} onEdit={onEdit} submit={submit} />
          {blank && <Welcome />}
        </section>
      </section>
    </>
  )
}
export function Welcome() {
  const { edit, submit, data, go } = usePlan()
  return (
    <div className="welcome">
      <div className="sample-art" aria-hidden="true">
        <div className="sample-sheet">
          <div />
          <div />
          <div />
          <div />
          <div />
          <div />
          <div />
          <div />
          <div />
        </div>
        <span>
          <Check size={23} />
        </span>
        <Sparkles />
      </div>
      <h2>Plan your first week</h2>
      <p>Start with an activity, break it into missions, then drag a mission onto your calendar.</p>
      <button className="btn primary" onClick={() => edit({ type: 'node', kind: 'activity' })}>
        <Plus />
        Create activity
      </button>
      {data.canLoadExample && (
        <button
          className="link"
          title="Add four editable activities and their session history to this planner"
          onClick={async () => {
            if (await submit({ type: 'example' })) go()
          }}
        >
          Load an example week <ArrowRight />
        </button>
      )}
      {data.canLoadExample && <small>Example sessions stay in your history.</small>}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
