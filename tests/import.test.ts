import { expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { openDatabase } from '../src/node/sqlite'
import { ensureSchema, migrate, scopedOwner } from '../src/server/db.ts'
import { createApp } from '../src/server/app'
import type { SqlDatabase } from '../src/server/sql'
import { cardKey } from '../src/shared/revision'

const DATE = '2026-11-20'

function harness() {
  const db = openDatabase(':memory:')
  const app = createApp(db)
  const call = (
    path: string,
    method = 'GET',
    body?: unknown,
    notebook?: string,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        ...(notebook ? { 'x-notebook': notebook } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const data = async (notebook?: string) =>
    (await (await call('/api/data', 'GET', undefined, notebook)).json()) as WorkspaceData
  return { db, call, data }
}

type ExportPart = {
  notebook: { id: string; name: string }
  subjects: { title?: string; name?: string }[]
  entries: unknown[]
  tasks: unknown[]
  notes: { body: string }[]
  actions: { name: string; prompt: string }[]
  days: { date: string; school: { topic: string }[]; brief: string }[]
  syllabus: { chapter: string }[]
  sources: { title: string }[]
  library: { role: string; citations: { sourceTitle: string }[] }[]
  sessions: { date: string; entryId: string; studiedMin: number }[]
}

type ExportFile = {
  version: number
  profile: { classLevel: number } | null
  notebooks: ExportPart[]
}

/** One of everything a backup can hold, written straight to the table. */
async function seed(db: SqlDatabase, owner: string) {
  await db
    .prepare(
      `INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at)
       VALUES ('local', 10, '0,1,2,3,4', 480, 900, 45, 3, 111)`,
    )
    .run()
  await db
    .prepare(
      `INSERT INTO subjects (id, owner_sub, name, color, teacher, exam_date, created_at)
       VALUES ('sub-1', ?, 'Mathematics', '#3f6b52', 'Ms Rao', '', 112)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO entries (id, owner_sub, subject_id, title, kind, day, start_min, end_min, room, plan, date)
       VALUES ('ent-1', ?, 'sub-1', 'Mathematics', 'class', 0, 480, 525, 'Room 4', 'regular', '')`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO tasks (id, owner_sub, subject_id, title, due_date, priority, done, details, created_at)
       VALUES ('task-1', ?, 'sub-1', 'Exercise 4.2', '2026-11-25', 'normal', 0, '', 113)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO study_notes (id, owner_sub, subject_id, title, body, created_at, updated_at)
       VALUES ('note-1', ?, 'sub-1', 'Quadratics', 'x^2 + bx + c', 114, 114)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO ai_actions (id, owner_sub, name, prompt, created_at, updated_at)
       VALUES ('action-1', ?, 'Simplify', 'Explain this in plain words.', 114, 114)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO sources (id, owner_sub, subject_id, title, origin, body, created_at, updated_at)
       VALUES ('source-1', ?, 'sub-1', 'Chapter 3', 'Pasted', 'A quadratic equation looks like ax^2 + bx + c = 0.', 115, 115)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO library_messages (id, owner_sub, subject_id, role, body, citations, created_at)
       VALUES ('msg-1', ?, 'sub-1', 'student', 'What is a quadratic?', '[]', 116)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO library_messages (id, owner_sub, subject_id, role, body, citations, created_at)
       VALUES ('msg-2', ?, 'sub-1', 'assistant', 'An equation of degree two [1].',
        '[{"index":1,"sourceId":"source-1","sourceTitle":"Chapter 3"}]', 117)`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO day_logs (owner_sub, date, school, coaching, homework, free_from, free_until, brief, updated_at)
       VALUES (?, ?, '[{"subjectId":"sub-1","title":"Mathematics","topic":"Quadratic equations"}]',
        'null', '[]', 1080, 1290, 'Start with Exercise 4.2.', 118)`,
    )
    .bind(owner, DATE)
    .run()
  await db
    .prepare(
      `INSERT INTO syllabus_progress (owner_sub, subject_id, chapter, done_at)
       VALUES (?, 'sub-1', 'Quadratic equations', 119)`,
    )
    .bind(owner)
    .run()
  // Twenty-five of the block's sixty minutes actually ran that evening.
  await db
    .prepare(
      `INSERT INTO study_sessions (owner_sub, date, entry_id, subject_id, planned_min, studied_min, updated_at)
       VALUES (?, ?, 'ent-1', 'sub-1', 45, 25, 120)`,
    )
    .bind(owner, DATE)
    .run()
}

async function backupOf(db: SqlDatabase): Promise<ExportFile> {
  const app = createApp(db)
  const response = await app.request('http://localhost/api/export')
  return (await response.json()) as ExportFile
}

/** One server, two accounts: what a guest signs in and brings a file to. */
function accounts() {
  const db = openDatabase(':memory:')
  const app = createApp(db, {}, {
    getUser: (request) => {
      const sub = request.headers.get('x-test-user')
      return sub ? { sub } : null
    },
  })
  const call = (
    sub: string,
    path: string,
    method = 'GET',
    body?: unknown,
    notebook?: string,
  ) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        'x-test-user': sub,
        ...(notebook ? { 'x-notebook': notebook } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return { db, call }
}

/** A version 1 file: one notebook's data at the top level. */
function asVersionOne(file: ExportFile): Record<string, unknown> {
  const part = file.notebooks[0]!
  return {
    app: 'Studydeck',
    version: 1,
    profile: file.profile,
    subjects: part.subjects,
    entries: part.entries,
    tasks: part.tasks,
    notes: part.notes,
    actions: part.actions,
    days: part.days,
    syllabus: part.syllabus,
    sources: part.sources,
    library: part.library,
  }
}

test('a backup restores every notebook it holds', async () => {
  const source = harness()
  const sourceData = await source.data()
  const owner = scopedOwner(sourceData.notebookId)
  await seed(source.db, owner)
  const file = await backupOf(source.db)
  expect(file.version).toBe(7)
  expect(file.notebooks).toHaveLength(1)

  const target = harness()
  const response = await target.call('/api/import', 'POST', file)
  expect(response.status).toBe(200)
  const result = (await response.json()) as {
    added: Record<string, number>
    skipped: Record<string, number>
  }
  expect(result.added.subjects).toBe(1)
  expect(result.added.entries).toBe(1)
  expect(result.added.tasks).toBe(1)
  expect(result.added.notes).toBe(1)
  expect(result.added.actions).toBe(1)
  expect(result.added.sources).toBe(1)
  expect(result.added.library).toBe(2)
  expect(result.added.days).toBe(1)
  expect(result.added.syllabus).toBe(1)
  expect(result.added.sessions).toBe(1)
  expect(result.added.profile).toBe(1)

  const importedId = file.notebooks[0]!.notebook.id
  const data = await target.data(importedId)
  expect(data.notebooks.map((notebook) => notebook.name)).toEqual(['My notebook'])
  expect(data.profile?.classLevel).toBe(10)
  expect(data.subjects.map((subject) => subject.name)).toEqual(['Mathematics'])
  expect(data.entries).toHaveLength(1)
  expect(data.entries[0]?.id).toBe('ent-1')
  expect(data.entries[0]?.subjectId).toBe('sub-1')
  expect(data.tasks[0]?.title).toBe('Exercise 4.2')
  expect(data.notes[0]?.body).toBe('x^2 + bx + c')
  expect(data.actions[0]?.name).toBe('Simplify')
  expect(data.sources[0]?.title).toBe('Chapter 3')
  expect(data.library.map((message) => message.role)).toEqual([
    'student',
    'assistant',
  ])
  expect(data.library[1]?.citations[0]?.sourceTitle).toBe('Chapter 3')

  const saved = await backupOf(target.db)
  expect(saved.notebooks[0]?.days[0]?.date).toBe(DATE)
  expect(saved.notebooks[0]?.days[0]?.school[0]?.topic).toBe('Quadratic equations')
  expect(saved.notebooks[0]?.days[0]?.brief).toContain('Exercise 4.2')
  expect(saved.notebooks[0]?.syllabus[0]?.chapter).toBe('Quadratic equations')
  // The timed minutes came back with their block, not as an orphan row.
  expect(saved.notebooks[0]?.sessions[0]).toMatchObject({
    date: DATE,
    entryId: 'ent-1',
    studiedMin: 25,
  })
  expect(data.sessions[0]?.studiedMin).toBe(25)
})

test('a restored deck brings its cards, so the picker counts them', async () => {
  const source = harness()
  const saved = await source.call('/api/notes', 'POST', {
    title: 'Cells',
    body: 'Q: What is a cell?\nA: The unit of life.\n\nQ: What are chromosomes?\nA: Threads of DNA.',
  })
  expect(saved.status).toBe(201)
  const file = await backupOf(source.db)

  const target = harness()
  expect((await target.call('/api/import', 'POST', file)).status).toBe(200)
  const landed = await target.data()
  const notebooks = (await (await target.call('/api/notebooks')).json()) as {
    summaries: Record<string, { cardsDue: number }>
  }
  // Neither card has been answered, so both are waiting in the queue.
  expect(notebooks.summaries[landed.notebookId]?.cardsDue).toBe(2)
})

test('a backup read into another account brings its cards', async () => {
  /*
   * One server, two workspaces: a guest saves a deck, signs in, and reads the
   * file back into the account. The notebook the file came from still holds its
   * id, so the copy cannot reuse it — and the copy's cards must be counted.
   */
  const { db, call } = accounts()

  const made = (await (
    await call('guest-a', '/api/notebooks', 'POST', { name: 'Biology' })
  ).json()) as { notebook: { id: string; name: string } }
  const saved = await call(
    'guest-a',
    '/api/notes',
    'POST',
    {
      title: 'Cells',
      body: 'Q: What is a cell?\nA: The unit of life.\n\nQ: What are chromosomes?\nA: Threads of DNA.',
    },
    made.notebook.id,
  )
  expect(saved.status).toBe(201)
  const owner = scopedOwner(made.notebook.id, 'guest-a')
  const copied = (await (
    await call('guest-a', '/api/data', 'GET', undefined, made.notebook.id)
  ).json()) as WorkspaceData
  const noteId = copied.notes[0]!.id
  const answered = cardKey('What is a cell?')
  // One block, the minutes that ran against it, and a card answered once.
  await db
    .prepare(
      `INSERT INTO entries (id, owner_sub, subject_id, title, kind, day, start_min, end_min, room, plan, date)
       VALUES ('block-a', ?, NULL, 'Cell revision', 'study', 1, 600, 645, '', 'regular', '')`,
    )
    .bind(owner)
    .run()
  await db
    .prepare(
      `INSERT INTO study_sessions (owner_sub, date, entry_id, subject_id, planned_min, studied_min, updated_at)
       VALUES (?, ?, 'block-a', NULL, 45, 25, 120)`,
    )
    .bind(owner, DATE)
    .run()
  await db
    .prepare(
      `INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date, interval_days, ease, lapses, last_result, reviewed_at)
       VALUES (?, ?, ?, '2026-12-01', 3, 250, 0, 'good', 130)`,
    )
    .bind(owner, noteId, answered)
    .run()
  await db
    .prepare(
      `INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at)
       VALUES (?, ?, ?, 'good', ?, 130)`,
    )
    .bind(owner, noteId, answered, DATE)
    .run()
  const file = (await (
    await call('guest-a', '/api/export')
  ).json()) as ExportFile

  const answer = await call('user-b', '/api/import', 'POST', file)
  expect(answer.status).toBe(200)

  const books = (await (await call('user-b', '/api/notebooks')).json()) as {
    notebooks: { id: string; name: string }[]
    summaries: Record<string, { cardsDue: number }>
  }
  const landed = books.notebooks.find((book) => book.name === 'Biology')
  expect(landed?.id).toBeTruthy()
  expect(landed?.id).not.toBe(made.notebook.id)
  // Both cards are waiting in the queue, so the picker counts them.
  expect(books.summaries[landed!.id]?.cardsDue).toBe(2)

  const copy = (await (
    await call('user-b', '/api/data', 'GET', undefined, landed!.id)
  ).json()) as WorkspaceData
  const block = copy.entries[0]
  const note = copy.notes[0]!
  expect(block?.title).toBe('Cell revision')
  expect(block?.id).not.toBe('block-a')
  expect(note.id).not.toBe(noteId)
  // The minutes keep their block, and both answers keep their deck.
  expect(copy.sessions).toHaveLength(1)
  expect(copy.sessions[0]).toMatchObject({
    entryId: block!.id,
    studiedMin: 25,
  })
  const landedOwner = scopedOwner(landed!.id, 'user-b')
  const reviewed = await db
    .prepare('SELECT note_id FROM card_reviews WHERE owner_sub = ?')
    .bind(landedOwner)
    .all<{ note_id: string }>()
  const logged = await db
    .prepare('SELECT note_id FROM review_log WHERE owner_sub = ?')
    .bind(landedOwner)
    .all<{ note_id: string }>()
  expect(reviewed.results).toEqual([{ note_id: note.id }])
  expect(logged.results).toEqual([{ note_id: note.id }])
})

test('a backup with more ids than one lookup chunk still lands', async () => {
  /*
   * The collision check asks about the file's ids ninety at a time, so a file
   * that holds more must still be read whole: 150 notes whose ids the workspace
   * it came from is still using, every one of which needs a fresh id in the
   * copy and its cards counted.
   */
  const { db, call } = accounts()
  const made = (await (
    await call('guest-a', '/api/notebooks', 'POST', { name: 'Biology' })
  ).json()) as { notebook: { id: string } }
  const owner = scopedOwner(made.notebook.id, 'guest-a')
  const notes = 150
  for (let index = 0; index < notes; index += 1)
    await db
      .prepare(
        `INSERT INTO study_notes (id, owner_sub, title, body, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `note-big-${index}`,
        owner,
        `Note ${index}`,
        `Q: Question ${index}?\nA: Answer ${index}.`,
        index,
        index,
      )
      .run()
  const file = (await (
    await call('guest-a', '/api/export')
  ).json()) as ExportFile

  const answer = await call('user-b', '/api/import', 'POST', file)
  expect(answer.status).toBe(200)
  const added = (await answer.json()) as { added: { notes: number } }
  expect(added.added.notes).toBe(notes)

  const books = (await (await call('user-b', '/api/notebooks')).json()) as {
    notebooks: { id: string; name: string }[]
    summaries: Record<string, { cardsDue: number }>
  }
  const landed = books.notebooks.find((book) => book.name === 'Biology')
  expect(landed?.id).not.toBe(made.notebook.id)
  const copy = (await (
    await call('user-b', '/api/data', 'GET', undefined, landed!.id)
  ).json()) as WorkspaceData
  expect(copy.notes).toHaveLength(notes)
  const ids = new Set(copy.notes.map((note) => note.id))
  expect(ids.size).toBe(notes)
  // Not one id is the one the source workspace is still using.
  expect(ids.has('note-big-0')).toBe(false)
  expect(books.summaries[landed!.id]?.cardsDue).toBe(notes)
})

test('importing the same file twice adds nothing the second time', async () => {
  const source = harness()
  const sourceData = await source.data()
  await seed(source.db, scopedOwner(sourceData.notebookId))
  const file = await backupOf(source.db)

  const target = harness()
  expect((await target.call('/api/import', 'POST', file)).status).toBe(200)
  const again = await target.call('/api/import', 'POST', file)
  expect(again.status).toBe(200)
  const result = (await again.json()) as {
    added: Record<string, number>
    skipped: Record<string, number>
  }
  expect(Object.values(result.added).every((count) => count === 0)).toBe(true)
  expect(result.skipped.entries).toBe(1)
  expect(result.skipped.days).toBe(1)
  expect(result.skipped.sessions).toBe(1)
  expect(result.skipped.profile).toBe(1)

  const data = await target.data(file.notebooks[0]!.notebook.id)
  expect(data.subjects).toHaveLength(1)
  expect(data.entries).toHaveLength(1)
  expect(data.notebooks).toHaveLength(1)
})

test('a file written before timed minutes still loads', async () => {
  const source = harness()
  await seed(source.db, scopedOwner((await source.data()).notebookId))
  const file = (await backupOf(source.db)) as unknown as {
    version: number
    notebooks: Record<string, unknown>[]
  }
  // Version 3's file is the same backup without the timer's rows.
  for (const part of file.notebooks) delete part.sessions
  file.version = 3

  const target = harness()
  const response = await target.call('/api/import', 'POST', file)
  expect(response.status).toBe(200)
  const result = (await response.json()) as { added: Record<string, number> }
  expect(result.added.entries).toBe(1)
  expect(result.added.sessions).toBe(0)
})

test('a timed minute without its block is not brought back', async () => {
  const target = harness()
  const session = (entryId: string, studiedMin: number) => ({
    date: DATE,
    entryId,
    subjectId: null,
    plannedMin: 60,
    studiedMin,
    updatedAt: 130,
  })
  const file = {
    app: 'Studydeck',
    version: 4,
    notebooks: [
      {
        notebook: { id: 'book-9', name: 'Book 9', createdAt: 1 },
        entries: [
          {
            id: 'ent-9',
            subjectId: null,
            title: 'Revision',
            kind: 'study',
            plan: 'intensive',
            date: DATE,
            startMin: 1080,
            endMin: 1140,
            room: '',
          },
        ],
        sessions: [session('ent-9', 40), session('ent-gone', 10)],
      },
    ],
  }

  const response = await target.call('/api/import', 'POST', file)
  expect(response.status).toBe(200)
  const result = (await response.json()) as {
    added: Record<string, number>
    skipped: Record<string, number>
  }
  expect(result.added.sessions).toBe(1)
  expect(result.skipped.sessions).toBe(1)

  const data = await target.data('book-9')
  expect(data.sessions.map((row) => [row.entryId, row.studiedMin])).toEqual([
    ['ent-9', 40],
  ])
})

test('a subject with the same name is reused instead of duplicated', async () => {
  const source = harness()
  const sourceData = await source.data()
  await seed(source.db, scopedOwner(sourceData.notebookId))
  const file = await backupOf(source.db)

  const target = harness()
  const created = await target.call('/api/subjects', 'POST', {
    name: 'Mathematics',
    color: '#123456',
  })
  expect(created.status).toBe(201)
  const { subject } = (await created.json()) as { subject: { id: string } }

  const response = await target.call('/api/import', 'POST', asVersionOne(file))
  expect(response.status).toBe(200)
  const data = await target.data()
  expect(data.subjects).toHaveLength(1)
  expect(data.subjects[0]?.id).toBe(subject.id)
  expect(data.entries[0]?.subjectId).toBe(subject.id)
  expect(data.tasks[0]?.subjectId).toBe(subject.id)
})

test('a checked-in day and a saved class setup win over the file', async () => {
  const source = harness()
  const sourceData = await source.data()
  await seed(source.db, scopedOwner(sourceData.notebookId))
  const file = await backupOf(source.db)

  const target = harness()
  await target.call('/api/data')
  await target.db
    .prepare(
      `INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at)
       VALUES ('local', 9, '0,1,2', 500, 800, 40, 2, 900)`,
    )
    .run()
  const targetData = await target.data()
  await target.db
    .prepare(
      `INSERT INTO day_logs (owner_sub, date, school, coaching, homework, free_from, free_until, brief, updated_at)
       VALUES (?, ?, '[{"subjectId":null,"title":"Science","topic":"Own topic"}]', 'null', '[]', 1000, 1200, '', 901)`,
    )
    .bind(scopedOwner(targetData.notebookId), DATE)
    .run()

  const response = await target.call('/api/import', 'POST', asVersionOne(file))
  expect(response.status).toBe(200)
  const result = (await response.json()) as {
    added: Record<string, number>
    skipped: Record<string, number>
  }
  expect(result.skipped.profile).toBe(1)
  expect(result.skipped.days).toBe(1)

  const data = await target.data()
  expect(data.profile?.classLevel).toBe(9)
  const saved = await backupOf(target.db)
  const day = saved.notebooks.find((part) => part.notebook.id === data.notebookId)!
    .days[0]
  expect(day?.school[0]?.topic).toBe('Own topic')
})

test('notebooks stay apart when one is switched to', async () => {
  const { call, data } = harness()
  const first = await data()
  const created = await call('/api/notebooks', 'POST', { name: 'NEET prep' })
  expect(created.status).toBe(200)
  const { notebook } = (await created.json()) as {
    notebook: { id: string; name: string }
  }

  await call('/api/tasks', 'POST', {
    title: 'Only in NEET',
    dueDate: '2026-11-30',
    priority: 'normal',
    details: '',
    done: false,
  }, notebook.id)
  expect((await data(notebook.id)).tasks.map((task) => task.title)).toEqual([
    'Only in NEET',
  ])
  expect((await data(first.notebookId)).tasks).toHaveLength(0)

  // Both books travel together.
  const exported = (await (
    await call('/api/export')
  ).json()) as ExportFile
  expect(exported.notebooks.map((part) => part.notebook.name)).toEqual([
    'My notebook',
    'NEET prep',
  ])
  expect(exported.notebooks[1]?.tasks[0]).toMatchObject({ title: 'Only in NEET' })
})

test('data from before notebooks moves into the first notebook', async () => {
  const db = openDatabase(':memory:')
  await ensureSchema(db)
  // Put the file back the way an older Studydeck left it: rows owned by
  // "local", no notebook at all.
  await db.prepare('DELETE FROM notebooks').run()
  await db
    .prepare(
      `INSERT INTO subjects (id, owner_sub, name, color, teacher, exam_date, created_at)
       VALUES ('old-1', 'local', 'History', '#223344', '', '', 100)`,
    )
    .run()
  await db
    .prepare(
      `INSERT INTO study_notes (id, owner_sub, subject_id, title, body, created_at, updated_at)
       VALUES ('old-note', 'local', 'old-1', 'Revolution', '1789', 101, 101)`,
    )
    .run()

  await migrate(db)
  const data = (await (
    await createApp(db).request('http://localhost/api/data')
  ).json()) as WorkspaceData
  expect(data.notebooks.map((notebook) => notebook.name)).toEqual(['My notebook'])
  expect(data.notebookId).toBe(data.notebooks[0]!.id)
  expect(data.subjects.map((subject) => subject.name)).toEqual(['History'])
  expect(data.notes[0]?.title).toBe('Revolution')

  // A second run changes nothing.
  await migrate(db)
  expect((await (await createApp(db).request('http://localhost/api/data')).json() as WorkspaceData).notebooks).toHaveLength(1)
})

test('a file that is not a whole backup is refused', async () => {
  const target = harness()
  for (const body of [
    { app: 'Somewhere else', version: 1 },
    { app: 'Studydeck', version: 8 },
    { app: 'Studydeck', version: 2, notebooks: [] },
    { app: 'Studydeck', version: 2, notebooks: [{ notebook: { id: 'x' } }] },
    { app: 'Studydeck', version: 1, entries: 'everything' },
    {
      app: 'Studydeck',
      version: 1,
      days: [{ date: DATE, school: [], homework: [], freeFrom: 1200, freeUntil: 1100 }],
    },
    {
      app: 'Studydeck',
      version: 1,
      subjects: [{ id: 'not a valid id', name: 'Mathematics' }],
    },
    {
      app: 'Studydeck',
      version: 1,
      profile: { classLevel: 2, schoolDays: [0], schoolStart: 0, schoolEnd: 10, periodLength: 45, studyHours: 3 },
    },
  ]) {
    expect((await target.call('/api/import', 'POST', body)).status).toBe(400)
  }
  expect((await target.call('/api/import', 'POST', [])).status).toBe(400)
  expect(await target.data()).toMatchObject({ subjects: [], entries: [] })
})

test('a backup bigger than the ordinary request limit is accepted', async () => {
  const target = harness()
  const sources = Array.from({ length: 250 }, (_, index) => ({
    id: `big-${index}`,
    title: `Material ${index}`,
    origin: 'Pasted',
    body: `${index} ${'x'.repeat(1_500)}`,
    createdAt: index,
    updatedAt: index,
  }))
  const file = { app: 'Studydeck', version: 1, sources }
  expect(JSON.stringify(file).length).toBeGreaterThan(300 * 1024)

  const response = await target.call('/api/import', 'POST', file)
  expect(response.status).toBe(200)
  const result = (await response.json()) as { added: Record<string, number> }
  expect(result.added.sources).toBe(250)
  expect((await target.data()).sources).toHaveLength(250)
})
