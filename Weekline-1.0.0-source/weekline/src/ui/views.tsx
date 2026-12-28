import { useState, type ReactNode } from 'react'
import {
  Activity,
  CalendarCheck2,
  CalendarClock,
  ChevronDown,
  Clock,
  Expand,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Shrink,
  ArrowUpRight,
  X,
  History,
  Palette,
  CalendarDays,
  Monitor,
  Power,
} from 'lucide-react'
import { usePlan, IconButton, shortDate } from './context'
import { SessionRow } from './editors'
import { Goals, Tree } from './tree'
import { timeLabel } from '../shared/time'
import type { Settings as Preferences } from '../shared/model'

function Fold({ label, children, tools }: { label: string; children: ReactNode; tools?: ReactNode }) {
  const [open, toggle] = useState(true)
  return (
    <section className="fold">
      <div className="row">
        <button aria-expanded={open} className="fold-button" onClick={() => toggle(!open)}>
          <ChevronDown />
          {label}
        </button>
        {tools}
      </div>
      {open && children}
    </section>
  )
}
export function Widget() {
  const { data, shell, desktop, edit } = usePlan()
  const today = data.sessions.filter((s) => s.date === data.today)
  const next =
    today.find((s) => s.status === 'planned') ?? data.sessions.find((s) => s.status === 'planned')
  const [compactShowTree, setShowTree] = useState(false)
  const { compact, pinned } = shell
  return (
    <div className={'widget' + (compact ? ' compact' : '')}>
      <div className="widget-top">
        <img src="icon.png" alt="" width="24" />
        <b>Weekline</b>
        <div className="spacer" />
        <IconButton label="Open planner" onClick={() => desktop('openMain')}>
          <ArrowUpRight />
        </IconButton>
        <IconButton
          className={pinned ? 'on' : ''}
          label={pinned ? 'Unpin widget' : 'Pin widget'}
          onClick={() => desktop('togglePin')}
        >
          {pinned ? <Pin /> : <PinOff />}
        </IconButton>
        <IconButton
          label={compact ? 'Expand widget' : 'Compact mode'}
          onClick={() => desktop('toggleCompact')}
        >
          {compact ? <Expand /> : <Shrink />}
        </IconButton>
        <IconButton label="Widget options" onClick={() => edit({ type: 'widgetOptions' })}>
          <MoreHorizontal />
        </IconButton>
        <IconButton label="Hide widget" onClick={() => desktop('hideWidget')}>
          <X />
        </IconButton>
      </div>
      <div className="widget-content">
        {compact ? (
          <>
            <button className="link" onClick={() => setShowTree(!compactShowTree)}>
              {compactShowTree ? 'Show weekly progress' : 'Show activities'}
              <ChevronDown />
            </button>
            {compactShowTree ? (
              <Tree />
            ) : (
              <>
                <Goals title={false} />
                {next ? (
                  <SessionRow s={next} />
                ) : (
                  <button className="link quick-slot" onClick={() => edit({ type: 'booking' })}>
                    <Plus />
                    Add session
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <Fold
              label="Activities"
              tools={
                <IconButton
                  label="Add activity"
                  onClick={() => edit({ type: 'node', kind: 'activity' })}
                >
                  <Plus />
                </IconButton>
              }
            >
              <Tree />
            </Fold>
            <Fold label="Weekly progress">
              <Goals title={false} />
            </Fold>
            <Fold
              label="Today"
              tools={
                <IconButton label="Add session" onClick={() => edit({ type: 'booking' })}>
                  <Plus />
                </IconButton>
              }
            >
              {today.length ? (
                today.map((s) => <SessionRow key={s.id} s={s} />)
              ) : (
                <p className="subtle">No sessions scheduled today.</p>
              )}
            </Fold>
          </>
        )}
      </div>
    </div>
  )
}

export function Statistics() {
  const { data, go } = usePlan()
  const { sessions, trend } = data
  const count = (k: string) => sessions.filter((s) => s.status === k).length
  const max = Math.max(1, ...trend.map((t) => t.completed + t.planned + t.missed))
  const mins = sessions.filter((s) => s.status === 'completed').reduce((n, s) => n + s.duration, 0)
  const [history, show] = useState(false)
  return (
    <section className="stats scroll">
      <div className="stat-totals">
        {(
          [
            [CalendarCheck2, 'Completed', count('completed'), 'var(--green)'],
            [CalendarClock, 'Planned', count('planned'), 'var(--accent)'],
            [Activity, 'Missed', count('missed'), 'var(--orange)'],
            [Clock, 'Completed time', Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm', 'var(--blue)'],
          ] as const
        ).map(([I, t, n, c]) => (
          <div key={t} className="panel metric">
            <div style={{ color: c }}>
              <I />
            </div>
            <span>
              {t}
              <b>{n}</b>
            </span>
          </div>
        ))}
      </div>
      <div className="stats-grid">
        <div className="panel trend">
          <h2>Session history</h2>
          <p>Select a week to explore it.</p>
          <div className="bars">
            {trend.map((t) => (
              <button
                key={t.start}
                title={
                  shortDate(t.start) +
                  ' · ' +
                  t.completed +
                  ' completed, ' +
                  t.missed +
                  ' missed, ' +
                  t.planned +
                  ' planned'
                }
                onClick={() => go(t.start)}
              >
                <div className="bar-stack">
                  <b>{t.completed + t.planned + t.missed}</b>
                  {(['missed', 'planned', 'completed'] as const).map((status) => (
                    <i
                      key={status}
                      className={status}
                      style={{ height: (t[status] / max) * 85 + '%' }}
                    />
                  ))}
                </div>
                <span>{shortDate(t.start)}</span>
              </button>
            ))}
          </div>
          <div className="legend">
            {['completed', 'planned', 'missed'].map((s) => (
              <span key={s}>
                <i className={'dot ' + s} />
                {s}
              </span>
            ))}
          </div>
        </div>
        <div className="panel stat-goals">
          <Goals />
        </div>
      </div>
      <div className="panel session-list">
        <div className="row">
          <h2>{history ? 'Change history' : 'Weekly sessions'}</h2>
          <div className="spacer" />
          <button className="btn" onClick={() => show(!history)}>
            <History />
            {history ? 'Sessions' : 'Change history'}
          </button>
        </div>
        {history ? (
          data.history?.length ? (
            data.history.map((v, i) => (
              <div className="log" key={i}>
                <strong>
                  {v.action} · {v.title}
                </strong>
                <small>{new Date(v.at).toLocaleString('en-US', { timeZone: data.settings.zone })}</small>
                <p>
                  {v.before && v.before + ' → '}
                  {v.after}
                </p>
              </div>
            ))
          ) : (
            <p>No changes for this week.</p>
          )
        ) : !sessions.length ? (
          <p>No sessions this week.</p>
        ) : (
          sessions.map((s) => <SessionRow key={s.id} s={s} />)
        )}
      </div>
    </section>
  )
}
function Setting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        <strong>{label}</strong>
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </div>
  )
}
function Toggle({ active, toggle, label }: { active: boolean; toggle: () => void; label: string }) {
  return (
    <button role="switch" aria-label={label} aria-checked={active} className="toggle" onClick={toggle}>
      <span />
    </button>
  )
}
export function Settings() {
  const { data, shell, submit, desktop } = usePlan(),
    s = data.settings
  const change = (patch: Partial<Omit<Preferences, 'zone' | 'version'>>) =>
    submit({ type: 'preferences', patch })
  const hours = Array.from({ length: 25 }, (_, i) => i)
  return (
    <div className="scroll">
      <div className="preferences">
        <div className="toolbar">
          <h1>Settings</h1>
        </div>
        <section className="panel">
          <h2>
            <Palette /> Appearance
          </h2>
          <Setting label="Theme" hint="Apply to both windows.">
            <div className="segment">
              {(['system', 'light', 'dark'] as const).map((theme) => (
                <button key={theme} aria-pressed={s.theme === theme} onClick={() => change({ theme })}>
                  {theme}
                </button>
              ))}
            </div>
          </Setting>
        </section>
        <section className="panel">
          <h2>
            <CalendarDays /> Weekly planner
          </h2>
          <Setting
            label="Week boundaries"
            hint="Changes start after this week. A short transition period keeps past totals intact."
          >
            <select
              aria-label="Week boundaries"
              value={s.firstDay}
              onChange={(e) => change({ firstDay: Number(e.target.value) as 1 | 6 })}
            >
              <option value={1}>Monday – Sunday</option>
              <option value={6}>Saturday – Friday</option>
            </select>
          </Setting>
          <Setting label="Visible hours" hint="Changing the grid keeps existing session times.">
            <div className="row">
              {(['fromHour', 'toHour'] as const).map((k) => (
                <select
                  key={k}
                  aria-label={k === 'fromHour' ? 'From hour' : 'To hour'}
                  value={s[k]}
                  onChange={(e) => change({ [k]: Number(e.target.value) })}
                >
                  {hours
                    .filter((v) => (k === 'fromHour' ? v < s.toHour : v > s.fromHour))
                    .map((h) => (
                      <option key={h} value={h}>
                        {timeLabel(h * 60)}
                      </option>
                    ))}
                </select>
              ))}
            </div>
          </Setting>
          <Setting label="Grid spacing">
            <select
              aria-label="Grid spacing"
              value={s.interval}
              onChange={(e) => change({ interval: Number(e.target.value) as Preferences['interval'] })}
            >
              {[15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} minutes
                </option>
              ))}
            </select>
          </Setting>
          <Setting
            label="Automatically advance"
            hint="Follow the current week at rollover. History stays available."
          >
            <Toggle
              active={s.autoAdvance}
              label="Automatically advance"
              toggle={() => change({ autoAdvance: !s.autoAdvance })}
            />
          </Setting>
          <Setting
            label="Planner time zone"
            hint="Fixed at first launch to keep scheduled times stable when traveling."
          >
            <strong>{s.zone}</strong>
          </Setting>
        </section>
        <section className="panel">
          <h2>
            <Monitor /> Linux desktop
          </h2>
          {(
            [
              [
                'pinned',
                'Keep widget on top',
                'togglePin',
                'Your window manager controls pinning and edge placement.',
              ],
              [
                'tray',
                'Close to system tray',
                'toggleTray',
                'You can reopen Weekline from your application launcher.',
              ],
              [
                'startup',
                'Start at login',
                'toggleStartup',
                'Register Weekline with your desktop’s autostart service.',
              ],
              [
                'startupWidget',
                'Start with widget only',
                'toggleStartupWidget',
                'Applies when starting automatically at login.',
              ],
            ] as const
          ).map(([key, title, action, hint]) => (
            <Setting key={key} label={title} hint={hint}>
              <Toggle label={title} active={shell[key]} toggle={() => desktop(action)} />
            </Setting>
          ))}
        </section>
        <div className="row">
          <small>Weekline 1.0.0 · Data stored locally</small>
          <span className="spacer" />
          <button className="btn" onClick={() => desktop('quit')}>
            <Power />
            Quit Weekline
          </button>
        </div>
      </div>
    </div>
  )
}
