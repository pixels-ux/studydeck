import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { addDays } from '../src/client/dates'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import {
  BASE_OWNER,
  NOTEBOOK_TABLES,
  OWNER_ONLY_TABLES,
  scopedOwner,
} from '../src/server/db'
import { localToday } from '../src/shared/today'

const call = (
  app: ReturnType<typeof createApp>,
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

/** Every scan deletes through here, so the meta-test can see which routes. */
const remove = (
  app: ReturnType<typeof createApp>,
  path: string,
  notebook?: string,
) => call(app, path, 'DELETE', undefined, notebook)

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

/**
 * One row in every table that moves with a notebook, so a delete cannot pass
 * because the table was never filled. The class setup and the AI key belong to
 * the whole install and are seeded too, so a check can say what must survive.
 */
async function seedEveryTable(
  db: ReturnType<typeof openDatabase>,
  app: ReturnType<typeof createApp>,
  notebookId: string,
  /** A second book of the same workspace needs ids of its own, and no install. */
  options: { suffix?: string; install?: boolean } = {},
) {
  const suffix = options.suffix ?? ''
  const owner = scopedOwner(notebookId)
  const today = localToday()
  const inBook = (path: string, method = 'GET', body?: unknown) =>
    call(app, path, method, body, notebookId)

  const subject = (
    (await (
      await inBook('/api/subjects', 'POST', { name: 'Science', color: '#3f6b52' })
    ).json()) as { subject: { id: string } }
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
  const task = (
    (await (
      await inBook('/api/tasks', 'POST', {
        title: 'Problem set',
        priority: 'normal',
      })
    ).json()) as { task: { id: string } }
  ).task
  const note = (
    (await (
      await inBook('/api/notes', 'POST', { title: 'Deck', body: 'Q: a?\nA: b.' })
    ).json()) as { note: { id: string } }
  ).note
  await inBook('/api/planner', 'POST', {
    date: today,
    title: 'Football practice',
    done: false,
  })
  const source = (
    (await (
      await inBook('/api/sources', 'POST', {
        title: 'Chapter',
        origin: 'Pasted',
        body: 'Some material.',
      })
    ).json()) as { source: { id: string } }
  ).source
  await inBook('/api/syllabus', 'POST', {
    subjectId: subject.id,
    chapter: 'Light',
    done: true,
  })
  // The tables no route writes on its own, straight into the file.
  await db
    .prepare(
      "INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date, interval_days, ease, lapses, last_result, reviewed_at) VALUES (?, ?, 'abc123', '2026-12-01', 1, 250, 0, 'good', 0)",
    )
    .bind(owner, note.id)
    .run()
  await db
    .prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'abc123', 'good', '2026-11-30', ?)",
    )
    .bind(owner, note.id, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO review_undo (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'abc123', 'good', '2026-11-30', ?)",
    )
    .bind(owner, note.id, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO day_logs (owner_sub, date, school, coaching, homework, free_from, free_until, brief, updated_at) VALUES (?, '2026-11-30', '[]', 'null', '[]', 960, 1200, '', ?)",
    )
    .bind(owner, Date.now())
    .run()
  // Two conversations: one filed under the subject, one not filed anywhere.
  const messages = {
    filed: `msg-filed${suffix}`,
    unfiled: `msg-unfiled${suffix}`,
  }
  const action = `action-seeded${suffix}`
  const filed: [string, string | null][] = [
    [messages.filed, subject.id],
    [messages.unfiled, null],
  ]
  for (const [id, subjectId] of filed)
    await db
      .prepare(
        "INSERT INTO library_messages (id, owner_sub, subject_id, role, body, citations, created_at) VALUES (?, ?, ?, 'student', 'Question', '[]', ?)",
      )
      .bind(id, owner, subjectId, Date.now())
      .run()
  await db
    .prepare(
      'INSERT INTO ai_actions (id, owner_sub, name, prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(action, owner, 'Action', 'Explain this chapter in full.', Date.now(), Date.now())
    .run()
  // What belongs to the install rather than the book, which no notebook delete
  // may take: the class setup and the saved AI key.
  if (options.install === false)
    return { owner, subject, entry, task, note, source, messages, action }
  await db
    .prepare(
      "INSERT INTO profiles (owner_sub, class_level, school_days, school_start, school_end, period_length, study_hours, setup_at) VALUES (?, 10, '0,1,2,3,4', 480, 900, 45, 3, 111)",
    )
    .bind(BASE_OWNER)
    .run()
  await db
    .prepare(
      "INSERT INTO ai_keys (owner_sub, provider, model, base_url, api_key, updated_at) VALUES (?, 'freebuff', '', '', '', 111)",
    )
    .bind(BASE_OWNER)
    .run()

  return {
    owner,
    subject,
    entry,
    task,
    note,
    source,
    messages,
    action,
  }
}

/**
 * The delete above only empties the tables it is told about, so the list has to
 * keep up with the schema. Any table that carries `owner_sub` is either scoped
 * to one notebook or to the whole install, and every one says which.
 */
test('every table with an owner is one a notebook delete empties', async () => {
  const db = openDatabase(':memory:')
  await call(createApp(db, {}), '/api/data')

  const tables = (
    await db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all<{ name: string }>()
  ).results
  const owned: string[] = []
  for (const { name } of tables) {
    const info = await db
      .prepare(`PRAGMA table_info("${name}")`)
      .all<{ name: string }>()
    if (info.results.some((column) => column.name === 'owner_sub')) owned.push(name)
  }

  // A new table that carries the owner and is in neither list fails here, and
  // so does a list entry whose table has gone.
  expect([...owned].sort()).toEqual(
    [...NOTEBOOK_TABLES, ...OWNER_ONLY_TABLES].sort(),
  )
  // The scan really read the file: the timer's table is in it.
  expect(owned).toContain('study_sessions')
})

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

  expect((await remove(app, `/api/subjects/${subjectId}`)).status).toBe(200)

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
      "INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date, interval_days, ease, lapses, last_result, reviewed_at) VALUES (?, ?, 'abc123', '2026-12-01', 1, 250, 0, 'good', 0)",
    )
    .bind(owner, noteId)
    .run()
  await db
    .prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'abc123', 'good', '2026-11-30', ?)",
    )
    .bind(owner, noteId, Date.now())
    .run()
  await db
    .prepare(
      "INSERT INTO review_undo (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES (?, ?, 'abc123', 'good', '2026-11-30', ?)",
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

  expect((await remove(app, `/api/notes/${noteId}`)).status).toBe(200)

  // A table added later that names a deck and forgets the cleanup fails here.
  expect(await columnsHolding(db, noteId)).toEqual([])
})

test('deleting a notebook keeps its rows for a few minutes, then the list empties them', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  await call(app, '/api/data')
  const created = await call(app, '/api/notebooks', 'POST', { name: 'Throwaway' })
  const notebookId = ((await created.json()) as { notebook: { id: string } }).notebook.id
  const owner = scopedOwner(notebookId)

  // One row in every table that carries the notebook's owner.
  await seedEveryTable(db, app, notebookId)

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

  expect((await remove(app, `/api/notebooks/${notebookId}`)).status).toBe(200)

  // The undo strip can still bring the whole book back, so nothing is gone
  // yet: the delete marks the book and leaves its rows where they are.
  expect(await columnsHolding(db, owner)).toContain('tasks.owner_sub')
  expect(await columnsHolding(db, notebookId)).toContain('notebooks.id')

  // Once the window has passed and the list is read again, it goes for good.
  await db
    .prepare('UPDATE notebooks SET deleted_at = 1 WHERE id = ?')
    .bind(notebookId)
    .run()
  await call(app, '/api/notebooks')
  expect(await columnsHolding(db, notebookId)).toEqual([])
  expect(await columnsHolding(db, owner)).toEqual([])
})

test('emptying a notebook leaves none of its rows in any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner } = await seedEveryTable(db, app, data.notebookId)

  // Every table that moves with the book holds a row for it, so a table this
  // route forgets leaves something behind and fails below.
  const before = await columnsHolding(db, owner)
  for (const table of NOTEBOOK_TABLES)
    expect(before).toContain(`${table}.owner_sub`)

  expect((await remove(app, '/api/workspace')).status).toBe(200)

  expect(await columnsHolding(db, owner)).toEqual([])
  // The book, the class setup and the AI key stay: this empties a notebook, it
  // does not make a new install.
  expect(await columnsHolding(db, BASE_OWNER)).toEqual([
    'ai_keys.owner_sub',
    'notebooks.owner_sub',
    'profiles.owner_sub',
  ])
})

test('clearing a library conversation leaves no message behind anywhere', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner, subject, messages } = await seedEveryTable(
    db,
    app,
    data.notebookId,
  )
  expect(await columnsHolding(db, messages.filed)).toEqual(['library_messages.id'])
  expect(await columnsHolding(db, messages.unfiled)).toEqual([
    'library_messages.id',
  ])

  // One subject's exchange goes. A table added later that names a message
  // fails here instead of keeping a row nothing can show.
  const cleared = await remove(
    app,
    `/api/library/messages?subjectId=${subject.id}`,
  )
  expect(cleared.status).toBe(200)
  expect(await columnsHolding(db, messages.filed)).toEqual([])
  // The unfiled conversation is a different one, and stays.
  expect(await columnsHolding(db, messages.unfiled)).toEqual([
    'library_messages.id',
  ])

  // Clearing what is not filed anywhere takes the rest, and nothing else.
  expect((await remove(app, '/api/library/messages')).status).toBe(200)
  expect(await columnsHolding(db, messages.unfiled)).toEqual([])
  const left = await columnsHolding(db, owner)
  for (const table of NOTEBOOK_TABLES.filter(
    (name) => name !== 'library_messages',
  ))
    expect(left).toContain(`${table}.owner_sub`)
  expect(left).not.toContain('library_messages.owner_sub')
})

test('a deleted subject takes its library conversation with it', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { subject, messages } = await seedEveryTable(db, app, data.notebookId)

  // The exchange is about the subject, so it cannot outlive it as an unfiled
  // conversation: the next clear of the unfiled chat would wipe it and say
  // nothing about where it went.
  expect((await remove(app, `/api/subjects/${subject.id}`)).status).toBe(200)
  expect(await columnsHolding(db, messages.filed)).toEqual([])
  // What was never filed is untouched, and the clear still only takes that.
  expect(await columnsHolding(db, messages.unfiled)).toEqual([
    'library_messages.id',
  ])
  expect((await remove(app, '/api/library/messages')).status).toBe(200)
  expect(await columnsHolding(db, messages.unfiled)).toEqual([])
})

/**
 * A copy of what `app` holds, written the way an older version of Studydeck
 * wrote it: version 3 had no timed minutes, and version 2 no review progress.
 */
async function olderCopy(
  app: ReturnType<typeof createApp>,
  version: number,
): Promise<string> {
  const file = JSON.parse(await (await call(app, '/api/export')).text()) as {
    version: number
    notebooks?: Record<string, unknown>[]
  }
  file.version = version
  for (const part of file.notebooks ?? []) {
    if (version < 4) delete part.sessions
    if (version < 5) delete part.planner
    if (version < 3) {
      delete part.reviews
      delete part.reviewLog
    }
  }
  if (version === 1) {
    // A version 1 file is one notebook with no notebook of its own: its rows
    // sit at the top and it lands on the book that is open.
    const [only] = file.notebooks ?? []
    delete only.notebook
    delete file.notebooks
    Object.assign(file, only)
  }
  return JSON.stringify(file)
}

/**
 * Restores a copy over a workspace filled with rows of its own, so every row
 * the scan looks for is one the replaced book really had.
 */
async function restoreScan(version: number) {
  // The copy: a workspace filled the same way, written out as that version.
  const source = openDatabase(':memory:')
  const sourceApp = createApp(source, {})
  const sourceBook = (
    (await (await call(sourceApp, '/api/data')).json()) as {
      notebookId: string
    }
  ).notebookId
  const copied = await seedEveryTable(source, sourceApp, sourceBook)
  const copy = await olderCopy(sourceApp, version)

  // The workspace it lands on: every table filled with rows of its own.
  const db = openDatabase(':memory:')
  const app = createApp(db, {}, {
    backups: {
      list: async () => [],
      read: async (_owner: string, name: string) =>
        name === 'copy.json' ? copy : null,
    },
  })
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const live = await seedEveryTable(db, app, data.notebookId)

  const restored = await call(app, '/api/backups/copy.json/restore', 'POST')
  expect(restored.status).toBe(200)

  // Every row of the replaced workspace is gone, whatever holds it: the
  // subject, the block, the minutes the timer ran, the task, the deck, the
  // material, and the notebook they were filed in.
  for (const id of [
    live.subject.id,
    live.entry.id,
    live.task.id,
    live.note.id,
    live.source.id,
    data.notebookId,
  ])
    expect(await columnsHolding(db, id)).toEqual([])
  // The rest have no id of their own, so a table added later that keeps one
  // of them under the replaced book fails here.
  expect(await columnsHolding(db, live.owner)).toEqual([])

  // What the copy holds is back, in the tables that version wrote. A copy
  // never carries the one-step undo, which is the last review, not history.
  // The card inventory is not in the file at all: it is rebuilt from the decks
  // the copy brings, so every version lands with one.
  const carried = NOTEBOOK_TABLES.filter(
    (name) =>
      name !== 'review_undo' &&
      (version >= 3 || !['card_reviews', 'review_log'].includes(name)) &&
      (version >= 4 || name !== 'study_sessions') &&
      (version >= 5 || name !== 'planner_items'),
  )
  const back = await columnsHolding(db, copied.owner)
  for (const table of carried) expect(back).toContain(`${table}.owner_sub`)
  for (const table of NOTEBOOK_TABLES.filter(
    (name) => !carried.includes(name),
  ))
    expect(back).not.toContain(`${table}.owner_sub`)
  const minutes = (
    await db
      .prepare('SELECT studied_min FROM study_sessions WHERE owner_sub = ?')
      .bind(copied.owner)
      .all<{ studied_min: number }>()
  ).results
  expect(minutes).toEqual(version >= 4 ? [{ studied_min: 15 }] : [])
  // And the notebook that came back is the copy's, not the replaced one.
  expect(await columnsHolding(db, sourceBook)).toEqual(['notebooks.id'])
}

for (const version of [4, 3, 2] as const)
  test(`restoring a version ${version} copy leaves nothing of the workspace it replaced`, async () => {
    await restoreScan(version)
  })

test('restoring a version 1 copy leaves nothing of the open book or the one beside it', async () => {
  // The copy: one notebook's rows, written the way version 1 wrote them.
  const source = openDatabase(':memory:')
  const sourceApp = createApp(source, {})
  const sourceBook = (
    (await (await call(sourceApp, '/api/data')).json()) as {
      notebookId: string
    }
  ).notebookId
  const copied = await seedEveryTable(source, sourceApp, sourceBook)
  const copy = await olderCopy(sourceApp, 1)

  // A workspace with two books: the one that is open, and one beside it.
  const db = openDatabase(':memory:')
  const app = createApp(db, {}, {
    backups: {
      list: async () => [],
      read: async (_owner: string, name: string) =>
        name === 'copy.json' ? copy : null,
    },
  })
  const open = (
    (await (await call(app, '/api/data')).json()) as { notebookId: string }
  ).notebookId
  const live = await seedEveryTable(db, app, open)
  const beside = (
    (await (
      await call(app, '/api/notebooks', 'POST', { name: 'Beside' })
    ).json()) as { notebook: { id: string } }
  ).notebook.id
  const other = await seedEveryTable(db, app, beside, {
    suffix: '-two',
    install: false,
  })

  // A version 1 file has no notebook of its own, so it lands on the open book.
  const restored = await call(
    app,
    '/api/backups/copy.json/restore',
    'POST',
    undefined,
    open,
  )
  expect(restored.status).toBe(200)

  // The open book keeps its name and loses every row it had, the book beside
  // it is gone whole, and the copy's own notebook is not resurrected next to
  // them: a row of the replaced workspace is in no column of any table.
  for (const id of [
    live.subject.id,
    live.entry.id,
    live.task.id,
    live.note.id,
    live.source.id,
    beside,
    sourceBook,
  ])
    expect(await columnsHolding(db, id)).toEqual([])
  for (const id of [
    other.subject.id,
    other.entry.id,
    other.task.id,
    other.note.id,
    other.source.id,
    other.action,
    other.messages.filed,
    other.messages.unfiled,
  ])
    expect(await columnsHolding(db, id)).toEqual([])
  // The book beside it owns nothing at all any more, and only the open book's
  // notebook row is left.
  expect(await columnsHolding(db, other.owner)).toEqual([])
  expect(await columnsHolding(db, open)).toEqual(['notebooks.id'])

  // What the copy holds lands under the open book, in the tables this version
  // wrote: no timed minutes, no review progress and no one-step undo. The card
  // inventory is rebuilt from the deck the copy brings, though it is not in the
  // file itself.
  const carried = NOTEBOOK_TABLES.filter(
    (name) =>
      ![
        'card_reviews',
        'review_log',
        'review_undo',
        'study_sessions',
        'planner_items',
      ].includes(name),
  )
  const landed = await columnsHolding(db, scopedOwner(open))
  for (const table of carried) expect(landed).toContain(`${table}.owner_sub`)
  for (const table of NOTEBOOK_TABLES.filter(
    (name) => !carried.includes(name),
  ))
    expect(landed).not.toContain(`${table}.owner_sub`)
  // The exchange the copy carried is here, not the one it replaced.
  expect(await columnsHolding(db, copied.messages.unfiled)).toEqual([
    'library_messages.id',
  ])
})

test('deleting a block leaves its id and its minutes in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner, entry } = await seedEveryTable(db, app, data.notebookId)
  // The block is named by the timetable and by the minutes timed against it.
  expect(await columnsHolding(db, entry.id)).toEqual([
    'entries.id',
    'study_sessions.entry_id',
  ])

  expect((await remove(app, `/api/entries/${entry.id}`)).status).toBe(200)

  expect(await columnsHolding(db, entry.id)).toEqual([])
  // The key took the minutes with the block; the rest of the book is untouched.
  const left = await columnsHolding(db, owner)
  expect(left).toContain('tasks.owner_sub')
  expect(left).toContain('study_notes.owner_sub')
  expect(left).not.toContain('study_sessions.owner_sub')
})

test('deleting a planner line leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const plan = (
    (await (
      await call(app, '/api/planner', 'POST', {
        date: localToday(),
        title: 'Football practice',
        done: false,
      })
    ).json()) as { item: { id: string } }
  ).item
  expect(await columnsHolding(db, plan.id)).toEqual(['planner_items.id'])

  expect((await remove(app, `/api/planner/${plan.id}`)).status).toBe(200)

  expect(await columnsHolding(db, plan.id)).toEqual([])
})

test('deleting a task leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner, task } = await seedEveryTable(db, app, data.notebookId)
  expect(await columnsHolding(db, task.id)).toEqual(['tasks.id'])

  expect((await remove(app, `/api/tasks/${task.id}`)).status).toBe(200)

  expect(await columnsHolding(db, task.id)).toEqual([])
  const left = await columnsHolding(db, owner)
  expect(left).toContain('study_notes.owner_sub')
  expect(left).not.toContain('tasks.owner_sub')
})

test('deleting a piece of material leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner, source } = await seedEveryTable(db, app, data.notebookId)
  expect(await columnsHolding(db, source.id)).toEqual(['sources.id'])

  expect((await remove(app, `/api/sources/${source.id}`)).status).toBe(200)

  expect(await columnsHolding(db, source.id)).toEqual([])
  // The library message that cited it keeps its stored title, not a live id.
  const left = await columnsHolding(db, owner)
  expect(left).toContain('library_messages.owner_sub')
  expect(left).not.toContain('sources.owner_sub')
})

test('deleting a saved action leaves its id in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  const { owner, action } = await seedEveryTable(db, app, data.notebookId)
  expect(await columnsHolding(db, action)).toEqual(['ai_actions.id'])

  expect((await remove(app, `/api/actions/${action}`)).status).toBe(200)

  expect(await columnsHolding(db, action)).toEqual([])
  const left = await columnsHolding(db, owner)
  expect(left).toContain('study_notes.owner_sub')
  expect(left).not.toContain('ai_actions.owner_sub')
})

test('forgetting the AI key leaves the key in no column of any table', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  await call(app, '/api/data')
  const key = 'sk-test-1234567890abcdef'
  const saved = await call(app, '/api/ai/settings', 'PUT', {
    provider: 'freebuff',
    apiKey: key,
  })
  expect(saved.status).toBe(200)
  // The key is stored once, and nothing else may keep a copy of it.
  expect(await columnsHolding(db, key)).toEqual(['ai_keys.api_key'])

  expect((await remove(app, '/api/ai/settings')).status).toBe(200)

  expect(await columnsHolding(db, key)).toEqual([])
  const settings = (await (await call(app, '/api/ai/settings')).json()) as {
    saved: unknown
  }
  expect(settings.saved).toBeNull()
})

test('removing a guest workspace leaves its rows in no table', async () => {
  const db = openDatabase(':memory:')
  const guest = `guest-${crypto.randomUUID()}`
  const app = createApp(db, {}, { getUser: () => ({ sub: guest, guest: true }) })
  const data = (await (await call(app, '/api/data')).json()) as {
    notebookId: string
  }
  await seedEveryTable(db, app, data.notebookId)
  const scoped = scopedOwner(data.notebookId, guest)
  expect(await columnsHolding(db, data.notebookId)).not.toEqual([])

  expect((await remove(app, '/api/guest')).status).toBe(200)

  // The notebook, its rows, the class setup and the AI key all belonged to the
  // guest workspace, so none of them may survive it.
  expect(await columnsHolding(db, data.notebookId)).toEqual([])
  expect(await columnsHolding(db, scoped)).toEqual([])
  expect(await columnsHolding(db, guest)).toEqual([])
  const left = await db
    .prepare('SELECT COUNT(*) AS n FROM notebooks WHERE owner_sub = ?')
    .bind(guest)
    .first<{ n: number }>()
  expect(left?.n).toBe(0)
})

/**
 * The scans above only cover the routes someone remembered to write one for, so
 * the list comes from the app itself: a delete route added later is missing
 * here until a scan deletes through it.
 */
test('every delete route has a schema-wide scan beside it', () => {
  const app = createApp(openDatabase(':memory:'), {})
  const routes = app.routes
    .filter((route) => route.method === 'DELETE')
    .map((route) => route.path)
  // Ten deletes today; a route that goes should take its scan with it.
  expect(routes.length).toBeGreaterThanOrEqual(10)

  // Whitespace goes, so a call wrapped over three lines reads the same here.
  const scans = readFileSync(
    new URL('./deleteCleanup.test.ts', import.meta.url),
    'utf8',
  ).replace(/\s+/g, '')
  const missing = routes.filter((path) => {
    // A scan fills the id in, so the route's `:id` is a `${` in the source.
    const marker = path.replace(/:[a-zA-Z]+/g, '${')
    const calls = ['`', "'"].map((quote) => `remove(app,${quote}${marker}`)
    return !calls.some((needle) => scans.includes(needle))
  })
  expect(missing).toEqual([])
})

/** The keys a delete leans on, read back from the schema that declares them. */
test('the schema keys every row that names a subject or a deck', async () => {
  const db = openDatabase(':memory:')
  await call(createApp(db, {}), '/api/data')
  const keys = async (table: string) =>
    (
      await db
        .prepare(`PRAGMA foreign_key_list('${table}')`)
        .all<{ table: string; from: string; on_delete: string }>()
    ).results
      .map((key) => `${key.table}.${key.from} ${key.on_delete}`)
      .sort()

  for (const table of ['entries', 'tasks', 'study_notes', 'sources'])
    expect(await keys(table)).toEqual(['subjects.subject_id SET NULL'])
  // A library exchange is about its subject, so it goes when the subject does
  // rather than sliding into the unfiled conversation.
  expect(await keys('library_messages')).toEqual([
    'subjects.subject_id CASCADE',
  ])
  expect(await keys('study_sessions')).toEqual([
    'entries.entry_id CASCADE',
    'subjects.subject_id SET NULL',
  ])
  // A tick cannot be filed under nothing, so it goes with its subject.
  expect(await keys('syllabus_progress')).toEqual([
    'subjects.subject_id CASCADE',
  ])
  for (const table of ['card_reviews', 'review_log', 'review_undo'])
    expect(await keys(table)).toEqual(['study_notes.note_id CASCADE'])
})

test('an older file gets the keys without losing the rows they allow', async () => {
  const db = openDatabase(':memory:')
  // The shape this app shipped before the keys: no foreign keys at all, with a
  // few rows pointing at subjects and decks that are already gone.
  await db.batch([
    db.prepare(
      "CREATE TABLE subjects (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, teacher TEXT NOT NULL DEFAULT '', exam_date TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)",
    ),
    db.prepare(
      "CREATE TABLE entries (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, subject_id TEXT, title TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, day INTEGER NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL, room TEXT NOT NULL DEFAULT '', plan TEXT NOT NULL, date TEXT NOT NULL DEFAULT '')",
    ),
    db.prepare(
      'CREATE TABLE study_notes (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, subject_id TEXT, title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ),
    db.prepare(
      "CREATE TABLE tasks (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, subject_id TEXT, title TEXT NOT NULL, due_date TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'normal', done INTEGER NOT NULL DEFAULT 0, details TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)",
    ),
    db.prepare(
      `CREATE TABLE card_reviews (owner_sub TEXT NOT NULL, note_id TEXT NOT NULL, card_key TEXT NOT NULL, due_date TEXT NOT NULL, interval_days INTEGER NOT NULL DEFAULT 0, ease INTEGER NOT NULL DEFAULT 250, lapses INTEGER NOT NULL DEFAULT 0, last_result TEXT NOT NULL DEFAULT '', reviewed_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner_sub, note_id, card_key))`,
    ),
    db.prepare(
      'CREATE TABLE review_log (owner_sub TEXT NOT NULL, note_id TEXT NOT NULL, card_key TEXT NOT NULL, result TEXT NOT NULL, day TEXT NOT NULL, reviewed_at INTEGER NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE syllabus_progress (owner_sub TEXT NOT NULL, subject_id TEXT NOT NULL, chapter TEXT NOT NULL, done_at INTEGER NOT NULL, PRIMARY KEY (owner_sub, subject_id, chapter))',
    ),
    db.prepare(
      "INSERT INTO subjects (id, owner_sub, name, color, created_at) VALUES ('sub-1', 'local', 'Science', '#3f6b52', 1)",
    ),
    db.prepare(
      "INSERT INTO entries (id, owner_sub, subject_id, kind, day, start_min, end_min, plan) VALUES ('kept', 'local', 'sub-1', 'study', 0, 1080, 1140, 'regular')",
    ),
    db.prepare(
      "INSERT INTO entries (id, owner_sub, subject_id, kind, day, start_min, end_min, plan) VALUES ('orphan', 'local', 'gone', 'study', 0, 1080, 1140, 'regular')",
    ),
    db.prepare(
      "INSERT INTO study_notes (id, owner_sub, subject_id, title, body, created_at, updated_at) VALUES ('note-1', 'local', 'sub-1', 'Deck', 'Q: a?' || char(10) || 'A: b.', 2, 2)",
    ),
    db.prepare(
      "INSERT INTO study_notes (id, owner_sub, subject_id, title, body, created_at, updated_at) VALUES ('note-2', 'local', 'gone', 'Old note', 'Still worth keeping.', 2, 2)",
    ),
    db.prepare(
      "INSERT INTO tasks (id, owner_sub, subject_id, title, created_at) VALUES ('task-1', 'local', 'gone', 'Old task', 2)",
    ),
    db.prepare(
      "INSERT INTO card_reviews (owner_sub, note_id, card_key, due_date) VALUES ('local', 'note-1', 'abc', '2026-11-30')",
    ),
    db.prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES ('local', 'note-1', 'abc', 'good', '2026-11-29', 3)",
    ),
    db.prepare(
      "INSERT INTO review_log (owner_sub, note_id, card_key, result, day, reviewed_at) VALUES ('local', 'gone', 'abc', 'good', '2026-11-29', 4)",
    ),
    db.prepare(
      "INSERT INTO syllabus_progress (owner_sub, subject_id, chapter, done_at) VALUES ('local', 'gone', 'Light', 5)",
    ),
  ])

  // Opening the app runs the schema, the rebuild and the notebook migration.
  const app = createApp(db, {})
  await call(app, '/api/data')

  // Adding a key takes the table apart, so the rows that point at it are still
  // here: the deck, its schedule and its answer. A key that dropped the table
  // with enforcement on would have taken them with it.
  const rows = async (table: string) =>
    (
      await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>()
    )?.n
  expect(await rows('study_notes')).toBe(2)
  expect(await rows('card_reviews')).toBe(1)
  expect(await rows('review_log')).toBe(1)
  // The keys arrived, on the tables that were taken apart to get them.
  const keyOn = async (table: string) =>
    (
      await db
        .prepare(`PRAGMA foreign_key_list('${table}')`)
        .all<{ table: string }>()
    ).results.map((key) => key.table)
  expect(await keyOn('entries')).toContain('subjects')
  expect(await keyOn('study_notes')).toContain('subjects')
  expect(await keyOn('card_reviews')).toContain('study_notes')
  // A subject that is gone unfiles the rows that name it instead of deleting
  // them: the block, the task and the old note keep their work.
  expect(
    (
      await db
        .prepare('SELECT id, subject_id FROM entries ORDER BY id')
        .all<{ id: string; subject_id: string | null }>()
    ).results,
  ).toEqual([
    { id: 'kept', subject_id: 'sub-1' },
    { id: 'orphan', subject_id: null },
  ])
  expect(
    (
      await db
        .prepare('SELECT subject_id FROM tasks')
        .all<{ subject_id: string | null }>()
    ).results,
  ).toEqual([{ subject_id: null }])
  expect(
    (
      await db
        .prepare("SELECT subject_id FROM study_notes WHERE id = 'note-2'")
        .all<{ subject_id: string | null }>()
    ).results,
  ).toEqual([{ subject_id: null }])
  // A tick and a deck's history have nothing left to keep, so those go.
  expect(await rows('syllabus_progress')).toBe(0)
  // The keys are live now, so the route can delete a kept block.
  expect((await remove(app, '/api/entries/kept')).status).toBe(200)
  expect(
    (await db.prepare('SELECT id FROM entries').all<{ id: string }>()).results,
  ).toEqual([{ id: 'orphan' }])
  // And the index a rebuilt table took with it is back.
  expect(
    (
      await db
        .prepare("PRAGMA index_list('entries')")
        .all<{ name: string }>()
    ).results.map((index) => index.name),
  ).toContain('entries_owner_plan')
})

test('a write that names a subject that is not here is refused', async () => {
  const db = openDatabase(':memory:')
  const app = createApp(db, {})
  await call(app, '/api/data')
  const subject = (
    (await (
      await call(app, '/api/subjects', 'POST', {
        name: 'Science',
        color: '#3f6b52',
      })
    ).json()) as { subject: { id: string } }
  ).subject
  const other = (
    (await (
      await call(app, '/api/notebooks', 'POST', { name: 'Other book' })
    ).json()) as { notebook: { id: string } }
  ).notebook
  const owner = scopedOwner(other.id)

  // One evening already planned, so a refused replace has something to keep.
  const planned = await call(
    app,
    '/api/entries/plan',
    'POST',
    {
      entries: [
        {
          subjectId: null,
          title: 'Planned',
          kind: 'study',
          plan: 'intensive',
          date: '2026-12-01',
          startMin: 1080,
          endMin: 1140,
        },
      ],
    },
    other.id,
  )
  expect(planned.status).toBe(200)

  const writes = (subjectId: string) =>
    [
      [
        '/api/entries',
        {
          subjectId,
          title: 'Block',
          kind: 'study',
          plan: 'intensive',
          date: '2026-12-01',
          startMin: 960,
          endMin: 1020,
        },
      ],
      ['/api/tasks', { subjectId, title: 'Task', priority: 'normal' }],
      ['/api/notes', { subjectId, title: 'Note', body: 'Body' }],
      [
        '/api/sources',
        { subjectId, title: 'Material', origin: 'Pasted', body: 'Text' },
      ],
      [
        '/api/entries/plan',
        {
          entries: [
            {
              subjectId,
              title: 'Plan',
              kind: 'study',
              plan: 'intensive',
              date: '2026-12-01',
              startMin: 720,
              endMin: 780,
            },
          ],
        },
      ],
      [
        '/api/entries/day',
        {
          date: '2026-12-01',
          entries: [
            {
              subjectId,
              title: 'Evening',
              kind: 'study',
              plan: 'intensive',
              date: '2026-12-01',
              startMin: 1200,
              endMin: 1260,
            },
          ],
        },
      ],
    ] as const

  // The subject of another book, and an id that never existed at all.
  for (const subjectId of [subject.id, crypto.randomUUID()])
    for (const [path, body] of writes(subjectId)) {
      const response = await call(app, path, 'POST', body, other.id)
      expect(response.status).toBe(404)
      expect(((await response.json()) as { error: string }).error).toBe(
        'Subject not found.',
      )
    }

  // Nothing was stored, and the evening a plan replace would have dropped is
  // still planned.
  const rows = async (table: string) =>
    (
      await db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_sub = ?`)
        .bind(owner)
        .first<{ n: number }>()
    )?.n
  expect(await rows('tasks')).toBe(0)
  expect(await rows('study_notes')).toBe(0)
  expect(await rows('sources')).toBe(0)
  expect(await rows('entries')).toBe(1)

  // An update is held to the same rule.
  const task = (
    (await (
      await call(
        app,
        '/api/tasks',
        'POST',
        { title: 'Real task', priority: 'normal' },
        other.id,
      )
    ).json()) as { task: { id: string } }
  ).task
  const patched = await call(
    app,
    `/api/tasks/${task.id}`,
    'PATCH',
    { subjectId: subject.id, title: 'Real task', priority: 'normal' },
    other.id,
  )
  expect(patched.status).toBe(404)
  expect(
    (
      await db
        .prepare('SELECT subject_id FROM tasks WHERE id = ?')
        .bind(task.id)
        .first<{ subject_id: string | null }>()
    )?.subject_id,
  ).toBeNull()
})
