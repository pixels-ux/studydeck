import { expect, test } from 'bun:test'
import { addDays } from '../src/client/dates'
import { studiedSeconds, studyTotals } from '../src/client/session'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import type { Entry, StudySession } from '../src/shared/types'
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

const entryOf = (patch: Partial<Entry>): Entry => ({
  id: 'block',
  subjectId: null,
  title: 'Revision',
  kind: 'study',
  day: 0,
  startMin: 1080,
  endMin: 1140,
  room: '',
  plan: 'intensive',
  date: '2026-11-29',
  ...patch,
})

const sessionOf = (patch: Partial<StudySession>): StudySession => ({
  date: '2026-11-29',
  entryId: 'block',
  subjectId: null,
  plannedMin: 60,
  studiedMin: 25,
  updatedAt: 0,
  ...patch,
})

test('the timer counts the run in flight and stops it at the bell', () => {
  const now = 1_000_000_000
  // Paused: what was banked is the whole answer.
  expect(studiedSeconds({ studied: 300, startedAt: null, endsAt: null }, now)).toBe(300)
  // Running for a minute on top of five already banked.
  expect(
    studiedSeconds(
      { studied: 300, startedAt: now - 60_000, endsAt: now + 600_000 },
      now,
    ),
  ).toBe(360)
  // The countdown ended five minutes ago: the tab left open adds nothing.
  expect(
    studiedSeconds(
      { studied: 0, startedAt: now - 600_000, endsAt: now - 300_000 },
      now,
    ),
  ).toBe(300)
  // A run that has not started yet cannot take time off the total.
  expect(
    studiedSeconds({ studied: 120, startedAt: null, endsAt: now }, now),
  ).toBe(120)
})

test('planned and studied are counted over the same evenings', () => {
  const nights = ['2026-11-27', '2026-11-28']
  const entries = [
    entryOf({ id: 'a', date: '2026-11-27', startMin: 1080, endMin: 1140 }),
    entryOf({ id: 'b', date: '2026-11-28', kind: 'break', startMin: 1140, endMin: 1150 }),
    entryOf({ id: 'c', date: '2026-11-28', startMin: 1150, endMin: 1210 }),
    // Outside the window, so it is not part of the comparison.
    entryOf({ id: 'd', date: '2026-11-20', startMin: 1200, endMin: 1260 }),
  ]
  const sessions = [
    sessionOf({ date: '2026-11-27', entryId: 'a', studiedMin: 30 }),
    sessionOf({ date: '2026-11-28', entryId: 'c', studiedMin: 20 }),
    sessionOf({ date: '2026-11-20', entryId: 'd', studiedMin: 60 }),
  ]
  // Breaks are never study, and a night outside the window is left out.
  expect(studyTotals(entries, sessions, nights)).toEqual({
    plannedMin: 120,
    studiedMin: 50,
  })
})

test('the timer records minutes against the block it planned', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()

  const made = await call(app, '/api/subjects', 'POST', {
    name: 'Science',
    color: '#3f6b52',
    teacher: '',
    examDate: addDays(today, 30),
  })
  const subjectId = (await made.json()).subject.id as string

  const created = await call(app, '/api/entries', 'POST', {
    subjectId,
    title: 'Revision',
    kind: 'study',
    plan: 'intensive',
    date: today,
    startMin: 1080,
    endMin: 1140,
  })
  expect(created.status).toBe(201)
  const entryId = (await created.json()).entry.id as string

  const saved = await call(app, '/api/study-sessions', 'POST', {
    date: today,
    entryId,
    minutes: 25,
  })
  expect(saved.status).toBe(200)
  const session = (await saved.json()).session as StudySession
  expect(session.date).toBe(today)
  expect(session.entryId).toBe(entryId)
  expect(session.subjectId).toBe(subjectId)
  // The planned length comes from the block, not from the client.
  expect(session.plannedMin).toBe(60)
  expect(session.studiedMin).toBe(25)

  // Running the same block again replaces its minutes instead of adding a row.
  await call(app, '/api/study-sessions', 'POST', {
    date: today,
    entryId,
    minutes: 40,
  })
  const loaded = (await (await call(app, '/api/data')).json()) as {
    sessions: StudySession[]
  }
  const forBlock = loaded.sessions.filter((item) => item.entryId === entryId)
  expect(forBlock.length).toBe(1)
  expect(forBlock[0]!.studiedMin).toBe(40)
  expect(forBlock[0]!.plannedMin).toBe(60)

  // A block that is not here, a bad day and impossible minutes are refused.
  expect(
    (
      await call(app, '/api/study-sessions', 'POST', {
        date: today,
        entryId: 'not-a-block',
        minutes: 10,
      })
    ).status,
  ).toBe(404)
  expect(
    (
      await call(app, '/api/study-sessions', 'POST', {
        date: '29-11-2026',
        entryId,
        minutes: 10,
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await call(app, '/api/study-sessions', 'POST', {
        date: today,
        entryId,
        minutes: 5000,
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await call(app, '/api/study-sessions', 'POST', {
        date: today,
        entryId,
        minutes: -5,
      })
    ).status,
  ).toBe(400)
})

test('deleting a block takes the minutes timed against it', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const today = localToday()

  const made = await call(app, '/api/subjects', 'POST', {
    name: 'Science',
    color: '#3f6b52',
    teacher: '',
    examDate: addDays(today, 30),
  })
  const subjectId = (await made.json()).subject.id as string

  const block = async (title: string) => {
    const created = await call(app, '/api/entries', 'POST', {
      subjectId,
      title,
      kind: 'study',
      plan: 'intensive',
      date: today,
      startMin: 1080,
      endMin: 1140,
    })
    const id = (await created.json()).entry.id as string
    await call(app, '/api/study-sessions', 'POST', { date: today, entryId: id, minutes: 25 })
    return id
  }

  const gone = await block('Revision')
  const kept = await block('Revision, second sitting')

  const sessions = () =>
    db
      .prepare('SELECT entry_id FROM study_sessions ORDER BY entry_id')
      .all<{ entry_id: string }>()
      .then((rows) => rows.results.map((row) => row.entry_id))

  expect(await sessions()).toHaveLength(2)

  const deleted = await call(app, `/api/entries/${gone}`, 'DELETE')
  expect(deleted.status).toBe(200)

  // The row the timer wrote for that block is gone too, not left dangling.
  expect(await sessions()).toEqual([kept])
  // A block that is not here is still a 404, and the delete is not retried.
  expect((await call(app, `/api/entries/${gone}`, 'DELETE')).status).toBe(404)
})
