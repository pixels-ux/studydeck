import { expect, test } from 'bun:test'
import { addDays } from '../src/client/dates'
import { studiedSeconds, studyTotals } from '../src/client/session'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { scopedOwner } from '../src/server/db'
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

/** The blocks the timer has minutes for, read from the file itself. */
const timedBlocks = async (db: ReturnType<typeof openDatabase>) =>
  (
    await db
      .prepare('SELECT entry_id FROM study_sessions ORDER BY entry_id')
      .all<{ entry_id: string }>()
  ).results.map((row) => row.entry_id)

/** A test app with a subject, a block maker and a timer that records minutes. */
const workspace = async () => {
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
  const block = async (patch: Record<string, unknown>) => {
    const created = await call(app, '/api/entries', 'POST', {
      subjectId,
      title: 'Revision',
      kind: 'study',
      plan: 'intensive',
      date: today,
      startMin: 1080,
      endMin: 1140,
      ...patch,
    })
    expect(created.status).toBe(201)
    const id = (await created.json()).entry.id as string
    const timed = await call(app, '/api/study-sessions', 'POST', {
      date: today,
      entryId: id,
      minutes: 20,
    })
    expect(timed.status).toBe(200)
    return id
  }
  return { db, app, today, subjectId, block }
}

test('replacing the revision plan takes the minutes timed against the old blocks', async () => {
  const { db, app, today, subjectId, block } = await workspace()

  await block({ date: today })
  await block({ date: today, startMin: 1140, endMin: 1200 })
  // A weekly block is not part of the evening plan and must keep its minutes.
  const weekly = await block({ plan: 'regular', day: 0, date: '' })

  expect(await timedBlocks(db)).toHaveLength(3)

  const replaced = await call(app, '/api/entries/plan', 'POST', {
    entries: [
      {
        subjectId,
        title: 'Revision',
        kind: 'study',
        plan: 'intensive',
        date: today,
        startMin: 1080,
        endMin: 1140,
      },
    ],
  })
  expect(replaced.status).toBe(200)

  // The old plan is replaced by new rows, so its minutes went with it.
  expect(await timedBlocks(db)).toEqual([weekly])
})

test('replacing one evening takes only that evening\'s minutes', async () => {
  const { db, app, today, subjectId, block } = await workspace()

  await block({ date: today })
  const tomorrow = await block({ date: addDays(today, 1) })

  const replaced = await call(app, '/api/entries/day', 'POST', {
    date: today,
    entries: [
      {
        subjectId,
        title: 'Revision',
        kind: 'study',
        plan: 'intensive',
        date: today,
        startMin: 1080,
        endMin: 1140,
      },
    ],
  })
  expect(replaced.status).toBe(200)

  // Only tonight was rebuilt; tomorrow's block still holds its own minutes.
  expect(await timedBlocks(db)).toEqual([tomorrow])
})

test('no block-removing path leaves minutes timed against a block that is gone', async () => {
  const { db, app, today, subjectId, block } = await workspace()

  /**
   * The rule this test exists for: a study_sessions row lives only while the
   * block it timed is here. Every path that removes blocks runs below and the
   * whole table is read after each one, so a path added later that forgets the
   * cleanup has to make this fail rather than quietly leave an orphan.
   */
  const orphans = async () =>
    (
      await db
        .prepare(
          `SELECT s.entry_id FROM study_sessions s
            WHERE NOT EXISTS (
              SELECT 1 FROM entries e
               WHERE e.id = s.entry_id AND e.owner_sub = s.owner_sub
            )`,
        )
        .all<{ entry_id: string }>()
    ).results.map((row) => row.entry_id)

  const input = (patch: Record<string, unknown> = {}) => ({
    subjectId,
    title: 'Revision',
    kind: 'study',
    plan: 'intensive',
    date: today,
    startMin: 1080,
    endMin: 1140,
    room: '',
    ...patch,
  })

  // Deleting one block: its timed row goes, the other block keeps its own.
  const deleted = await block({ title: 'Deleted block' })
  const kept = await block({ title: 'Kept block' })
  expect((await call(app, `/api/entries/${deleted}`, 'DELETE')).status).toBe(200)
  expect(await orphans()).toEqual([])
  expect(await timedBlocks(db)).toEqual([kept])

  // Replacing the whole plan: its blocks go, but the weekly block the plan
  // does not touch still has its minutes.
  const weekly = await block({ plan: 'regular', day: 0, date: '' })
  await block({ date: today, startMin: 1140, endMin: 1200 })
  const replacedPlan = await call(app, '/api/entries/plan', 'POST', {
    entries: [input({ startMin: 1200, endMin: 1260 })],
  })
  expect(replacedPlan.status).toBe(200)
  expect(await orphans()).toEqual([])
  expect(await timedBlocks(db)).toEqual([weekly])

  // Replacing one evening: only tonight's timed blocks go.
  const tomorrow = await block({ date: addDays(today, 1) })
  await block({ date: today, startMin: 1320, endMin: 1380 })
  const replacedDay = await call(app, '/api/entries/day', 'POST', {
    date: today,
    entries: [input({ startMin: 1260, endMin: 1320 })],
  })
  expect(replacedDay.status).toBe(200)
  expect(await orphans()).toEqual([])
  expect((await timedBlocks(db)).sort()).toEqual([tomorrow, weekly].sort())

  // Saving a fresh class setup replaces every block, so every timed row goes.
  const saved = await call(app, '/api/setup', 'POST', {
    classLevel: 10,
    schoolDays: [0, 1, 2, 3, 4],
    schoolStart: 480,
    schoolEnd: 870,
    periodLength: 45,
    studyHours: 3,
    subjects: [
      {
        key: 's0',
        name: 'Science',
        color: '#3f6b52',
        teacher: '',
        examDate: addDays(today, 30),
      },
    ],
    regular: [],
    revision: [input({ subjectId: 's0' })],
  })
  expect(saved.status).toBe(200)
  expect(await orphans()).toEqual([])
  expect(await timedBlocks(db)).toEqual([])
})

test('deleting a subject clears it from the minutes timed against its blocks', async () => {
  const { db, app, subjectId, block } = await workspace()
  const timed = await block({})

  const rows = async () =>
    (
      await db
        .prepare('SELECT entry_id, subject_id FROM study_sessions')
        .all<{ entry_id: string; subject_id: string | null }>()
    ).results

  expect(await rows()).toEqual([{ entry_id: timed, subject_id: subjectId }])
  expect((await call(app, `/api/subjects/${subjectId}`, 'DELETE')).status).toBe(200)

  // Nobody files minutes under a subject that is gone, so the row says the
  // same thing the block does: no subject, still timed.
  expect(await rows()).toEqual([{ entry_id: timed, subject_id: null }])
  const data = (await (await call(app, '/api/data')).json()) as {
    sessions: StudySession[]
  }
  expect(data.sessions).toMatchObject([{ entryId: timed, subjectId: null }])
})

/** Every column of every table in the file, so a new table is covered too. */
const allColumns = async (db: ReturnType<typeof openDatabase>) => {
  const tables = (
    await db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all<{ name: string }>()
  ).results
  const columns: string[] = []
  for (const { name } of tables) {
    const info = await db
      .prepare(`PRAGMA table_info("${name}")`)
      .all<{ name: string }>()
    for (const column of info.results) columns.push(`${name}.${column.name}`)
  }
  return columns
}

/** The columns holding this exact value, read from the file itself. */
const columnsHolding = async (
  db: ReturnType<typeof openDatabase>,
  value: string,
) => {
  const holding: string[] = []
  for (const column of await allColumns(db)) {
    const [table, name] = column.split('.') as [string, string]
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${name}" = ?`)
      .bind(value)
      .first<{ n: number }>()
    if (row?.n) holding.push(column)
  }
  return holding.sort()
}

test('deleting a subject leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const owner = scopedOwner(data.notebookId)
  const today = localToday()

  const made = await call(app, '/api/subjects', 'POST', {
    name: 'Science',
    color: '#3f6b52',
    teacher: '',
    examDate: addDays(today, 30),
  })
  const subjectId = (await made.json()).subject.id as string

  // One row in every place that can name a subject: a block and the minutes
  // timed against it, a task, a note, material, a tick and a library exchange.
  const created = await call(app, '/api/entries', 'POST', {
    subjectId,
    title: 'Revision',
    kind: 'study',
    plan: 'intensive',
    date: today,
    startMin: 1080,
    endMin: 1140,
  })
  const entryId = (await created.json()).entry.id as string
  await call(app, '/api/study-sessions', 'POST', { date: today, entryId, minutes: 20 })
  await call(app, '/api/tasks', 'POST', {
    subjectId,
    title: 'Problem set',
    priority: 'normal',
  })
  await call(app, '/api/notes', 'POST', { subjectId, title: 'Note', body: 'Body' })
  await call(app, '/api/sources', 'POST', {
    subjectId,
    title: 'Chapter',
    origin: 'Pasted',
    body: 'Some material.',
  })
  await call(app, '/api/syllabus', 'POST', { subjectId, chapter: 'Light', done: true })
  // The library conversation has no route without a provider, so the row an
  // answer would leave is written straight into the file.
  await db
    .prepare(
      "INSERT INTO library_messages (id, owner_sub, subject_id, role, body, citations, created_at) VALUES (?, ?, ?, 'student', 'Question', '[]', ?)",
    )
    .bind(crypto.randomUUID(), owner, subjectId, Date.now())
    .run()

  // The rows really do name the subject, so the check below cannot pass on an
  // empty file. (day_logs and citations hold snapshots, not columns, so they
  // are not part of this scan.)
  const named = [
    'entries.subject_id',
    'library_messages.subject_id',
    'sources.subject_id',
    'study_notes.subject_id',
    'study_sessions.subject_id',
    'syllabus_progress.subject_id',
    'tasks.subject_id',
  ]
  const before = await columnsHolding(db, subjectId)
  for (const column of named) expect(before).toContain(column)

  expect((await call(app, `/api/subjects/${subjectId}`, 'DELETE')).status).toBe(200)

  // A table added later that names a subject and forgets the cleanup fails
  // here, rather than leaving an id nothing can resolve.
  expect(await columnsHolding(db, subjectId)).toEqual([])
})

test('deleting a deck leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const owner = scopedOwner(data.notebookId)

  const made = await call(app, '/api/notes', 'POST', {
    title: 'Deck',
    body: 'Q: What is light?\nA: A wave and a particle.',
  })
  const noteId = ((await made.json()) as { note: { id: string } }).note.id

  // The deck's schedule, its answers and the one undo could take back.
  await db
    .prepare(
      "INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date, interval_days, ease, lapses, last_result, reviewed_at) VALUES (?, ?, 'card-1', '2026-12-01', 1, 250, 0, 'good', 0)",
    )
    .bind(owner, noteId)
    .run()
  await db
    .prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'card-1', 'good', '2026-11-30', ?)",
    )
    .bind(owner, noteId, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO review_undo (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'card-1', 'good', '2026-11-30', ?)",
    )
    .bind(owner, noteId, Date.now())
    .run()

  const named = [
    'card_reviews.note_id',
    'review_log.note_id',
    'review_undo.note_id',
    'study_notes.id',
  ]
  const before = await columnsHolding(db, noteId)
  for (const column of named) expect(before).toContain(column)

  expect((await call(app, `/api/notes/${noteId}`, 'DELETE')).status).toBe(200)

  // A table added later that names a deck and forgets the cleanup fails here.
  expect(await columnsHolding(db, noteId)).toEqual([])
})

test('deleting a notebook leaves none of its rows in any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  await call(app, '/api/data')
  const today = localToday()
  const created = await call(app, '/api/notebooks', 'POST', { name: 'Throwaway' })
  const notebookId = ((await created.json()) as { notebook: { id: string } }).notebook.id
  const owner = scopedOwner(notebookId)

  const inBook = (path: string, method = 'GET', body?: unknown) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        'x-notebook': notebookId,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  // One row in every table that carries the notebook's owner.
  const subject = (
    (await (await inBook('/api/subjects', 'POST', { name: 'Science', color: '#3f6b52' })).json()) as {
      subject: { id: string }
    }
  ).subject
  const entry = (
    (await (
      await inBook('/api/entries', 'POST', {
        subjectId: subject.id,
        title: 'Revision',
        kind: 'study',
        plan: 'intensive',
        date: today,
        startMin: 1080,
        endMin: 1140,
      })
    ).json()) as { entry: { id: string } }
  ).entry
  await inBook('/api/study-sessions', 'POST', {
    date: today,
    entryId: entry.id,
    minutes: 15,
  })
  await inBook('/api/tasks', 'POST', { title: 'Problem set', priority: 'normal' })
  const note = (
    (await (
      await inBook('/api/notes', 'POST', { title: 'Deck', body: 'Q: a?\nA: b.' })
    ).json()) as { note: { id: string } }
  ).note
  await inBook('/api/sources', 'POST', {
    title: 'Chapter',
    origin: 'Pasted',
    body: 'Some material.',
  })
  await inBook('/api/syllabus', 'POST', {
    subjectId: subject.id,
    chapter: 'Light',
    done: true,
  })
  await db
    .prepare(
      "INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date, interval_days, ease, lapses, last_result, reviewed_at) VALUES (?, ?, 'card-1', '2026-12-01', 1, 250, 0, 'good', 0)",
    )
    .bind(owner, note.id)
    .run()
  await db
    .prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'card-1', 'good', '2026-11-30', ?)",
    )
    .bind(owner, note.id, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO review_undo (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'card-1', 'good', '2026-11-30', ?)",
    )
    .bind(owner, note.id, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO day_logs (owner_sub, date, school, coaching, homework, free_from, free_until, brief, updated_at) VALUES (?, '2026-11-30', '[]', 'null', '[]', 960, 1200, '', ?)",
    )
    .bind(owner, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO library_messages (id, owner_sub, subject_id, role, body, citations, created_at) VALUES (?, ?, NULL, 'student', 'Question', '[]', ?)",
    )
    .bind(crypto.randomUUID(), owner, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO ai_actions (id, owner_sub, name, prompt, created_at, updated_at) VALUES (?, ?, 'Action', 'Prompt', ?, ?)",
    )
    .bind(crypto.randomUUID(), owner, Date.now(), Date.now())
    .run()

  // Every table whose rows move with the notebook, so the check below cannot
  // pass because a table was never filled.
  const named = [
    'ai_actions.owner_sub',
    'card_reviews.owner_sub',
    'day_logs.owner_sub',
    'entries.owner_sub',
    'library_messages.owner_sub',
    'review_log.owner_sub',
    'review_undo.owner_sub',
    'sources.owner_sub',
    'study_notes.owner_sub',
    'study_sessions.owner_sub',
    'subjects.owner_sub',
    'syllabus_progress.owner_sub',
    'tasks.owner_sub',
  ]
  const before = await columnsHolding(db, owner)
  for (const column of named) expect(before).toContain(column)
  expect(await columnsHolding(db, notebookId)).toContain('notebooks.id')

  expect((await call(app, `/api/notebooks/${notebookId}`, 'DELETE')).status).toBe(200)

  // The book's id and every row scoped to it are gone from every table.
  expect(await columnsHolding(db, notebookId)).toEqual([])
  expect(await columnsHolding(db, owner)).toEqual([])
})

test('the file carries the key that takes a block’s minutes with it', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  await call(app, '/api/data')

  const keys = (
    await db
      .prepare("PRAGMA foreign_key_list('study_sessions')")
      .all<{ table: string; from: string; to: string; on_delete: string }>()
  ).results
  expect(
    keys.map((key) => ({
      table: key.table,
      from: key.from,
      to: key.to,
      onDelete: key.on_delete,
    })),
  ).toEqual([{ table: 'entries', from: 'entry_id', to: 'id', onDelete: 'CASCADE' }])

  // Declaring it is not the same as enforcing it: a row for a block that is
  // not here cannot be written at all.
  await expect(
    db
      .prepare(
        `INSERT INTO study_sessions (owner_sub, date, entry_id, planned_min, studied_min, updated_at)
         VALUES ('local', '2026-11-29', 'not-a-block', 60, 10, 0)`,
      )
      .run(),
  ).rejects.toThrow('FOREIGN KEY')
})

test('a file written before the key is rebuilt on open, minus rows with no block', async () => {
  const db = openDatabase(':memory:')
  // The shape this app shipped before the key, holding one row whose block is
  // gone and one whose block is still here.
  await db.batch([
    db.prepare(`CREATE TABLE entries (
      id TEXT PRIMARY KEY,
      owner_sub TEXT NOT NULL,
      subject_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      day INTEGER NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      room TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL,
      date TEXT NOT NULL DEFAULT ''
    )`),
    db.prepare(`CREATE TABLE study_sessions (
      owner_sub TEXT NOT NULL,
      date TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      subject_id TEXT,
      planned_min INTEGER NOT NULL,
      studied_min INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner_sub, date, entry_id)
    )`),
    db.prepare(
      "INSERT INTO entries (id, owner_sub, kind, day, start_min, end_min, plan, date) VALUES ('kept', 'local', 'study', 0, 1080, 1140, 'intensive', '2026-11-29')",
    ),
    db.prepare(
      "INSERT INTO study_sessions (owner_sub, date, entry_id, planned_min, studied_min, updated_at) VALUES ('local', '2026-11-29', 'kept', 60, 20, 0)",
    ),
    db.prepare(
      "INSERT INTO study_sessions (owner_sub, date, entry_id, planned_min, studied_min, updated_at) VALUES ('local', '2026-11-29', 'gone', 60, 15, 0)",
    ),
  ])

  // Opening the app runs the schema and the one-time rebuild.
  const app = createApp(db, {})
  await call(app, '/api/data')

  const keys = (
    await db
      .prepare("PRAGMA foreign_key_list('study_sessions')")
      .all<{ table: string; on_delete: string }>()
  ).results
  expect(keys.map((key) => [key.table, key.on_delete])).toEqual([
    ['entries', 'CASCADE'],
  ])

  // The row with nothing to point at did not survive the rebuild.
  expect(
    (
      await db
        .prepare('SELECT entry_id FROM study_sessions')
        .all<{ entry_id: string }>()
    ).results,
  ).toEqual([{ entry_id: 'kept' }])

  // And the rebuilt table is live: deleting the block takes its minutes.
  expect((await call(app, '/api/entries/kept', 'DELETE')).status).toBe(200)
  expect(
    (
      await db.prepare('SELECT COUNT(*) AS n FROM study_sessions').first<{ n: number }>()
    )?.n,
  ).toBe(0)
})
