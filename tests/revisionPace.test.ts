import { expect, test } from 'bun:test'
import { addDays } from '../src/client/dates'
import type { RevisionSheetRow } from '../src/client/revisionSheet.types'
import { paceLabel } from '../src/client/revisionSheetView'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { unitsFor } from '../src/shared/curriculum'
import { PACE_WINDOW_DAYS } from '../src/shared/status'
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
  projectedWeeksLeft: 9,
  ...patch,
})

test('the pace line says whether the tick rate lands before the exam', () => {
  // Nine chapters at one a week against three weeks left: six weeks late.
  expect(
    paceLabel(row({ daysToExam: 21, weeksUntil: 3, projectedWeeksLeft: 9 })),
  ).toBe('1 a week, 6 weeks after the exam')
  // Eight chapters at 2.5 a week against ten weeks: comfortably early.
  expect(
    paceLabel(
      row({
        chaptersLeft: 8,
        daysToExam: 70,
        weeksUntil: 10,
        tickedPerWeek: 2.5,
        projectedWeeksLeft: 3.2,
      }),
    ),
  ).toBe('2.5 a week, 6.8 weeks before the exam')
  // A tenth of a week either way still counts as on time.
  expect(
    paceLabel(
      row({
        daysToExam: 21,
        weeksUntil: 3,
        tickedPerWeek: 3,
        projectedWeeksLeft: 3,
      }),
    ),
  ).toBe('3 a week, just in time for the exam')
  // No exam date: the projection is quoted in weeks, not against a deadline.
  expect(
    paceLabel(
      row({ tickedPerWeek: 2, projectedWeeksLeft: 4.5 }),
    ),
  ).toBe('2 a week, 4.5 weeks to finish')
  // Nothing left to tick, or no ticks at all recently.
  expect(paceLabel(row({ chaptersLeft: 0, chaptersDone: 13 }))).toBeNull()
  expect(
    paceLabel(
      row({ tickedRecently: 0, tickedPerWeek: 0, projectedWeeksLeft: null }),
    ),
  ).toBe('no chapters ticked recently')
})

test('the sheet projects the pace from the syllabus tick dates', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()

  const subject = async (name: string, examDate: string) => {
    const response = await call(app, '/api/subjects', 'POST', {
      name,
      color: '#3f6b52',
      teacher: '',
      examDate,
    })
    return (await response.json()).subject.id as string
  }

  // Four weeks back is the window, so a tick yesterday counts and a tick six
  // weeks ago does not.
  const tick = async (subjectId: string, chapter: string, daysAgo: number) =>
    db
      .prepare(
        `INSERT OR REPLACE INTO syllabus_progress (owner_sub, subject_id, chapter, done_at)
         SELECT owner_sub, id, ?, ? FROM subjects WHERE id = ?`,
      )
      .bind(chapter, Date.now() - daysAgo * 86_400_000, subjectId)
      .run()

  const science = unitsFor(10, 'Science')
  const english = unitsFor(10, 'English')

  const scienceId = await subject('Science', addDays(today, 21))
  for (const chapter of science.slice(0, 4)) await tick(scienceId, chapter, 2)

  const englishId = await subject('English', addDays(today, 70))
  for (const chapter of english.slice(0, 10)) await tick(englishId, chapter, 1)
  // Well outside the window, so this tick must not lift the pace.
  await tick(englishId, english[10]!, 45)

  const sheetResponse = await call(app, `/api/revision-sheet?today=${today}`)
  expect(sheetResponse.status).toBe(200)
  const sheet = (await sheetResponse.json()) as {
    rows: RevisionSheetRow[]
    pace: { windowDays: number; ticked: number; perWeek: number }
  }
  const sheetScience = sheet.rows.find((r) => r.subjectId === scienceId)!
  const sheetEnglish = sheet.rows.find((r) => r.subjectId === englishId)!

  // Science: four chapters in four weeks is one a week, and nine left takes
  // nine weeks against an exam three weeks away.
  expect(sheetScience.tickedRecently).toBe(4)
  expect(sheetScience.tickedPerWeek).toBe(1)
  expect(sheetScience.daysToExam).toBe(21)
  expect(sheetScience.weeksUntil).toBe(3)
  expect(sheetScience.chaptersLeft).toBe(science.length - 4)
  expect(sheetScience.projectedWeeksLeft).toBe(science.length - 4)
  expect(paceLabel(sheetScience)!.endsWith('after the exam')).toBe(true)

  // English: ten chapters in four weeks is 2.5 a week; the old tick is ignored.
  expect(sheetEnglish.tickedRecently).toBe(10)
  expect(sheetEnglish.tickedPerWeek).toBe(2.5)
  expect(paceLabel(sheetEnglish)!.endsWith('before the exam')).toBe(true)

  // The sheet's own pace is the same count, over the same window.
  expect(sheet.pace).toEqual({
    windowDays: PACE_WINDOW_DAYS,
    ticked: 14,
    perWeek: 3.5,
  })
})
