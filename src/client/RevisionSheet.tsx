import { useMemo } from 'react'
import { fmtDuration, todayISO } from './dates'
import {
  chaptersLabel,
  chaptersPercent,
  examLabel,
  landingLabel,
  paceLabel,
  REVISION_STATUS,
} from './revisionSheetView'
import type { Tab } from './Shell'
import { useRevisionSheet } from './useRevisionSheet'
import { useWorkspace } from './workspace'
import { weekReview } from './weekReview'

const GENERAL_COLOR = '#5f6d5f'

export default function RevisionSheet({
  onNavigate,
}: {
  onNavigate: (tab: Tab) => void
}) {
  const { data, revisionVersion } = useWorkspace()
  const today = todayISO()
  const { rows, pace } = useRevisionSheet(
    data.notebookId,
    today,
    revisionVersion,
  )

  // What the week in review says each subject lost to evenings never checked
  // in, so plan and reality sit on the same row.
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
  const skipped = useMemo(() => {
    const bySubject = new Map<string, number>()
    for (const row of week.subjects) {
      if (row.subjectId) bySubject.set(row.subjectId, row.skippedMinutes)
    }
    return bySubject
  }, [week])

  const behind = rows.filter((row) => row.status === 'behind').length
  const chaptersLeft = rows.reduce((sum, row) => sum + row.chaptersLeft, 0)
  const hours = rows.reduce((sum, row) => sum + row.revisionHoursPerWeek, 0)
  const focus = rows[0] && rows[0].status !== 'clear' ? rows[0] : null
  const color = (subjectId: string) =>
    data.subjects.find((item) => item.id === subjectId)?.color ?? GENERAL_COLOR

  if (!rows.length) {
    return (
      <div className="stack">
        <section className="card">
          <div className="card-head">
            <h3>Revision sheet</h3>
          </div>
          <p className="empty-line">
            Add your subjects in Class setup, tick a few chapters, and this page
            ranks them by what is left, how near the exam is and what is late.
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className="stack">
      <section className="card health-lead">
        <p className="eyebrow">Where the next study hour should go</p>
        <h3>
          {focus ? `Start with ${focus.subjectName}` : 'Nothing is behind'}
          {focus ? (
            <span className={`health-chip is-${focus.status}`}>
              {REVISION_STATUS[focus.status].label}
            </span>
          ) : null}
        </h3>
        <p className="muted">
          {focus ? (
            <>
              {chaptersLabel(focus)}, {examLabel(focus)}.
              {focus.revisionHoursPerWeek > 0
                ? ` About ${focus.revisionHoursPerWeek} hour${
                    focus.revisionHoursPerWeek === 1 ? '' : 's'
                  } a week clears the rest.`
                : ''}
              {landingLabel(focus)
                ? ` At the pace you are ticking, it ${landingLabel(focus)}.`
                : ''}
            </>
          ) : (
            'Every subject is either fully ticked or has nothing late. Use the evenings for review, or tick the next chapter early.'
          )}
          {pace.ticked > 0
            ? ` You ticked ${pace.ticked} chapter${
                pace.ticked === 1 ? '' : 's'
              } in the last ${
                pace.days >= pace.windowDays
                  ? `${pace.windowDays / 7} weeks`
                  : `${pace.days} days`
              }${pace.perWeek > 0 ? ` — ${pace.perWeek} a week` : ''}.`
            : ` No chapters ticked in the last ${
                pace.windowDays / 7
              } weeks, so this is all projected from the exam dates.`}
          {week.skippedMinutes
            ? ` ${fmtDuration(week.skippedMinutes)} of planned study last week fell on evenings you never checked in.`
            : ''}
        </p>
        <div className="form-actions">
          <button
            className="btn primary"
            type="button"
            onClick={() => onNavigate('syllabus')}
          >
            {focus && focus.chaptersLeft ? 'Tick off a chapter' : 'Open syllabus'}
          </button>
          <button
            className="btn ghost"
            type="button"
            onClick={() => onNavigate('work')}
          >
            Clear overdue work
          </button>
        </div>
      </section>

      <div className="stats">
        <div className="stat">
          <strong>{behind}</strong>
          <span>{behind === 1 ? 'subject behind' : 'subjects behind'}</span>
        </div>
        <div className="stat">
          <strong>{chaptersLeft}</strong>
          <span>chapters left</span>
        </div>
        <div className="stat">
          <strong>{Math.round(hours * 10) / 10}</strong>
          <span>hours a week to finish</span>
        </div>
        <div className="stat">
          <strong>{week.skippedMinutes ? fmtDuration(week.skippedMinutes) : '—'}</strong>
          <span>skipped this week</span>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h3>Every subject, most urgent first</h3>
          <span className="count">
            {rows.length} subject{rows.length === 1 ? '' : 's'}
          </span>
        </div>
        <ul className="health-rows">
          {rows.map((row) => {
            const tone = REVISION_STATUS[row.status]
            const missed = skipped.get(row.subjectId) ?? 0
            const paceNote = paceLabel(row)
            return (
              <li key={row.subjectId} className="health-row">
                <span
                  className="subject-dot"
                  style={{ background: color(row.subjectId) }}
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
                    {row.revisionHoursPerWeek > 0
                      ? ` · needs ${row.revisionHoursPerWeek}h a week`
                      : ''}
                    {row.overdueTasks > 0
                      ? ` · ${row.overdueTasks} overdue task${
                          row.overdueTasks === 1 ? '' : 's'
                        }`
                      : ''}
                    {row.mistakes > 0
                      ? ` · ${row.mistakes} card${
                          row.mistakes === 1 ? '' : 's'
                        } to retry`
                      : ''}
                    {paceNote ? ` · ${paceNote}` : ''}
                    {missed > 0
                      ? ` · ${fmtDuration(missed)} skipped this week`
                      : ''}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
        <p className="fineprint">
          A subject turns behind with two or more overdue tasks, or with a
          chapter left and the exam a week away. Hours a week spread the
          chapters left over the weeks until that exam, and only count once an
          exam date is set. The pace line counts the chapters you ticked
          recently, divides by the weeks of history it has — at most{' '}
          {pace.windowDays / 7} — and projects the date the chapters left land
          at that rate, so a subject can be behind on hours and still finish
          early at the pace you are actually keeping.
        </p>
      </section>
    </div>
  )
}
