import { expect, test } from 'bun:test'
import {
  CRUNCH_DAYS,
  pacePerWeek,
  studyHoursPerWeek,
  subjectStatus,
} from '../src/shared/status'

/** The revision sheet's call: no score, so it never says steady. */
const sheet = (input: {
  chaptersLeft?: number
  overdue?: number
  daysToExam?: number | null
  mistakes?: number
}) =>
  subjectStatus({
    chaptersLeft: 0,
    overdue: 0,
    daysToExam: null,
    ...input,
  })

/** The Subject health page's call, which weighs a score. */
const scored = (
  score: number,
  input: {
    chaptersLeft?: number
    overdue?: number
    daysToExam?: number | null
    mistakes?: number
  } = {},
) =>
  subjectStatus({
    chaptersLeft: 0,
    overdue: 0,
    daysToExam: null,
    score,
    ...input,
  })

test('one overdue task is a watch and two are behind', () => {
  expect(sheet({ overdue: 1 })).toBe('watch')
  expect(sheet({ overdue: 2 })).toBe('behind')
  // The same cutoff holds once a score is in play.
  expect(scored(0, { overdue: 1 })).toBe('watch')
  expect(scored(0, { overdue: 2 })).toBe('behind')
})

test('a chapter left seven days before the exam is behind, eight days is watch', () => {
  expect(sheet({ chaptersLeft: 1, daysToExam: CRUNCH_DAYS })).toBe('behind')
  expect(sheet({ chaptersLeft: 1, daysToExam: CRUNCH_DAYS + 1 })).toBe('watch')
  // With no chapter left, the exam being close changes nothing.
  expect(sheet({ chaptersLeft: 0, daysToExam: 1 })).toBe('clear')
  // Exam day itself is inside the window.
  expect(sheet({ chaptersLeft: 1, daysToExam: 0 })).toBe('behind')
})

test('nothing to do is clear, and any chapter left or card missed is a watch', () => {
  expect(sheet({})).toBe('clear')
  expect(sheet({ chaptersLeft: 1 })).toBe('watch')
  expect(sheet({ mistakes: 1 })).toBe('watch')
  // A passed exam date arrives as null, so it neither lifts nor hides a subject.
  expect(sheet({ chaptersLeft: 1, daysToExam: null })).toBe('watch')
})

test('with a score, a low one stays steady and the score thresholds lift it', () => {
  expect(scored(1.4, { chaptersLeft: 1 })).toBe('steady')
  expect(scored(1.5, { chaptersLeft: 1 })).toBe('watch')
  expect(scored(3.9, { chaptersLeft: 1, daysToExam: null })).toBe('watch')
  expect(scored(4, { chaptersLeft: 1 })).toBe('behind')
  // Nothing to do is clear whatever the score says.
  expect(scored(5)).toBe('clear')
})

test('late work lifts a subject to watch whatever its score', () => {
  expect(scored(0.5, { overdue: 1 })).toBe('watch')
  // A missed card alone, on a low score, is still steady.
  expect(scored(0.5, { mistakes: 1 })).toBe('steady')
})

test('the recommended hours are half the pace, and nothing without an exam', () => {
  // 12 chapters in 6 days is 14 chapters a week, so 7 hours.
  expect(pacePerWeek(12, 6)).toBe(14)
  expect(studyHoursPerWeek(12, 6)).toBe(7)
  // Two chapters over two months is a tiny pace, but still an hour a week.
  expect(studyHoursPerWeek(2, 60)).toBe(1)
  // Nothing left, no exam, or an exam already gone means no recommendation.
  expect(studyHoursPerWeek(0, 6)).toBe(0)
  expect(studyHoursPerWeek(12, null)).toBe(0)
  expect(studyHoursPerWeek(12, 0)).toBe(0)
})
