import { useState, type ReactNode, type DragEvent } from 'react'
import {
  Search,
  Plus,
  ChevronRight,
  Pencil,
  GripVertical,
  Check,
  CalendarPlus,
  Flag,
  FolderOpen,
  Layers3,
} from 'lucide-react'
import type { Kind, Mission, Activity, Stage } from '../shared/model'
import { usePlan, IconButton, progress, type Entry } from './context'

function OrderRow({
  kind,
  item,
  siblings,
  parent = '',
  children,
  className = '',
}: {
  kind: Kind
  item: Entry
  siblings: Entry[]
  parent?: string
  children: ReactNode
  className?: string
}) {
  const { submit } = usePlan()
  const [over, setOver] = useState(false)
  const index = siblings.findIndex((v) => v.id === item.id)
  const key = 'weekline-order/' + kind + '/' + parent
  function begin(e: DragEvent) {
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(key, item.id)
    if (kind === 'mission') {
      e.dataTransfer.setData('text/mission-id', item.id)
      e.dataTransfer.setData('weekline/' + item.id, '')
    }
  }
  function reorder(id: string, at: number) {
    const entry = siblings.find((o) => o.id === id)
    if (!entry || siblings[at]?.id === id || at < 0 || at >= siblings.length) return
    submit({ type: 'reorder', kind, id, version: entry.version, index: at })
  }
  return (
    <div
      draggable
      className={'order ' + className + (over ? ' drop' : '')}
      onDragStart={begin}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(key)) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (e.dataTransfer.types.includes(key)) {
          e.preventDefault()
          reorder(e.dataTransfer.getData(key), index)
        }
      }}
      onKeyDown={(e) => {
        if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
          e.preventDefault()
          reorder(item.id, index + (e.key === 'ArrowUp' ? -1 : 1))
        }
      }}
      title={item.description || item.title}
    >
      {children}
    </div>
  )
}
function Add({ kind, parentId }: { kind: Kind; parentId?: string }) {
  const { edit } = usePlan()
  return (
    <IconButton label={'Add ' + kind} onClick={() => edit({ type: 'node', kind, parentId })}>
      <Plus />
    </IconButton>
  )
}
function Edit({ kind, item }: { kind: Kind; item: Entry }) {
  const { edit } = usePlan()
  return (
    <IconButton label={'Edit ' + item.title} onClick={() => edit({ type: 'node', kind, entry: item })}>
      <Pencil />
    </IconButton>
  )
}
export function BoxCheck({
  label,
  active,
  click,
}: {
  label: string
  active: boolean
  click: () => void
}) {
  return (
    <button
      aria-checked={active}
      role="checkbox"
      className={'boxcheck' + (active ? ' checked' : '')}
      aria-label={label}
      title={label}
      onClick={click}
    >
      {active && <Check size={12} strokeWidth={3} />}
    </button>
  )
}

function MissionRow({ m, stage, details = false }: { m: Mission; stage: Stage; details?: boolean }) {
  const { submit, edit } = usePlan()
  const done = m.completedAt !== null
  return (
    <OrderRow
      item={m}
      kind="mission"
      siblings={stage.missions}
      parent={stage.id}
      className={'mission' + (details ? ' detailed' : '')}
    >
      <GripVertical className="handle" size={14} />
      <BoxCheck
        label={(done ? 'Reopen mission ' : 'Complete mission ') + m.title}
        active={done}
        click={() => submit({ type: 'missionDone', id: m.id, version: m.version, done: !done })}
      />
      <button
        className={'entry-title' + (done ? ' done' : '')}
        onClick={() => edit({ type: 'node', kind: 'mission', entry: m })}
      >
        <span>{m.title}</span>
        {details && m.description && <small>{m.description}</small>}
      </button>
      {m.priority && (
        <Flag
          size={13}
          className={'priority ' + m.priority}
          aria-label={m.priority + ' priority'}
          fill="currentColor"
        />
      )}
      {details && m.estimate && <small>{m.estimate} min</small>}
      <IconButton
        className="quick"
        label={'Schedule ' + m.title}
        onClick={() => edit({ type: 'booking', missionId: m.id })}
      >
        <CalendarPlus />
      </IconButton>
    </OrderRow>
  )
}

export function Tree() {
  const { data, widget, edit } = usePlan()
  const [query, search] = useState(''),
    [fold, change] = useState<Record<string, boolean>>(() => {
      try {
        return JSON.parse(localStorage.getItem('tree-' + widget) ?? '{}') ?? {}
      } catch {
        return {}
      }
    })
  const q = query.toLowerCase().trim()
  const match = (v: Entry) => !q || (v.title + ' ' + v.description).toLowerCase().includes(q)
  const visible = (id: string, first: boolean) => !!q || (fold[id] ?? first)
  const toggle = (id: string, was: boolean) => {
    const next = { ...fold, [id]: !was }
    change(next)
    try {
      localStorage.setItem('tree-' + widget, JSON.stringify(next))
    } catch {}
  }
  const filtered = data.activities.filter(
    (a) => match(a) || a.stages.some((st) => match(st) || st.missions.some(match)),
  )
  return (
    <>
      {!widget && (
        <div className="panel-title">
          <h2>Missions</h2>
          <Add kind="activity" />
        </div>
      )}
      {!widget && (
        <label className="search">
          <Search />
          <input
            placeholder="Find a mission"
            aria-label="Find a mission"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      <div className="tree-scroll">
        {!filtered.length && (
          <p className="subtle">
            {q ? 'No matching missions.' : 'Add an activity to organize your missions.'}
          </p>
        )}
        {filtered.map((a, i) => {
          const open = visible(a.id, i === 0)
          const { n, total, done } = progress(a)
          return (
            <div className="tree-branch" key={a.id}>
              <OrderRow kind="activity" item={a} siblings={data.activities} className="branch activity">
                <button
                  className="tree-toggle"
                  aria-label={a.title}
                  aria-expanded={open}
                  onClick={() => toggle(a.id, open)}
                >
                  <ChevronRight />
                  <span className="dot" style={{ background: a.color }} />
                  <span>{a.title}</span>
                </button>
                <small className="ratio">
                  {done ? <Check size={14} color="var(--green)" /> : n + '/' + total}
                </small>
                <div className="row-tools">
                  <Edit kind="activity" item={a} />
                  <Add kind="stage" parentId={a.id} />
                </div>
              </OrderRow>
              {open && (
                <div className="stages">
                  {!a.stages.length && (
                    <button
                      className="link"
                      onClick={() => edit({ type: 'node', kind: 'stage', parentId: a.id })}
                    >
                      <Plus />
                      Add first stage
                    </button>
                  )}
                  {a.stages
                    .filter((s) => match(a) || match(s) || s.missions.some(match))
                    .map((s, si) => {
                      const expanded = visible(s.id, si === 0),
                        stats = progress(s)
                      return (
                        <div key={s.id}>
                          <OrderRow
                            kind="stage"
                            parent={a.id}
                            siblings={a.stages}
                            item={s}
                            className="branch stage"
                          >
                            <button
                              className="tree-toggle"
                              aria-label={s.title}
                              aria-expanded={expanded}
                              onClick={() => toggle(s.id, expanded)}
                            >
                              <ChevronRight />
                              <span>{s.title}</span>
                            </button>
                            <small className="ratio">
                              {stats.done ? (
                                <Check size={14} color="var(--green)" />
                              ) : (
                                stats.n + '/' + stats.total
                              )}
                            </small>
                            <div className="row-tools">
                              <Edit kind="stage" item={s} />
                              <Add kind="mission" parentId={s.id} />
                            </div>
                          </OrderRow>
                          {expanded && (
                            <>
                              {!s.missions.length && (
                                <button
                                  className="link indent"
                                  onClick={() => edit({ type: 'node', kind: 'mission', parentId: s.id })}
                                >
                                  <Plus />
                                  Add mission
                                </button>
                              )}
                              {s.missions
                                .filter((m) => match(a) || match(s) || match(m))
                                .map((m) => (
                                  <MissionRow key={m.id} m={m} stage={s} />
                                ))}
                            </>
                          )}
                        </div>
                      )
                    })}
                </div>
              )}
            </div>
          )
        })}
        {(!widget || !data.activities.length) && (
          <button className="link add-tree" onClick={() => edit({ type: 'node', kind: 'activity' })}>
            <Plus />
            Add activity
          </button>
        )}
      </div>
      {!widget && !!data.activities.length && (
        <div className="tip">
          <GripVertical size={14} /> Drag a mission to the calendar
        </div>
      )}
    </>
  )
}
export function Goals({ title = true }: { title?: boolean }) {
  const { data, edit } = usePlan()
  return (
    <>
      {title && (
        <div className="panel-title">
          <h2>Weekly goals</h2>
          {data.weekly.length > 0 && (
            <small>
              {data.weekly.filter((w) => w.completed >= w.target).length} of {data.weekly.length} met
            </small>
          )}
        </div>
      )}
      <div className="goals-scroll">
        {data.weekly.length === 0 && <p className="subtle">Your session targets will appear here.</p>}
        {data.weekly.map((w) => {
          const done = w.completed >= w.target
          return (
            <button
              key={w.activityId}
              className={'goal' + (done ? ' met' : '')}
              onClick={() => edit({ type: 'week', activityId: w.activityId })}
            >
              <span className="row">
                <i className="dot" style={{ background: w.color }} />
                <span className="truncate">{w.title}</span>
                <b>
                  {done && <Check size={13} />} {w.completed}
                  <em> / {w.target}</em>
                </b>
              </span>
              <span className="track">
                <i
                  style={{
                    width: Math.min(100, (w.completed / w.target) * 100) + '%',
                    background: done ? 'var(--green)' : w.color,
                  }}
                />
              </span>
            </button>
          )
        })}
      </div>
    </>
  )
}
export function Activities() {
  const { data, edit } = usePlan()
  const [id, select] = useState('')
  const a = data.activities.find((a) => a.id === id) ?? data.activities[0]
  const p = a ? progress(a) : null
  return (
    <>
      <div className="toolbar">
        <h1>Activities</h1>
        <div className="spacer" />
        <button className="btn primary" onClick={() => edit({ type: 'node', kind: 'activity' })}>
          <Plus />
          Add activity
        </button>
      </div>
      {!a ? (
        <div className="panel empty">
          <Layers3 size={34} />
          <h2>Organize your first activity</h2>
          <p>Create stages and missions to track long-term progress.</p>
        </div>
      ) : (
        <div className="workspace">
          <div className="panel activity-list">
            <h3>All activities</h3>
            {data.activities.map((v) => {
              const pr = progress(v)
              return (
                <OrderRow key={v.id} kind="activity" item={v} siblings={data.activities}>
                  <button
                    className={'activity-picker' + (v === a ? ' active' : '')}
                    onClick={() => select(v.id)}
                  >
                    <i className="dot" style={{ background: v.color }} />
                    <span>
                      {v.title}
                      <small>
                        {pr.n} of {pr.total} missions complete
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                </OrderRow>
              )
            })}
            <p className="subtle">Drag items to reorder, or use Alt + ↑ / ↓.</p>
          </div>
          <div className="panel details">
            <div className="row">
              <i className="dot large" style={{ background: a.color }} />
              <h1>{a.title}</h1>
              <Edit kind="activity" item={a} />
            </div>
            {a.description && <p>{a.description}</p>}
            <div className="summary">
              <span>{p!.done ? 'Completed' : p!.n + ' / ' + p!.total + ' missions'}</span>
              <span>
                {a.stages.filter((s) => progress(s).done).length} / {a.stages.length} stages
              </span>
              <span>Goal · {a.target} sessions/week</span>
            </div>
            <div className="track">
              <i style={{ width: (p!.n / (p!.total || 1)) * 100 + '%', background: a.color }} />
            </div>
            {!a.stages.length && (
              <div className="empty small">
                <FolderOpen />
                <p>Add a stage to group related missions.</p>
              </div>
            )}
            {a.stages.map((stage) => (
              <StageDetails a={a} stage={stage} key={stage.id} />
            ))}
            <button
              className="btn"
              onClick={() => edit({ type: 'node', kind: 'stage', parentId: a.id })}
            >
              <Plus />
              Add stage
            </button>
          </div>
        </div>
      )}
    </>
  )
}
function StageDetails({ a, stage }: { a: Activity; stage: Stage }) {
  const [open, toggle] = useState(true)
  const { edit } = usePlan()
  const p = progress(stage)
  return (
    <section className="stage-details">
      <OrderRow kind="stage" parent={a.id} item={stage} siblings={a.stages}>
        <button className="tree-toggle" aria-expanded={open} onClick={() => toggle(!open)}>
          <ChevronRight />
          <strong>{stage.title}</strong>
        </button>
        <small>{p.done ? 'Complete' : p.n + ' / ' + p.total}</small>
        <Edit kind="stage" item={stage} />
        <Add kind="mission" parentId={stage.id} />
      </OrderRow>
      {open && (
        <>
          {stage.description && <p>{stage.description}</p>}
          {stage.missions.map((m) => (
            <MissionRow key={m.id} m={m} stage={stage} details />
          ))}
          <button
            className="link"
            onClick={() => edit({ type: 'node', kind: 'mission', parentId: stage.id })}
          >
            <Plus />
            Add mission
          </button>
        </>
      )}
    </section>
  )
}
