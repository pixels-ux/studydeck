import { expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { subjectHealth } from '../src/client/subjectHealth'
import { addDays } from '../src/client/dates'
import { unitsFor } from '../src/shared/curriculum'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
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

const subject = async (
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

const lateTask = (app: ReturnType<typeof createApp>, subjectId: string, day: string) =>
  call(app, '/api/tasks', 'POST', {
    subjectId,
    title: 'Late work',
    dueDate: day,
    priority: 'normal',
    details: '',
    done: false,
  })

test('the revision sheet and the Subject health page rank subjects in the same order', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const today = localToday()
  const yesterday = addDays(today, -1)

  // English has more chapters left and one late task; Science has two late
  // tasks. Status alone would put Science first, its score puts English first —
  // so the two pages only agree if the sheet ranks by the same score.
  const englishId = await subject(app, 'English', addDays(today, 30))
  await lateTask(app, englishId, yesterday)

  const scienceId = await subject(app, 'Science', '')
  await lateTask(app, scienceId, yesterday)
  await lateTask(app, scienceId, yesterday)

  // Two subjects with nothing late: the nearer exam comes first, then the name.
  const historyId = await subject(app, 'History', addDays(today, 5))
  const chemistryId = await subject(app, 'Chemistry', '')

  const workspace = (await (
    await call(app, '/api/data')
  ).json()) as WorkspaceData
  const health = subjectHealth({
    subjects: workspace.subjects,
    syllabus: workspace.syllabus,
    tasks: workspace.tasks,
    classLevel: workspace.profile?.classLevel ?? 10,
    today,
    mistakes: workspace.mistakes,
  })

  const sheetResponse = await call(app, `/api/revision-sheet?today=${today}`)
  expect(sheetResponse.status).toBe(200)
  const sheet = (await sheetResponse.json()) as {
    rows: {
      subjectId: string
      subjectName: string
      score: number
      status: string
    }[]
  }

  const healthOrder = health.map((row) => row.subject.id)
  const sheetOrder = sheet.rows.map((row) => row.subjectId)

  expect(sheetOrder).toEqual(healthOrder)
  expect(sheetOrder).toEqual([
    englishId,
    scienceId,
    historyId,
    chemistryId,
  ])
  // The lead card on both pages takes the first row, so they name the same
  // subject to start with.
  expect(health[0]!.subject.name).toBe('English')
  expect(sheet.rows[0]!.subjectName).toBe('English')
  // The sheet's score is the health page's score, not a second calculation.
  expect(sheet.rows.map((row) => row.score)).toEqual(
    health.map((row) => row.score),
  )
  // The verdicts agree too: the sheet weighs the same score, so it no longer
  // has to call a subject on pace a watch.
  expect(sheet.rows.map((row) => row.status)).toEqual(
    health.map((row) => row.status),
  )
  expect(health[0]!.status).toBe('behind')
  expect(sheet.rows[0]!.status).toBe('behind')
})

test('a subject on pace reads the same on both pages', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const today = localToday()

  // Thirteen of Mathematics' fourteen chapters ticked with two months to the
  // exam: a tenth of a chapter a week, which is on pace, not a watch.
  const mathsId = await subject(app, 'Mathematics', addDays(today, 56))
  for (const chapter of unitsFor(10, 'Mathematics').slice(0, 13)) {
    const tick = await call(app, '/api/syllabus', 'POST', {
      subjectId: mathsId,
      chapter,
      done: true,
    })
    expect(tick.status).toBe(200)
  }

  const workspace = (await (
    await call(app, '/api/data')
  ).json()) as WorkspaceData
  const health = subjectHealth({
    subjects: workspace.subjects,
    syllabus: workspace.syllabus,
    tasks: workspace.tasks,
    classLevel: workspace.profile?.classLevel ?? 10,
    today,
    mistakes: workspace.mistakes,
  })

  const sheet = (await (
    await call(app, `/api/revision-sheet?today=${today}`)
  ).json()) as { rows: { subjectId: string; status: string }[] }

  expect(health[0]!.subject.id).toBe(mathsId)
  expect(health[0]!.status).toBe('steady')
  expect(sheet.rows[0]!.subjectId).toBe(mathsId)
  expect(sheet.rows[0]!.status).toBe('steady')
})
