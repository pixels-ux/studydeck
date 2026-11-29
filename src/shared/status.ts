/**
 * The one behind / watch / steady / clear rule, shared by the Subject health
 * page (which weighs a score) and the revision sheet endpoint (which does
 * not). Keeping it here is what stops the two screens disagreeing about the
 * same subject.
 */

export type SubjectStatus = 'behind' | 'watch' | 'steady' | 'clear'

/** The revision sheet has no score, so it never says a subject is steady. */
export type SheetStatus = Exclude<SubjectStatus, 'steady'>

/** Chapters left inside this many days of the exam are an emergency. */
export const CRUNCH_DAYS = 7

type Weight = {
  chaptersLeft: number
  overdue: number
  /** Null with no exam date, or one that has already passed. */
  daysToExam: number | null
  /** Flashcards whose last answer was Again. */
  mistakes?: number
}

/**
 * The weighted behind-score the Subject health page computes. Without it the
 * sheet still needs to call a subject something, so anything that is not clear
 * or behind reads as watch.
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
