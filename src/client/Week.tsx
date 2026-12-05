import { useState } from 'react'
import type { PlannerItem } from '../shared/types'
import { addDays, DAY_SHORT, dayIndexOf, fmtDate, todayISO, weekStartOf } from './dates'
import { useWorkspace } from './workspace'

/**
 * The student's own week: one column per day, each holding the things they
 * decided to do — errands, practice, rest — apart from school work, which lives
 * on the timetable and in Work.
 */
export default function Week() {
  const { data, savePlannerItem, deletePlannerItem } = useWorkspace()
  const today = todayISO()
  const [start, setStart] = useState(() => weekStartOf(today))
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index))
  const open = data.planner.filter((item) => !item.done).length
  const itemsOn = (date: string) =>
    data.planner.filter((item) => item.date === date)

  async function add(date: string) {
    const title = (drafts[date] ?? '').trim()
    if (!title) return
    setBusy(true)
    setError('')
    try {
      await savePlannerItem({ date, title, done: false })
      setDrafts((current) => ({ ...current, [date]: '' }))
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not add that to the planner.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function toggle(item: PlannerItem) {
    setError('')
    try {
      await savePlannerItem(
        { date: item.date, title: item.title, done: !item.done },
        item.id,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that item.')
    }
  }

  async function remove(item: PlannerItem) {
    setError('')
    try {
      await deletePlannerItem(item.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove that item.')
    }
  }

  return (
    <div className="stack">
      <div className="week-toolbar">
        <div className="week-nav">
          <button
            type="button"
            className="btn ghost small"
            aria-label="Previous week"
            onClick={() => setStart(addDays(start, -7))}
          >
            ←
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setStart(weekStartOf(today))}
          >
            This week
          </button>
          <button
            type="button"
            className="btn ghost small"
            aria-label="Next week"
            onClick={() => setStart(addDays(start, 7))}
          >
            →
          </button>
        </div>
        <span className="week-label">
          {fmtDate(dates[0]!)} – {fmtDate(dates[6]!)} · {open} open
        </span>
      </div>

      {error ? <p className="error small">{error}</p> : null}

      <div className="planner-grid">
        {dates.map((date) => {
          const items = itemsOn(date)
          const isToday = date === today
          const done = items.filter((item) => item.done).length
          return (
            <section
              key={date}
              className={isToday ? 'planner-day is-today' : 'planner-day'}
            >
              <header className="planner-day-head">
                <span className="planner-day-name">
                  {DAY_SHORT[dayIndexOf(date)]}
                </span>
                <span className="planner-day-date">{fmtDate(date)}</span>
                {isToday ? <span className="planner-tag">Today</span> : null}
              </header>
              {items.length > 0 ? (
                <p className="planner-day-count">
                  {done} of {items.length} done
                </p>
              ) : null}
              <ul className="planner-items">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className={item.done ? 'planner-item done' : 'planner-item'}
                  >
                    <input
                      type="checkbox"
                      checked={item.done}
                      aria-label={`Mark ${item.title} ${item.done ? 'not done' : 'done'}`}
                      onChange={() => void toggle(item)}
                    />
                    <span className="planner-item-title">{item.title}</span>
                    <button
                      type="button"
                      className="planner-remove"
                      aria-label={`Remove ${item.title}`}
                      onClick={() => void remove(item)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              <form
                className="planner-add"
                onSubmit={(event) => {
                  event.preventDefault()
                  void add(date)
                }}
              >
                <input
                  value={drafts[date] ?? ''}
                  maxLength={120}
                  placeholder="Add…"
                  aria-label={`Add something to ${fmtDate(date)}`}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [date]: event.target.value,
                    }))
                  }
                />
                <button
                  type="submit"
                  className="btn ghost small"
                  disabled={busy || !(drafts[date] ?? '').trim()}
                  aria-label={`Add to ${fmtDate(date)}`}
                >
                  +
                </button>
              </form>
            </section>
          )
        })}
      </div>

      <p className="fineprint">
        Your own week: errands, practice and rest rather than school work, which
        stays on the timetable and in Work. Each line belongs to this notebook
        and travels with a backup.
      </p>
    </div>
  )
}
