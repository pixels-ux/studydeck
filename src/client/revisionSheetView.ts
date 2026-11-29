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

/** How full the chapter bar is; a subject with no syllabus reads as empty. */
export function chaptersPercent(row: RevisionSheetRow): number {
  return Math.min(
    100,
    Math.round(
      (row.chaptersDone / Math.max(1, row.chaptersTotal)) * 100,
    ),
  )
}
