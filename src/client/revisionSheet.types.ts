import type { SheetStatus } from '../shared/status'

export type RevisionSheetRow = {
  subjectId: string
  subjectName: string
  chaptersTotal: number
  chaptersDone: number
  chaptersLeft: number
  examDate: string
  daysToExam: string | number
  weeksUntil: number
  overdueTasks: number
  mistakes: number
  /** The same weighted score the Subject health page ranks by. */
  score: number
  status: SheetStatus
  revisionHoursPerWeek: number
  /** Chapters ticked inside the pace window. */
  tickedRecently: number
  /** Chapters a week the tick dates show, over the pace window. */
  tickedPerWeek: number
  /** Days since the first chapter in this subject was ticked. */
  paceDays: number
  /** Weeks the chapters left take at that pace, or null at a standstill or
   * when the subject is too new to have a habit yet. */
  projectedWeeksLeft: number | null
  /** The date those chapters land at that pace, or null without one. */
  projectedFinishDate: string | null
}

/** The ticking pace for the whole sheet, over the history it is divided by. */
export type RevisionSheetPace = {
  /** The longest the pacing window ever is. */
  windowDays: number
  /** Days of history the per-week figure is divided by, at most windowDays. */
  days: number
  ticked: number
  perWeek: number
}

export type RevisionSheetResponse = {
  rows: RevisionSheetRow[]
  today: string
  pace: RevisionSheetPace
}
