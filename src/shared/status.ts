/**
 * The one behind / watch / steady / clear rule and the pace behind it, shared
 * by the Subject health page and the revision sheet. Both weigh the same
 * score, so a subject carries the same verdict on either screen; keeping the
 * horizon, the pace and the rule here is what stops them disagreeing.
 */

export type SubjectStatus = 'behind' | 'watch' | 'steady' | 'clear'

/** The revision sheet weighs the same score, so it shares all four verdicts. */
export type SheetStatus = SubjectStatus

/** Chapters left inside this many days of the exam are an emergency. */
export const CRUNCH_DAYS = 7

/** How far back the sheet looks to see the pace the ticks actually show. */
export const PACE_WINDOW_DAYS = 28

/** A subject needs this much tick history before a pace is projected: one
 * chapter ticked yesterday is not a habit, it is a start. */
export const MIN_PACE_HISTORY_DAYS = 14

/** One tick divided by any number of weeks is not a pace, so a projection
 * needs at least this many chapters ticked inside the window. */
export const MIN_PACE_TICKS = 2

/** With no exam date, a subject is measured against two months of work. */
const HORIZON_WEEKS = 8
/** Inside a fortnight, unfinished chapters are an emergency, not a pace. */
const SHORT_RUN_DAYS = 14
/** Half a point for a card answered Again, so a subject that is not sticking
 * gets time even when its chapters are ticked — capped so a run of missed
 * flashcards cannot bury the exam deadline. */
const MISTAKE_POINTS = 0.5
const MAX_MISTAKE_POINTS = 2

export const round1 = (value: number) => Math.round(value * 10) / 10

/** The weeks a subject has to finish in, never less than half a week. */
export const weeksUntil = (daysToExam: number | null) =>
  daysToExam === null ? HORIZON_WEEKS : Math.max(0.5, daysToExam / 7)

/**
 * Chapters a week to finish before the exam; null without an exam date. Every
 * screen that quotes a pace reads it from here.
 */
export function pacePerWeek(
  chaptersLeft: number,
  daysToExam: number | null,
): number | null {
  return daysToExam === null
    ? null
    : round1(chaptersLeft / weeksUntil(daysToExam))
}

type Weight = {
  chaptersLeft: number
  overdue: number
  /** Null with no exam date, or one that has already passed. */
  daysToExam: number | null
  /** Flashcards whose last answer was Again. */
  mistakes?: number
}

/**
 * A chapter a week, late work at double weight, and a flat penalty for
 * chapters still open in the last fortnight before the exam.
 */
export function behindScore({
  chaptersLeft,
  overdue,
  daysToExam,
  mistakes = 0,
}: Weight): number {
  const crunch =
    daysToExam !== null && daysToExam <= SHORT_RUN_DAYS && chaptersLeft > 0
      ? 3
      : 0
  const missed = Math.min(
    MAX_MISTAKE_POINTS,
    Math.max(0, mistakes) * MISTAKE_POINTS,
  )
  return round1(
    chaptersLeft / weeksUntil(daysToExam) + overdue * 2 + crunch + missed,
  )
}

/**
 * The study the sheet recommends: half an hour for each chapter of the pace,
 * so it rises as the exam nears. No exam, no finished subject or an exam that
 * has already passed means no recommendation.
 */
export function studyHoursPerWeek(
  chaptersLeft: number,
  daysToExam: number | null,
): number {
  if (daysToExam === null || daysToExam <= 0) return 0
  const pace = pacePerWeek(chaptersLeft, daysToExam) ?? 0
  if (pace <= 0) return 0
  const hours = round1(pace * 0.5)
  // A subject with almost nothing left still deserves the first hour.
  return hours > 0 && hours < 1 ? 1 : hours
}

/**
 * The weighted behind-score both screens compute. A caller that has only the
 * raw counts and no score still needs to call a subject something, so anything
 * unfinished that is not clear or behind reads as watch.
 */
export function subjectStatus(input: Weight & { score: number }): SubjectStatus
export function subjectStatus(input: Weight): SheetStatus
export function subjectStatus({
  chaptersLeft,
  overdue,
  daysToExam,
  mistakes = 0,
  score,
}: Weight & { score?: number }): SubjectStatus {
  if (!chaptersLeft && !overdue && !mistakes) return 'clear'
  if (
    overdue >= 2 ||
    (score !== undefined && score >= 4) ||
    (daysToExam !== null && daysToExam <= CRUNCH_DAYS && chaptersLeft > 0)
  )
    return 'behind'
  if (overdue > 0) return 'watch'
  // No score to weigh: unfinished chapters or missed cards are a watch.
  if (score === undefined) return 'watch'
  if (score >= 1.5) return 'watch'
  return 'steady'
}
