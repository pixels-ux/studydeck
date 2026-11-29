import { expect, test } from 'bun:test'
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

type Sheet = {
  today: string
  rows: { subjectId: string; daysToExam: string | number; overdueTasks: number }[]
}

test('the calendar date is read in local time, so midnight is still today', () => {
  // Half past midnight local is the same calendar day whatever the offset is.
  expect(localToday(new Date(2026, 11, 4, 0, 30))).toBe('2026-12-04')
  // Just before midnight local has not rolled over yet.
  expect(localToday(new Date(2026, 0, 1, 23, 59))).toBe('2026-01-01')
  // Single-digit months and days keep their leading zero.
  expect(localToday(new Date(2026, 8, 9, 12, 0))).toBe('2026-09-09')
})

test('the revision sheet counts exam days and overdue work from the date it is given', async () => {
  const app = createApp(openDatabase(':memory:'), {})

  const subject = await call(app, '/api/subjects', 'POST', {
    name: 'Science',
    color: '#6a7f3f',
    teacher: 'Ms. Rao',
    examDate: '2026-12-05',
  })
  const subjectId = (await subject.json()).subject.id

  await call(app, '/api/tasks', 'POST', {
    subjectId,
    title: 'Lab record',
    dueDate: '2026-12-03',
    priority: 'normal',
    details: '',
    done: false,
  })

  const sheet = async (today: string) => {
    const response = await call(app, `/api/revision-sheet?today=${today}`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as Sheet
    const row = body.rows.find((item) => item.subjectId === subjectId)!
    return { body, row }
  }

  // The day before the exam: one day left, and the task from the 3rd is late.
  const before = await sheet('2026-12-04')
  expect(before.body.today).toBe('2026-12-04')
  expect(before.row.daysToExam).toBe(1)
  expect(before.row.overdueTasks).toBe(1)

  // Exam day itself.
  const onExam = await sheet('2026-12-05')
  expect(onExam.row.daysToExam).toBe(0)
  expect(onExam.row.overdueTasks).toBe(1)

  // Two days before the exam: the task due that day is not late yet.
  const dueDay = await sheet('2026-12-03')
  expect(dueDay.row.daysToExam).toBe(2)
  expect(dueDay.row.overdueTasks).toBe(0)

  // A date that is not a date falls back to this computer's own day.
  const fallback = await sheet('tomorrow')
  expect(fallback.body.today).toBe(localToday())
})
