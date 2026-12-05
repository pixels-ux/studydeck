import { useMemo, useState, type FormEvent } from 'react'
import { unitsFor } from '../shared/curriculum'
import type { Task } from '../shared/types'
import type { Tab } from './Shell'
import {
  DAY_LONG,
  DAY_SHORT,
  daysBetween,
  fmtDate,
  fmtDateLong,
  fmtDuration,
  fmtTime,
  fromISO,
  greeting,
  minutesNow,
  todayISO,
  dayIndexOf,
} from './dates'
import ChapterRevisits from './ChapterRevisits'
import DayCheckin from './DayCheckin'
import SessionTimer from './SessionTimer'
import { studyTotals } from './session'
import { weekReview } from './weekReview'
import { useWorkspace } from './workspace'
import { useRevisionSheet } from './useRevisionSheet'
import {
  chaptersLabel,
  chaptersPercent,
  examLabel,
  landingDays,
  landingLabel,
  REVISION_STATUS,
} from './revisionSheetView'

function taskInput(task: Task, done: boolean) {
  return {
    subjectId: task.subjectId,
    title: task.title,
    dueDate: task.dueDate,
    priority: task.priority,
    details: task.details,
    done,
  }
}

export default function Home({ onNavigate }: { onNavigate: (tab: Tab) => void }) {
  const { data, saveTask, savePlannerItem, deletePlannerItem, revisionVersion } =
    useWorkspace()
  const [planTitle, setPlanTitle] = useState('')
  const today = todayISO()
  const weekday = dayIndexOf(today)
  const now = minutesNow()
  const subject = (id: string | null) => data.subjects.find((item) => item.id === id)

  const classes = data.entries
    .filter(
      (entry) => entry.plan === 'regular' && entry.day === weekday && entry.kind !== 'break',
    )
    .sort((a, b) => a.startMin - b.startMin)
  const nextClass = classes.find((entry) => entry.endMin > now)
  const revision = data.entries
    .filter((entry) => entry.plan === 'intensive' && entry.date === today)
    .sort((a, b) => a.startMin - b.startMin)

  // The last seven finished evenings: what the plan asked for against the
  // check-ins that were actually saved.
  const week = useMemo(
    () =>
      weekReview({
        entries: data.entries,
        logs: data.days,
        subjects: data.subjects,
        today,
      }),
    [data.entries, data.days, data.subjects, today],
  )

  // What the timer ran against the revision planned for those same evenings.
  const timerWeek = useMemo(
    () =>
      studyTotals(
        data.entries,
        data.sessions,
        week.nights.map((night) => night.date),
      ),
    [data.entries, data.sessions, week],
  )

  const open = data.tasks.filter((task) => !task.done)
  const dueSoon = open
    .filter(
      (task) => task.dueDate && daysBetween(today, task.dueDate) <= 7,
    )
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const overdue = open.filter((task) => task.dueDate && task.dueDate < today).length
  const nextExam = data.subjects
    .filter((item) => item.examDate && item.examDate >= today)
    .sort((a, b) => a.examDate.localeCompare(b.examDate))[0]

  const cardsDue = data.review.due + data.review.fresh
  const todayPlans = data.planner.filter((item) => item.date === today)
  const plansDone = todayPlans.filter((item) => item.done).length
  const classLevel = data.profile?.classLevel ?? 10
  const covered = new Set(
    data.syllabus.map((tick) => `${tick.subjectId}::${tick.chapter}`),
  )
  const examRows = data.subjects
    .filter((item) => item.examDate && item.examDate >= today)
    .map((item) => {
      const chapters = unitsFor(classLevel, item.name)
      const done = chapters.filter((chapter) =>
        covered.has(`${item.id}::${chapter}`),
      ).length
      return { subject: item, total: chapters.length, done }
    })
    .filter((row) => row.total > 0)
    .sort((a, b) => a.subject.examDate.localeCompare(b.subject.examDate))
    .slice(0, 3)

  const { rows: sheetRows } = useRevisionSheet(
    data.notebookId,
    today,
    revisionVersion,
  )

  // What the tick pace says about each exam: positive days land before it.
  const landings = useMemo(
    () =>
      sheetRows.flatMap((row) => {
        const days = landingDays(row)
        return days === null ? [] : [{ row, days }]
      }),
    [sheetRows],
  )
  const late = landings.filter((item) => item.days < 0)
  const worstLate = late.reduce<(typeof late)[number] | null>(
    (worst, item) => (!worst || item.days < worst.days ? item : worst),
    null,
  )

  async function addPlan(event: FormEvent) {
    event.preventDefault()
    const title = planTitle.trim()
    if (!title) return
    setPlanTitle('')
    await savePlannerItem({ date: today, title, done: false })
  }

  return (
    <div className="stack">
      <section className="day-header">
        <div className="day-date-tile" aria-hidden="true">
          <span className="day-date-weekday">{DAY_LONG[weekday]}</span>
          <strong className="day-date-number">{fromISO(today).getDate()}</strong>
          <span className="day-date-month">
            {fromISO(today).toLocaleString(undefined, { month: 'short' })}
          </span>
        </div>
        <div className="day-header-main">
          <p className="eyebrow">
            {data.profile ? `Class ${data.profile.classLevel} · ` : ''}
            {fmtDateLong(today)}
          </p>
          <h2>{greeting()}. Here’s your day.</h2>
          <p className="muted">
            {nextClass
              ? `${nextClass.title} at ${fmtTime(nextClass.startMin)}${
                  nextClass.room ? ` · ${nextClass.room}` : ''
                }.`
              : classes.length
                ? 'Your classes are done for today.'
                : 'No classes today. A good day to get ahead.'}
          </p>
          <div className="day-header-actions">
            <button className="btn primary" onClick={() => onNavigate('timetable')}>
              Open timetable
            </button>
            <button className="btn ghost" onClick={() => onNavigate('planner')}>
              Open planner
            </button>
            <button className="btn ghost" onClick={() => onNavigate('desk')}>
              Ask my notes
            </button>
          </div>
        </div>
        <div className="day-next">
          {nextClass ? (
            <>
              <p className="eyebrow">Next class</p>
              <h3>{nextClass.title}</h3>
              <p className="next-time">
                {fmtTime(nextClass.startMin)} – {fmtTime(nextClass.endMin)}
              </p>
              <p className="muted">
                {[nextClass.room, subject(nextClass.subjectId)?.teacher]
                  .filter(Boolean)
                  .join(' · ') || 'No room set'}
              </p>
            </>
          ) : (
            <>
              <p className="eyebrow">Next class</p>
              <h3>Nothing left today</h3>
              <p className="muted">
                {revision.length
                  ? `You have ${revision.length} revision block${
                      revision.length === 1 ? '' : 's'
                    } planned instead.`
                  : 'Use the free hours to clear a deadline.'}
              </p>
            </>
          )}
        </div>
      </section>

      {cardsDue > 0 ? (
        <section className="review-strip">
          <div>
            <p className="eyebrow">Review</p>
            <h3>
              {cardsDue === 1
                ? 'One card is due today'
                : `${cardsDue} cards are due today`}
            </h3>
            <p className="muted">
              {data.notebooks.length > 1 ? 'Across all your notebooks. ' : ''}
              {data.review.fresh
                ? `${data.review.fresh} new · ${data.review.due} coming back. `
                : ''}
              {data.reviewStats.streak > 0
                ? `${data.reviewStats.streak} day streak. `
                : ''}
              Ten minutes of recall now beats an hour of rereading later.
            </p>
          </div>
          <button className="btn primary" onClick={() => onNavigate('review')}>
            Review now
          </button>
        </section>
      ) : data.reviewStats.streak > 0 ? (
        <section className="review-strip quiet">
          <div>
            <p className="eyebrow">Review</p>
            <h3>
              {data.reviewStats.streak === 1
                ? 'One day in a row'
                : `${data.reviewStats.streak} days in a row`}
            </h3>
            <p className="muted">
              Nothing due today
              {data.review.nextDue
                ? `. The next cards come back on ${fmtDate(data.review.nextDue)}`
                : ''}
              .
            </p>
          </div>
          <button className="btn ghost" onClick={() => onNavigate('review')}>
            Open review
          </button>
        </section>
      ) : null}

      <DayCheckin />

      <SessionTimer />

      <ChapterRevisits />

      <div className="stats day-stats">
        <div className="stat">
          <strong>{classes.length}</strong>
          <span>classes today</span>
        </div>
        <div className="stat">
          <strong>{open.length}</strong>
          <span>{overdue ? `${overdue} overdue` : 'open tasks'}</span>
        </div>
        <div className="stat">
          <strong>{data.notes.length}</strong>
          <span>notes saved</span>
        </div>
        <div className="stat">
          <strong>
            {nextExam ? daysBetween(today, nextExam.examDate) : '-'}
          </strong>
          <span>{nextExam ? `days to ${nextExam.name}` : 'no exams set'}</span>
        </div>
      </div>

      <div className="columns">
        <section className="card">
          <div className="card-head">
            <h3>Today’s schedule</h3>
            <span className="count">{classes.length + revision.length}</span>
          </div>
          {classes.length + revision.length === 0 ? (
            <p className="empty-line">Nothing scheduled. Your evening is yours.</p>
          ) : (
            <ul className="day-timeline">
              {[...classes, ...revision]
                .sort((a, b) => a.startMin - b.startMin)
                .map((entry) => {
                  const tone = subject(entry.subjectId)?.color ?? '#5f6d5f'
                  return (
                    <li key={entry.id} className="timeline-row">
                      <span className="timeline-time">
                        {fmtTime(entry.startMin)}
                      </span>
                      <span
                        className="timeline-dot"
                        style={{ background: tone }}
                        aria-hidden="true"
                      />
                      <span className="timeline-main">
                        <strong>{entry.title}</strong>
                        <span className="muted">
                          {[entry.room, entry.kind === 'study' ? 'Revision' : '']
                            .filter(Boolean)
                            .join(' · ') || fmtTime(entry.endMin)}
                        </span>
                      </span>
                      <span className="timeline-end">
                        {fmtTime(entry.endMin)}
                      </span>
                    </li>
                  )
                })}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h3>Due in the next week</h3>
            <button className="btn ghost small" onClick={() => onNavigate('work')}>
              All work
            </button>
          </div>
          {dueSoon.length === 0 ? (
            <p className="empty-line">Nothing due this week. Keep it that way.</p>
          ) : (
            <ul className="task-list">
              {dueSoon.map((task) => (
                <li key={task.id} className="task-row">
                  <input
                    type="checkbox"
                    checked={task.done}
                    aria-label={`Mark ${task.title} done`}
                    onChange={() => void saveTask(taskInput(task, !task.done), task.id)}
                  />
                  <span className="task-main">
                    <span className="task-title">{task.title}</span>
                    <span className="task-meta">
                      {subject(task.subjectId)?.name ?? 'General'}
                      {' · '}
                      <span className={task.dueDate < today ? 'overdue' : ''}>
                        {task.dueDate
                          ? daysBetween(today, task.dueDate) === 0
                            ? 'Today'
                            : daysBetween(today, task.dueDate) === 1
                              ? 'Tomorrow'
                              : daysBetween(today, task.dueDate) < 0
                                ? 'Overdue'
                                : `In ${daysBetween(today, task.dueDate)} days`
                          : 'No date'}
                      </span>
                    </span>
                  </span>
                  <span className={`prio prio-${task.priority}`}>{task.priority}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h3>Your plans today</h3>
          <button className="btn ghost small" onClick={() => onNavigate('planner')}>
            Week planner
          </button>
        </div>
        {todayPlans.length === 0 ? (
          <p className="empty-line">
            Nothing of your own planned for today. It does not have to be school
            work.
          </p>
        ) : (
          <ul className="planner-items">
            {todayPlans.map((item) => (
              <li
                key={item.id}
                className={item.done ? 'planner-item done' : 'planner-item'}
              >
                <input
                  type="checkbox"
                  checked={item.done}
                  aria-label={`Mark ${item.title} ${item.done ? 'not done' : 'done'}`}
                  onChange={() =>
                    void savePlannerItem(
                      { date: item.date, title: item.title, done: !item.done },
                      item.id,
                    )
                  }
                />
                <span className="planner-item-title">{item.title}</span>
                <button
                  type="button"
                  className="planner-remove"
                  aria-label={`Remove ${item.title}`}
                  onClick={() => void deletePlannerItem(item.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {todayPlans.length > 0 ? (
          <p className="fineprint">
            {plansDone} of {todayPlans.length} done today.
          </p>
        ) : null}
        <form className="planner-add" onSubmit={(event) => void addPlan(event)}>
          <input
            value={planTitle}
            maxLength={120}
            placeholder="Add something of your own for today…"
            aria-label="Add a plan for today"
            onChange={(event) => setPlanTitle(event.target.value)}
          />
          <button
            type="submit"
            className="planner-add-btn"
            aria-label="Add a plan for today"
            disabled={!planTitle.trim()}
          >
            +
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Your week in review</h3>
          <span className="count">
            {week.loggedNights} of {week.nights.length} evenings checked in
          </span>
        </div>
        {!week.plannedNights && !week.loggedNights ? (
          <p className="empty-line">
            No revision was planned in the last seven evenings and no check-in
            was saved. Build a revision plan and check in your day, and this
            compares the two.
          </p>
        ) : (
          <>
            <p className="muted">
              {week.plannedNights
                ? `${fmtDuration(week.plannedMinutes)} of revision was planned for ${week.plannedNights} evening${week.plannedNights === 1 ? '' : 's'}. You checked in on ${week.checkedInNights} of them.`
                : 'Revision was planned, but not in the last seven evenings.'}
            </p>
            {week.skippedMinutes ? (
              <p className="muted">
                <strong>{fmtDuration(week.skippedMinutes)}</strong> of planned
                study fell on evenings you never checked in
                {week.worst ? (
                  <>
                    {' '}
                    — mostly <strong>{week.worst.name}</strong>.
                  </>
                ) : (
                  '.'
                )}
              </p>
            ) : week.plannedNights ? (
              <p className="muted">
                Nothing was skipped: every evening with planned study was
                checked in.
              </p>
            ) : null}
            {timerWeek.studiedMin ? (
              <p className="muted">
                The timer ran for{' '}
                <strong>{fmtDuration(timerWeek.studiedMin)}</strong> of the{' '}
                {fmtDuration(timerWeek.plannedMin)} planned across those
                evenings.
              </p>
            ) : null}
            <ul className="agenda">
              {week.nights.map((night) => (
                <li key={night.date} className="agenda-row">
                  <span className="agenda-time">
                    {DAY_SHORT[dayIndexOf(night.date)]}
                  </span>
                  <span
                    className="agenda-bar"
                    style={{
                      background: night.checkedIn
                        ? '#3f6b52'
                        : night.plannedMinutes
                          ? '#b25b3a'
                          : 'var(--line-strong)',
                    }}
                  />
                  <span className="agenda-main">
                    <strong>{fmtDate(night.date)}</strong>
                    <span className="muted">
                      {night.plannedMinutes
                        ? `${fmtDuration(night.plannedMinutes)} planned`
                        : 'No revision planned'}
                      {' · '}
                      {night.checkedIn
                        ? 'checked in'
                        : night.plannedMinutes
                          ? 'never checked in'
                          : 'nothing to check'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {week.subjects.length ? (
              <>
                <div className="card-head">
                  <h4>Subjects you skipped</h4>
                  <span className="count">{week.subjects.length}</span>
                </div>
                <ul className="health-rows">
                  {week.subjects.map((row) => (
                    <li
                      key={row.subjectId ?? 'general'}
                      className="health-row"
                    >
                      <span
                        className="subject-dot"
                        style={{ background: row.color }}
                      />
                      <div className="health-main">
                        <div className="health-head">
                          <strong>{row.name}</strong>
                          <span className="health-chip is-behind">
                            {fmtDuration(row.skippedMinutes)} skipped
                          </span>
                        </div>
                        <span className="health-note">
                          {row.eveningsPlanned} evening
                          {row.eveningsPlanned === 1 ? '' : 's'} planned ·{' '}
                          checked in on {row.eveningsCheckedIn}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="fineprint">
                  An evening only counts here when a check-in was saved for it,
                  so a block left on the timetable from that night is treated as
                  skipped. Tonight is not counted yet.
                </p>
              </>
            ) : null}
          </>
        )}
      </section>

      {sheetRows.length ? (
        <section className="card">
          <div className="card-head">
            <h3>Revision sheet</h3>
            <button
              className="btn ghost small"
              onClick={() => onNavigate('revision')}
            >
              Full sheet
            </button>
          </div>
          <p className="muted">
            The three most urgent subjects. The full sheet has the chapters
            left, the hours a week and the evenings you skipped.
          </p>
          {landings.length ? (
            <p className="muted">
              {worstLate
                ? `At the pace you are ticking, ${late.length} of ${landings.length} subject${
                    landings.length === 1 ? '' : 's'
                  } ${landings.length === 1 ? 'lands' : 'land'} after the exam — ${
                    worstLate.row.subjectName
                  } ${-worstLate.days} day${worstLate.days === -1 ? '' : 's'} past it.`
                : 'At the pace you are ticking, every subject with a projection lands before its exam.'}
            </p>
          ) : null}
          <ul className="health-rows">
            {sheetRows.slice(0, 3).map((row) => {
              const tone = REVISION_STATUS[row.status]
              return (
                <li key={row.subjectId} className="health-row">
                  <span
                    className="subject-dot"
                    style={{
                      background: subject(row.subjectId)?.color ?? '#5f6d5f',
                    }}
                  />
                  <div className="health-main">
                    <div className="health-head">
                      <strong>{row.subjectName}</strong>
                      <span className={`health-chip is-${row.status}`}>
                        {tone.label}
                      </span>
                    </div>
                    <span className="health-bar" aria-hidden="true">
                      <span
                        style={{
                          width: `${chaptersPercent(row)}%`,
                          background: tone.bar,
                        }}
                      />
                    </span>
                    <span className="health-note">
                      {chaptersLabel(row)} · {examLabel(row)}
                      {landingLabel(row) ? ` · ${landingLabel(row)}` : ''}
                      {row.overdueTasks > 0
                        ? ` · ${row.overdueTasks} overdue task${row.overdueTasks === 1 ? '' : 's'}`
                        : ''}
                      {row.mistakes > 0
                        ? ` · ${row.mistakes} card${row.mistakes === 1 ? '' : 's'} to retry`
                        : ''}
                      {row.revisionHoursPerWeek > 0
                        ? ` · ${row.revisionHoursPerWeek}h a week`
                        : ''}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {examRows.length ? (
        <section className="card">
          <div className="card-head">
            <h3>Chapters before your exams</h3>
            <button className="btn ghost small" onClick={() => onNavigate('syllabus')}>
              Open syllabus
            </button>
          </div>
          <ul className="exam-rows">
            {examRows.map(({ subject: item, total, done }) => {
              const left = total - done
              const percent = Math.round((done / total) * 100)
              return (
                <li key={item.id} className="exam-row">
                  <span className="subject-dot" style={{ background: item.color }} />
                  <span className="exam-main">
                    <strong>{item.name}</strong>
                    <span className="muted">
                      {left === 0
                        ? `All ${total} chapters ticked`
                        : `${left} of ${total} chapter${total === 1 ? '' : 's'} left`}
                      {' · exam '}
                      {fmtDate(item.examDate)}
                    </span>
                  </span>
                  <span className="exam-bar">
                    <span style={{ width: `${percent}%`, background: item.color }} />
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
