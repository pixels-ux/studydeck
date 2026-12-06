import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { scopedOwner } from '../src/server/db'

/** `tasks` from before `details`, with its key already in place. */
const OLDER_TASKS = `CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    due_date TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    done INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`

/** `sources` from before it stored the chapter its title was matched by. */
const OLDER_SOURCES = `CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'book',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`

/** `sources` that carries the chapter but is short of the kind. */
const SOURCES_WITHOUT_KIND = `CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    chapter TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`

/** `day_logs` from before the AI brief; it carries no key at all. */
const OLDER_DAY_LOGS = `CREATE TABLE day_logs (
    owner_sub TEXT NOT NULL,
    date TEXT NOT NULL,
    school TEXT NOT NULL DEFAULT '[]',
    coaching TEXT NOT NULL DEFAULT 'null',
    homework TEXT NOT NULL DEFAULT '[]',
    free_from INTEGER NOT NULL,
    free_until INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, date)
  )`

test('a file written before a column existed gets it, and keeps its rows', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'studydeck-columns-'))
  const file = join(folder, 'studydeck.db')
  const call = (app: ReturnType<typeof createApp>) =>
    app.request('http://localhost/api/data')

  // A workspace as this release leaves it, then two of its tables put back the
  // shape an older release wrote: one column short, keys where they were.
  const first = openDatabase(file)
  await call(createApp(first, {}))
  const notebook = (
    await first.prepare('SELECT id FROM notebooks LIMIT 1').first<{ id: string }>()
  )!.id
  const owner = scopedOwner(notebook)
  await first
    .prepare(
      "INSERT INTO tasks (id, owner_sub, title, created_at) VALUES ('t1', ?, 'Old task', 1)",
    )
    .bind(owner)
    .run()
  await first
    .prepare(
      "INSERT INTO day_logs (owner_sub, date, free_from, free_until, updated_at) VALUES (?, '2026-11-29', 960, 1200, 2)",
    )
    .bind(owner)
    .run()

  const asOlder = async (table: string, ddl: string, columns: string) => {
    await first.batch([
      first.prepare(`CREATE TABLE ${table}_old AS SELECT ${columns} FROM ${table}`),
      first.prepare(`DROP TABLE ${table}`),
      first.prepare(ddl),
      first.prepare(
        `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_old`,
      ),
      first.prepare(`DROP TABLE ${table}_old`),
    ])
  }
  await first.prepare('PRAGMA foreign_keys = OFF').run()
  await asOlder(
    'tasks',
    OLDER_TASKS,
    'id, owner_sub, subject_id, title, due_date, priority, done, created_at',
  )
  await asOlder(
    'day_logs',
    OLDER_DAY_LOGS,
    'owner_sub, date, school, coaching, homework, free_from, free_until, updated_at',
  )
  first.close()

  // Reopening has to add what the schema has and the file does not, without
  // losing the rows that are already there.
  const second = openDatabase(file)
  const response = await call(createApp(second, {}))
  expect(response.status).toBe(200)
  const columns = async (table: string) =>
    (
      await second
        .prepare(`PRAGMA table_info('${table}')`)
        .all<{ name: string }>()
    ).results.map((column) => column.name)
  expect(await columns('tasks')).toContain('details')
  expect(await columns('day_logs')).toContain('brief')
  expect(
    await second
      .prepare("SELECT title, details FROM tasks WHERE id = 't1'")
      .first(),
  ).toEqual({ title: 'Old task', details: '' })
  expect(
    (
      await second
        .prepare("SELECT brief FROM day_logs WHERE date = '2026-11-29'")
        .first<{ brief: string }>()
    )?.brief,
  ).toBe('')
  // The keys survive the rebuild, and nothing dangles.
  expect(
    (
      await second
        .prepare("PRAGMA foreign_key_list('tasks')")
        .all<{ table: string }>()
    ).results.map((key) => key.table),
  ).toEqual(['subjects'])
  expect(
    (await second.prepare('PRAGMA foreign_key_check').all()).results,
  ).toEqual([])
  second.close()
  rmSync(folder, { recursive: true, force: true })
})

test('the chapter backfill runs only when the chapter column is added', async () => {
  /** A workspace whose `sources` is put back an older shape, reopened so the
   * schema rebuilds it, and each row's stored chapter as it ends up. */
  const chaptersAfter = async (
    ddl: string,
    columns: string,
    rows: { id: string; title: string; chapter?: string }[],
  ) => {
    const folder = mkdtempSync(join(tmpdir(), 'studydeck-backfill-'))
    const file = join(folder, 'studydeck.db')
    const first = openDatabase(file)
    await createApp(first, {}).request('http://localhost/api/data')
    const owner = scopedOwner(
      (
        await first.prepare('SELECT id FROM notebooks LIMIT 1').first<{ id: string }>()
      )!.id,
    )
    await first.prepare('DROP TABLE sources').run()
    await first.prepare(ddl).run()
    for (const row of rows) {
      const values = [
        `'${row.id}'`,
        '?',
        `'${row.title}'`,
        "''",
        "'body'",
        ...(row.chapter === undefined ? [] : [`'${row.chapter}'`]),
        '1',
        '1',
      ]
      await first
        .prepare(`INSERT INTO sources (${columns}) VALUES (${values.join(', ')})`)
        .bind(owner)
        .run()
    }
    first.close()

    const second = openDatabase(file)
    await createApp(second, {}).request('http://localhost/api/data')
    const chapters = Object.fromEntries(
      (
        await second
          .prepare('SELECT id, chapter FROM sources ORDER BY id')
          .all<{ id: string; chapter: string }>()
      ).results.map((row) => [row.id, row.chapter]),
    )
    second.close()
    rmSync(folder, { recursive: true, force: true })
    return chapters
  }

  // Material from before chapters were stored was matched by its title, so the
  // title it already had is the chapter it was filed under.
  expect(
    await chaptersAfter(
      OLDER_SOURCES,
      'id, owner_sub, title, origin, body, created_at, updated_at',
      [{ id: 's0', title: 'Electricity' }],
    ),
  ).toEqual({ s0: 'Electricity' })

  // A rebuild for any other column is not the migration: a chapter the student
  // cleared stays cleared, and one already stored is untouched.
  expect(
    await chaptersAfter(
      SOURCES_WITHOUT_KIND,
      'id, owner_sub, title, origin, body, chapter, created_at, updated_at',
      [
        { id: 's0', title: 'Electricity', chapter: '' },
        { id: 's1', title: 'Life Processes', chapter: 'Life Processes' },
      ],
    ),
  ).toEqual({ s0: '', s1: 'Life Processes' })
})
