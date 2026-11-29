import { MIN_PACE_HISTORY_DAYS } from '../shared/status'
import { fmtDate } from './dates'
import type { RevisionSheetRow } from './revisionSheet.types'

export type RevisionStatus = RevisionSheetRow['status']

/**
 * One label and one bar colour per revision status, so the Home card and the
 * revision sheet page cannot drift apart. The pill itself is coloured by the
 * `health-chip is-<status>` classes in the stylesheet.
 */
export const REVISION_STATUS: Record<
  RevisionStatus,
  { label: string; bar: string }
> = {
  behind: { label: 'Behind', bar: '#b25b3a' },
  watch: { label: 'Watch', bar: '#c98a2b' },
  clear: { label: 'Clear', bar: '#3f6b52' },
}

/** "5 of 12 chapters left", or how a finished subject reads. */
export function chaptersLabel(row: RevisionSheetRow): string {
  if (row.chaptersLeft === 0) {
    return row.chaptersTotal === 0
      ? 'No chapters set'
      : `All ${row.chaptersTotal} chapters ticked`
  }
  return `${row.chaptersLeft} of ${row.chaptersTotal} chapter${
    row.chaptersTotal === 1 ? '' : 's'
  } left`
}

/** The exam date, or that there is none. */
export function examLabel(row: RevisionSheetRow): string {
  return row.examDate === '—' ? 'no exam set' : `exam ${fmtDate(row.examDate)}`
}

/** Weeks as "1 week" / "2.5 weeks", to a tenth. */
export function weeksText(weeks: number): string {
  const rounded = Math.round(weeks * 10) / 10
  return `${rounded} week${rounded === 1 ? '' : 's'}`
}

/**
 * What the tick dates say the pace is, and whether that pace lands before the
 * exam. Null for a subject with nothing left to tick.
 */
export function paceLabel(row: RevisionSheetRow): string | null {
  if (row.chaptersLeft === 0) return null
  if (row.projectedWeeksLeft === null) {
    // A subject started days ago has ticks but no habit to project from.
    if (row.paceDays > 0 && row.paceDays < MIN_PACE_HISTORY_DAYS)
      return `ticking for ${row.paceDays} day${
        row.paceDays === 1 ? '' : 's'
      }, too early to project`
    // A single tick over weeks of history says nothing about a rate.
    if (row.tickedRecently > 0) return 'too few chapters ticked to project'
    return 'no chapters ticked recently'
  }
  const pace = `${row.tickedPerWeek} a week`
  // The date is the concrete answer; early or late says it against the exam
  // date already on the same line.
  const lands = row.projectedFinishDate
    ? `lands ${fmtDate(row.projectedFinishDate)}`
    : `${weeksText(row.projectedWeeksLeft)} to finish`
  if (typeof row.daysToExam !== 'number') return `${pace}, ${lands}`
  const margin = row.weeksUntil - row.projectedWeeksLeft
  const verdict =
    margin >= 0.5
      ? `${weeksText(margin)} early`
      : margin <= -0.5
        ? `${weeksText(-margin)} late`
        : 'just in time'
  return `${pace}, ${lands}, ${verdict}`
}

/** How full the chapter bar is; a subject with no syllabus reads as empty. */
export function chaptersPercent(row: RevisionSheetRow): number {
  return Math.min(
    100,
    Math.round(
      (row.chaptersDone / Math.max(1, row.chaptersTotal)) * 100,
    ),
  )
}
