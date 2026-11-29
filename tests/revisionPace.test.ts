import { expect, test } from 'bun:test'
import { addDays, fmtDate } from '../src/client/dates'
import type { RevisionSheetRow } from '../src/client/revisionSheet.types'
import { landingDays, paceLabel } from '../src/client/revisionSheetView'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { unitsFor } from '../src/shared/curriculum'
import { MIN_PACE_HISTORY_DAYS, PACE_WINDOW_DAYS } from '../src/shared/status'
import { localToday } from '../src/shared/today'

const call = (
  app: ReturnType<typeof createApp>,
  path: string,
  method = 'GET',
  body?: unknown,
) =>
  app.request(`http://localhost${path}`, {
    method,
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const row = (patch: Partial<RevisionSheetRow>): RevisionSheetRow => ({
  subjectId: 'subject',
  subjectName: 'Science',
  chaptersTotal: 13,
  chaptersDone: 4,
  chaptersLeft: 9,
  examDate: '—',
  daysToExam: '—',
  weeksUntil: 8,
  overdueTasks: 0,
  mistakes: 0,
  score: 1,
  status: 'watch',
  revisionHoursPerWeek: 2,
  tickedRecently: 4,
  tickedPerWeek: 1,
  paceDays: 28,
  projectedWeeksLeft: 9,
  projectedFinishDate: '2026-03-12',
  ...patch,
})

const sheetFor = async (app: ReturnType<typeof createApp>, today: string) => {
  const response = await call(app, `/api/revision-sheet?today=${today}`)
  expect(response.status).toBe(200)
  return (await response.json()) as {
    rows: RevisionSheetRow[]
    pace: { windowDays: number; days: number; ticked: number; perWeek: number }
  }
}

/** Inserts a tick with a chosen date, keeping the subject's owner. */
const tick = (
  db: ReturnType<typeof openDatabase>,
  subjectId: string,
  chapter: string,
  daysAgo: number,
) =>
  db
    .prepare(
      `INSERT OR REPLACE INTO syllabus_progress (owner_sub, subject_id, chapter, done_at)
       SELECT owner_sub, id, ?, ? FROM subjects WHERE id = ?`,
    )
    .bind(chapter, Date.now() - daysAgo * 86_400_000, subjectId)
    .run()

const makeSubject = async (
  app: ReturnType<typeof createApp>,
  name: string,
  examDate: string,
) => {
  const response = await call(app, '/api/subjects', 'POST', {
    name,
    color: '#3f6b52',
    teacher: '',
    examDate,
  })
  return (await response.json()).subject.id as string
}

/** The date a projection of so many weeks lands on, from today. */
const landsOn = (today: string, weeks: number) =>
  addDays(today, Math.round(weeks * 7))

test('the pace line says whether the chapters land before the exam, in days', () => {
  const shore = fmtDate('2026-03-12')
  // Nine chapters at one a week land six weeks (42 days) after the exam.
  expect(paceLabel(row({ examDate: '2026-01-29' }))).toBe(
    `1 a week, lands ${shore}, 42 days after the exam`,
  )
  // Eight chapters at 2.5 a week: comfortably early, by 48 days.
  expect(
    paceLabel(
      row({
        chaptersLeft: 8,
        tickedPerWeek: 2.5,
        projectedWeeksLeft: 3.2,
        examDate: '2026-04-29',
      }),
    ),
  ).toBe(`2.5 a week, lands ${shore}, 48 days before the exam`)
  // The exam falls on the landing day itself.
  expect(paceLabel(row({ examDate: '2026-03-12' }))).toBe(
    `1 a week, lands ${shore}, on exam day`,
  )
  // One day either way is a day, not "just in time".
  expect(paceLabel(row({ examDate: '2026-03-13' }))).toBe(
    `1 a week, lands ${shore}, 1 day before the exam`,
  )
  expect(paceLabel(row({ examDate: '2026-03-11' }))).toBe(
    `1 a week, lands ${shore}, 1 day after the exam`,
  )
  // No exam date: the landing date is the whole answer.
  expect(
    paceLabel(row({ tickedPerWeek: 2, projectedWeeksLeft: 4.5 })),
  ).toBe(`2 a week, lands ${shore}`)
  // Without a landing date the weeks still carry the projection.
  expect(
    paceLabel(
      row({
        tickedPerWeek: 2,
        projectedWeeksLeft: 4.5,
        projectedFinishDate: null,
      }),
    ),
  ).toBe('2 a week, 4.5 weeks to finish')
  // Nothing left to tick, no ticks at all, or a subject started this week.
  expect(paceLabel(row({ chaptersLeft: 0, chaptersDone: 13 }))).toBeNull()
  expect(
    paceLabel(
      row({ tickedRecently: 0, tickedPerWeek: 0, projectedWeeksLeft: null }),
    ),
  ).toBe('no chapters ticked recently')
  expect(
    paceLabel(
      row({
        tickedRecently: 1,
        tickedPerWeek: 0.3,
        paceDays: 1,
        projectedWeeksLeft: null,
      }),
    ),
  ).toBe('ticking for 1 day, too early to project')
  // Enough history for a pace, but only one chapter ticked in it.
  expect(
    paceLabel(
      row({
        tickedRecently: 1,
        tickedPerWeek: 0.5,
        paceDays: 20,
        projectedWeeksLeft: null,
      }),
    ),
  ).toBe('too few chapters ticked to project')
})

test('landingDays measures the landing date against the exam date', () => {
  expect(landingDays(row({ examDate: '2026-03-20' }))).toBe(8)
  expect(landingDays(row({ examDate: '2026-03-05' }))).toBe(-7)
  expect(landingDays(row({ examDate: '2026-03-12' }))).toBe(0)
  expect(landingDays(row({ examDate: '—' }))).toBeNull()
  expect(landingDays(row({ projectedFinishDate: null }))).toBeNull()
})

test('the sheet projects the pace from the syllabus tick dates', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()

  const science = unitsFor(10, 'Science')
  const english = unitsFor(10, 'English')

  const scienceId = await makeSubject(app, 'Science', addDays(today, 21))
  // Three weeks of history, four chapters ticked inside the pace window.
  await tick(db, scienceId, science[0]!, 20)
  for (const chapter of science.slice(1, 4))
    await tick(db, scienceId, chapter, 2)

  const englishId = await makeSubject(app, 'English', addDays(today, 70))
  for (const chapter of english.slice(0, 9))
    await tick(db, englishId, chapter, 1)
  // Well outside the window, so this tick must not lift the pace.
  await tick(db, englishId, english[9]!, 45)

  const sheet = await sheetFor(app, today)
  const sheetScience = sheet.rows.find((r) => r.subjectId === scienceId)!
  const sheetEnglish = sheet.rows.find((r) => r.subjectId === englishId)!

  // Science: four chapters over twenty days is 1.4 a week, nine left takes
  // 6.4 weeks, which lands nearly a month after the exam.
  expect(sheetScience.tickedRecently).toBe(4)
  expect(sheetScience.tickedPerWeek).toBe(1.4)
  expect(sheetScience.daysToExam).toBe(21)
  expect(sheetScience.weeksUntil).toBe(3)
  expect(sheetScience.chaptersLeft).toBe(science.length - 4)
  expect(sheetScience.projectedWeeksLeft).toBe(6.4)
  expect(sheetScience.projectedFinishDate).toBe(landsOn(today, 6.4))
  expect(paceLabel(sheetScience)!.endsWith('days after the exam')).toBe(true)

  // English: nine chapters in four weeks is 2.3 a week; the old tick is
  // ignored but still proves the subject has history to project from.
  expect(sheetEnglish.tickedRecently).toBe(9)
  expect(sheetEnglish.tickedPerWeek).toBe(2.3)
  expect(sheetEnglish.paceDays).toBe(45)
  // The old tick is not in the pace window but its chapter is still done, so
  // eight are left and the pace covers them in under four weeks.
  expect(sheetEnglish.chaptersLeft).toBe(english.length - 10)
  expect(sheetEnglish.projectedWeeksLeft).toBe(3.5)
  expect(sheetEnglish.projectedFinishDate).toBe(landsOn(today, 3.5))
  expect(paceLabel(sheetEnglish)!.endsWith('days before the exam')).toBe(true)

  // The sheet's own pace is the same count, divided by the same weeks.
  expect(sheet.pace).toEqual({
    windowDays: PACE_WINDOW_DAYS,
    days: PACE_WINDOW_DAYS,
    ticked: 13,
    perWeek: 3.3,
  })
})

test('a subject started this week gets no pace projection', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()

  const science = unitsFor(10, 'Science')
  const english = unitsFor(10, 'English')

  // One chapter ticked yesterday is a start, not a habit.
  const scienceId = await makeSubject(app, 'Science', addDays(today, 21))
  await tick(db, scienceId, science[0]!, 1)

  // Two weeks of history is the point where a projection starts to mean
  // something, so this subject does get one.
  const englishId = await makeSubject(app, 'English', addDays(today, 70))
  await tick(db, englishId, english[0]!, MIN_PACE_HISTORY_DAYS)
  await tick(db, englishId, english[1]!, 1)

  const sheet = await sheetFor(app, today)
  const sheetScience = sheet.rows.find((r) => r.subjectId === scienceId)!
  const sheetEnglish = sheet.rows.find((r) => r.subjectId === englishId)!

  expect(sheetScience.paceDays).toBe(1)
  expect(sheetScience.tickedRecently).toBe(1)
  expect(sheetScience.projectedWeeksLeft).toBeNull()
  expect(sheetScience.projectedFinishDate).toBeNull()
  expect(paceLabel(sheetScience)).toBe('ticking for 1 day, too early to project')

  expect(sheetEnglish.paceDays).toBe(MIN_PACE_HISTORY_DAYS)
  // Two ticks over two weeks is one a week, not two ticks over four weeks.
  expect(sheetEnglish.tickedPerWeek).toBe(1)
  expect(sheetEnglish.projectedWeeksLeft).toBe(english.length - 2)
  expect(sheetEnglish.projectedFinishDate).toBe(
    landsOn(today, english.length - 2),
  )
  expect(paceLabel(sheetEnglish)!.endsWith('days after the exam')).toBe(true)

  // The sheet-wide pace uses the same two weeks, so it is 4 over 2, not over 4.
  expect(sheet.pace).toEqual({
    windowDays: PACE_WINDOW_DAYS,
    days: MIN_PACE_HISTORY_DAYS,
    ticked: 3,
    perWeek: 1.5,
  })
})

test('the pace divides by the history it trusts, not by the whole window', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()
  const science = unitsFor(10, 'Science')

  // Four chapters, one a fortnight ago and three yesterday.
  const scienceId = await makeSubject(app, 'Science', addDays(today, 21))
  await tick(db, scienceId, science[0]!, MIN_PACE_HISTORY_DAYS)
  for (const chapter of science.slice(1, 4))
    await tick(db, scienceId, chapter, 1)

  const sheet = await sheetFor(app, today)
  const sheetScience = sheet.rows.find((r) => r.subjectId === scienceId)!

  // Two weeks of history means four chapters is two a week, so nine left is
  // 4.5 weeks — not nine weeks from a four-week denominator.
  expect(sheetScience.paceDays).toBe(MIN_PACE_HISTORY_DAYS)
  expect(sheetScience.tickedRecently).toBe(4)
  expect(sheetScience.tickedPerWeek).toBe(2)
  expect(sheetScience.chaptersLeft).toBe(science.length - 4)
  expect(sheetScience.projectedWeeksLeft).toBe(4.5)
  expect(sheetScience.projectedFinishDate).toBe(landsOn(today, 4.5))
  expect(paceLabel(sheetScience)!.endsWith('days after the exam')).toBe(true)

  // One subject, one tick history: the sheet's figure is the same two weeks.
  expect(sheet.pace).toEqual({
    windowDays: PACE_WINDOW_DAYS,
    days: MIN_PACE_HISTORY_DAYS,
    ticked: 4,
    perWeek: 2,
  })
})
