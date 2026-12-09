import { cardKey, parseCards } from '../shared/revision.ts'
import type {
  SourceKind,
  AiAction,
  Citation,
  DayCoaching,
  DayCovered,
  DayHomework,
  DayLog,
  Entry,
  EntryKind,
  LibraryMessage,
  Note,
  Notebook,
  Plan,
  PlannerItem,
  Priority,
  Profile,
  Source,
  StudySession,
  Subject,
  Task,
} from '../shared/types'
import type { SqlDatabase, SqlStatement } from './sql'

/**
 * The timer's rows: one per block per evening, pointing at the block itself.
 * The key is what stops a row outliving its block, on every path that removes
 * blocks rather than only on the ones that remember to clean up.
 */
const sessionTable = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} (
    owner_sub TEXT NOT NULL,
    date TEXT NOT NULL,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    planned_min INTEGER NOT NULL,
    studied_min INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, date, entry_id)
  )`

const schema = [
  `CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    teacher TEXT NOT NULL DEFAULT '',
    exam_date TEXT NOT NULL DEFAULT '',
    is_custom INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS subjects_owner ON subjects(owner_sub, created_at)`,
  `CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    day INTEGER NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    room TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS entries_owner_plan ON entries(owner_sub, plan, day, start_min)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    due_date TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    done INTEGER NOT NULL DEFAULT 0,
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner_sub, done, due_date)`,
  `CREATE TABLE IF NOT EXISTS planner_items (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS planner_owner ON planner_items(owner_sub, date)`,
  `CREATE INDEX IF NOT EXISTS planner_done ON planner_items(owner_sub, done)`,
  `CREATE TABLE IF NOT EXISTS study_notes (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS study_notes_owner ON study_notes(owner_sub, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ai_usage (
    owner_sub TEXT NOT NULL,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_sub, day)
  )`,
  `CREATE TABLE IF NOT EXISTS ai_keys (
    owner_sub TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'book',
    chapter TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sources_owner ON sources(owner_sub, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS library_messages (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    subject_id TEXT REFERENCES subjects(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    body TEXT NOT NULL,
    citations TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS library_messages_owner ON library_messages(owner_sub, subject_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_actions (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ai_actions_owner ON ai_actions(owner_sub, created_at)`,
  `CREATE TABLE IF NOT EXISTS day_logs (
    owner_sub TEXT NOT NULL,
    date TEXT NOT NULL,
    school TEXT NOT NULL DEFAULT '[]',
    coaching TEXT NOT NULL DEFAULT 'null',
    homework TEXT NOT NULL DEFAULT '[]',
    free_from INTEGER NOT NULL,
    free_until INTEGER NOT NULL,
    brief TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, date)
  )`,
  `CREATE TABLE IF NOT EXISTS syllabus_progress (
    owner_sub TEXT NOT NULL,
    subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    chapter TEXT NOT NULL,
    done_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, subject_id, chapter)
  )`,
  // What the session timer actually ran, so a planned evening can be read
  // against the one that happened. One row per block per evening.
  sessionTable('study_sessions'),
  `CREATE TABLE IF NOT EXISTS card_entries (
    owner_sub TEXT NOT NULL,
    note_id TEXT NOT NULL REFERENCES study_notes(id) ON DELETE CASCADE,
    card_key TEXT NOT NULL,
    PRIMARY KEY (owner_sub, note_id, card_key)
  )`,
  `CREATE INDEX IF NOT EXISTS card_entries_note ON card_entries(owner_sub, note_id)`,
  `CREATE TABLE IF NOT EXISTS card_reviews (
    owner_sub TEXT NOT NULL,
    note_id TEXT NOT NULL REFERENCES study_notes(id) ON DELETE CASCADE,
    card_key TEXT NOT NULL,
    due_date TEXT NOT NULL,
    interval_days INTEGER NOT NULL DEFAULT 0,
    ease INTEGER NOT NULL DEFAULT 250,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_result TEXT NOT NULL DEFAULT '',
    reviewed_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_sub, note_id, card_key)
  )`,
  `CREATE INDEX IF NOT EXISTS card_reviews_due ON card_reviews(owner_sub, due_date)`,
  `CREATE TABLE IF NOT EXISTS review_log (
    owner_sub TEXT NOT NULL,
    note_id TEXT NOT NULL REFERENCES study_notes(id) ON DELETE CASCADE,
    card_key TEXT NOT NULL,
    result TEXT NOT NULL,
    day TEXT NOT NULL,
    reviewed_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS review_log_day ON review_log(owner_sub, day)`,
  `CREATE INDEX IF NOT EXISTS review_log_at ON review_log(owner_sub, reviewed_at)`,
  // The one answer the Review screen can take back, with what the card looked
  // like before it, so an undo restores the schedule instead of guessing.
  `CREATE TABLE IF NOT EXISTS review_undo (
    owner_sub TEXT PRIMARY KEY,
    note_id TEXT NOT NULL REFERENCES study_notes(id) ON DELETE CASCADE,
    card_key TEXT NOT NULL,
    result TEXT NOT NULL,
    day TEXT NOT NULL,
    reviewed_at INTEGER NOT NULL,
    had_before INTEGER NOT NULL DEFAULT 0,
    due_date TEXT NOT NULL DEFAULT '',
    interval_days INTEGER NOT NULL DEFAULT 0,
    ease INTEGER NOT NULL DEFAULT 250,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_result TEXT NOT NULL DEFAULT '',
    prev_reviewed_at INTEGER NOT NULL DEFAULT 0
  )`,
  // A book deleted by mistake is kept, whole, until its undo window passes:
  // `deleted_at` hides it from every list, and the next list read empties it.
  `CREATE TABLE IF NOT EXISTS notebooks (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS notebooks_owner ON notebooks(owner_sub, created_at)`,
  `CREATE TABLE IF NOT EXISTS profiles (
    owner_sub TEXT PRIMARY KEY,
    class_level INTEGER NOT NULL,
    school_days TEXT NOT NULL,
    school_start INTEGER NOT NULL,
    school_end INTEGER NOT NULL,
    period_length INTEGER NOT NULL,
    study_hours REAL NOT NULL,
    setup_at INTEGER NOT NULL
  )`,
  // Automatic copies of a whole workspace, for the hosted app where there is no
  // folder beside a data file to write them into. A copy can be several
  // megabytes, so its body is split into parts; the index row is written last,
  // so a copy is only listed once it is whole. Both belong to the base owner
  // (the account or guest), not to one notebook.
  `CREATE TABLE IF NOT EXISTS backup_copies (
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    written_at INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    part_count INTEGER NOT NULL,
    notebooks TEXT NOT NULL DEFAULT '[]',
    summary TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (owner_sub, name)
  )`,
  `CREATE INDEX IF NOT EXISTS backup_copies_owner ON backup_copies(owner_sub, written_at DESC)`,
  `CREATE TABLE IF NOT EXISTS backup_parts (
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    part INTEGER NOT NULL,
    body TEXT NOT NULL,
    written_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, name, part)
  )`,
]

/** The app trusts this computer; a notebook is a second book, not an account. */
export const BASE_OWNER = 'local'

/** Rows belong to one notebook, so every existing owner check scopes them. */
export const scopedOwner = (notebookId: string, baseOwner = BASE_OWNER): string =>
  `${baseOwner}:${notebookId}`

/** Tables whose rows move with their notebook. Profile and AI settings stay. */
export const NOTEBOOK_TABLES = [
  'subjects',
  'entries',
  'tasks',
  'planner_items',
  'study_notes',
  'card_entries',
  'card_reviews',
  'review_log',
  'review_undo',
  'ai_actions',
  'sources',
  'library_messages',
  'day_logs',
  'syllabus_progress',
  'study_sessions',
]

/** How long a deleted notebook stays recoverable before it is finally removed. */
export const NOTEBOOK_UNDO_MS = 10 * 60_000

/**
 * The tables that belong to this computer rather than one notebook: the books
 * themselves, the class setup, and the AI key with its daily count. Every table
 * carrying `owner_sub` is in one of these two lists; a test holds the schema to
 * it, so a new per-notebook table cannot quietly escape the notebook delete.
 */
export const OWNER_ONLY_TABLES = [
  'ai_keys',
  'ai_usage',
  'backup_copies',
  'backup_parts',
  'notebooks',
  'profiles',
]

/**
 * An earlier copy of Studydeck has rows but no notebook, so the first run after
 * this version gathers them into one notebook instead of hiding them.
 */
export async function migrate(db: SqlDatabase): Promise<void> {
  const existing = await db
    .prepare(
      'SELECT id FROM notebooks WHERE owner_sub = ? ORDER BY created_at ASC LIMIT 1',
    )
    .bind(BASE_OWNER)
    .first<{ id: string }>()
  if (existing) return

  const id = crypto.randomUUID()
  const statements = [
    db
      .prepare(
        'INSERT INTO notebooks (id, owner_sub, name, created_at) VALUES (?, ?, ?, ?)',
      )
      .bind(id, BASE_OWNER, 'My notebook', Date.now()),
    ...NOTEBOOK_TABLES.map((table) =>
      db
        .prepare(`UPDATE ${table} SET owner_sub = ? WHERE owner_sub = ?`)
        .bind(scopedOwner(id), BASE_OWNER),
    ),
  ]
  await db.batch(statements)
}

/**
 * A table that has to point at a parent, with what a rebuild does to the rows
 * the new key would not take as they are.
 */
type Key = {
  table: string
  /** What the table has to point at, and what its key does when that goes. */
  keys: { parent: string; on: 'CASCADE' | 'SET NULL' }[]
  /** Rows the key would refuse, which go. */
  purge?: string
  /** A reference the key would clear, so the row stays and loses the id. */
  unfiles?: { column: string; parent: string }
}

/** The rows a table has left pointing at a parent that is gone. */
const missingParent = (column: string, parent: string) =>
  `${column} IS NOT NULL AND ${column} NOT IN (SELECT id FROM ${parent})`

/**
 * Rows that name a subject. The student's own work loses the id and stays; an
 * exchange that is about the subject goes with it, as a tick does.
 */
const filedSubject = (
  table: string,
  on: 'CASCADE' | 'SET NULL' = 'SET NULL',
): Key =>
  on === 'CASCADE'
    ? {
        table,
        keys: [{ parent: 'subjects', on }],
        // The key refuses an id that is gone, so an old row is not copied.
        purge: missingParent('subject_id', 'subjects'),
      }
    : {
        table,
        keys: [{ parent: 'subjects', on }],
        // The key clears this one, so a row keeps its work and loses the id.
        unfiles: { column: 'subject_id', parent: 'subjects' },
      }

const filedNote = (table: string): Key => ({
  table,
  keys: [{ parent: 'study_notes', on: 'CASCADE' }],
  // The key deletes these with their deck, so only the ones with a deck stay.
  purge: missingParent('note_id', 'study_notes'),
})

/**
 * The keys every table carries. A file that predates one of them is rebuilt
 * once: SQLite cannot add a foreign key to a table that is already there.
 */
const KEYS: Key[] = [
  filedSubject('entries'),
  filedSubject('tasks'),
  filedSubject('study_notes'),
  filedSubject('sources'),
  filedSubject('library_messages', 'CASCADE'),
  {
    table: 'syllabus_progress',
    keys: [{ parent: 'subjects', on: 'CASCADE' }],
    purge: 'subject_id NOT IN (SELECT id FROM subjects)',
  },
  // The timer's row goes with its block, and keeps no subject of its own.
  {
    table: 'study_sessions',
    keys: [
      { parent: 'entries', on: 'CASCADE' },
      { parent: 'subjects', on: 'SET NULL' },
    ],
    // Minutes with no block to point at are dropped; a subject that is gone
    // only unfiles them.
    purge: missingParent('entry_id', 'entries'),
    unfiles: { column: 'subject_id', parent: 'subjects' },
  },
  filedNote('card_reviews'),
  filedNote('review_log'),
  filedNote('review_undo'),
]

/** The schema's own CREATE TABLE for a name, so a rebuild cannot drift from it. */
function tableDdl(table: string, name = table): string {
  const marker = `CREATE TABLE IF NOT EXISTS ${table} (`
  const sql = schema.find((entry) => entry.startsWith(marker))
  if (!sql) throw new Error(`No schema entry for ${table}`)
  return sql.replace(marker, `CREATE TABLE IF NOT EXISTS ${name} (`)
}

/**
 * A file written before a table carried its keys holds one SQLite will not
 * take a foreign key onto, so the table is rebuilt once. What happens to a row
 * whose parent is already gone is the new key's own doing: a reference it
 * would clear is cleared, and a row it would refuse is not copied.
 */
async function keyTables(db: SqlDatabase): Promise<void> {
  const pending: Key[] = []
  for (const key of KEYS) {
    const keys = await db
      .prepare(`PRAGMA foreign_key_list('${key.table}')`)
      .all<{ table: string; on_delete: string }>()
    // A key onto the right table that clears where it should delete counts as
    // missing too, so a shipped file picks up the change.
    const held = new Map(keys.results.map((row) => [row.table, row.on_delete]))
    if (!key.keys.every((want) => held.get(want.parent) === want.on))
      pending.push(key)
  }
  if (pending.length === 0) return

  // Dropping a table with enforcement on would take the rows that point at it
  // with it, so the copy runs with the keys off and turns them back on.
  await db.prepare('PRAGMA foreign_keys = OFF').run()
  try {
    for (const key of pending) {
      const staged = `${key.table}_keyed`
      const columns = (
        await db
          .prepare(`PRAGMA table_info('${key.table}')`)
          .all<{ name: string }>()
      ).results.map((column) => column.name)
      const list = columns.join(', ')
      // A row the key would clear is kept and unfiled; one it would refuse
      // (a deck's history, a tick) goes before the copy.
      const settle: SqlStatement[] = []
      if (key.purge)
        settle.push(db.prepare(`DELETE FROM ${key.table} WHERE ${key.purge}`))
      if (key.unfiles)
        settle.push(
          db.prepare(
            `UPDATE ${key.table} SET ${key.unfiles.column} = NULL WHERE ${missingParent(
              key.unfiles.column,
              key.unfiles.parent,
            )}`,
          ),
        )
      await db.batch([
        ...settle,
        db.prepare(`DROP TABLE IF EXISTS ${staged}`),
        db.prepare(tableDdl(key.table, staged)),
        db.prepare(
          `INSERT INTO ${staged} (${list}) SELECT ${list} FROM ${key.table}`,
        ),
        db.prepare(`DROP TABLE ${key.table}`),
        db.prepare(`ALTER TABLE ${staged} RENAME TO ${key.table}`),
      ])
    }
    // A dropped table takes its indexes with it; the schema puts them back.
    await db.batch(
      schema
        .filter((sql) => sql.startsWith('CREATE INDEX'))
        .map((sql) => db.prepare(sql)),
    )
  } finally {
    await db.prepare('PRAGMA foreign_keys = ON').run()
  }
}

/** The column names a CREATE TABLE declares, in the order the schema has them. */
function ddlColumns(ddl: string): string[] {
  const body = ddl.slice(ddl.indexOf('(') + 1, ddl.lastIndexOf(')'))
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const character of body) {
    if (character === '(') depth += 1
    if (character === ')') depth -= 1
    if (character === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += character
  }
  parts.push(current)
  return parts
    .map((part) => part.trim().split(/\s+/)[0] ?? '')
    .filter(
      (name) =>
        name &&
        !['PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN', 'CONSTRAINT'].includes(name),
    )
}

/** Every table in the schema and the columns it is supposed to have. */
const SCHEMA_TABLES = schema.flatMap((sql) => {
  const match = /^CREATE TABLE IF NOT EXISTS (\w+) \(/.exec(sql)
  return match ? [{ table: match[1]!, columns: ddlColumns(sql) }] : []
})

/**
 * A file written before a column was added keeps the table it had: CREATE TABLE
 * IF NOT EXISTS never alters one, so every query that names the new column would
 * fail. Each table the schema has moved on from is rebuilt from the schema's own
 * definition, copying the columns both hold, so the new column takes its
 * default and no row is lost. A new column therefore has to be nullable or carry
 * a default, and no key can be one.
 */
async function addColumns(db: SqlDatabase): Promise<void> {
  const pending: { table: string; shared: string[]; added: string[] }[] = []
  for (const { table, columns } of SCHEMA_TABLES) {
    const held = (
      await db.prepare(`PRAGMA table_info('${table}')`).all<{ name: string }>()
    ).results.map((column) => column.name)
    const added = columns.filter((name) => !held.includes(name))
    if (added.length === 0) continue
    pending.push({
      table,
      added,
      shared: columns.filter((name) => held.includes(name)),
    })
  }
  if (pending.length === 0) return

  // Dropping a table with enforcement on would take the rows that point at it
  // with it, so the rebuild runs with the keys off and turns them back on.
  await db.prepare('PRAGMA foreign_keys = OFF').run()
  try {
    for (const { table, shared } of pending) {
      const staged = `${table}_columns`
      const list = shared.join(', ')
      await db.batch([
        db.prepare(`DROP TABLE IF EXISTS ${staged}`),
        db.prepare(tableDdl(table, staged)),
        ...(shared.length
          ? [
              db.prepare(
                `INSERT INTO ${staged} (${list}) SELECT ${list} FROM ${table}`,
              ),
            ]
          : []),
        db.prepare(`DROP TABLE ${table}`),
        db.prepare(`ALTER TABLE ${staged} RENAME TO ${table}`),
      ])
    }
    // A dropped table takes its indexes with it; the schema puts them back.
    await db.batch(
      schema
        .filter((sql) => sql.startsWith('CREATE INDEX'))
        .map((sql) => db.prepare(sql)),
    )
  } finally {
    await db.prepare('PRAGMA foreign_keys = ON').run()
  }

  // Material written before a chapter was stored beside it was matched by its
  // title, so the title it already had is the chapter it was filed under. Only
  // when the chapter is the column this pass adds: a rebuild for any other
  // reason must leave a chapter the student cleared as it is.
  if (
    pending.some(
      (item) => item.table === 'sources' && item.added.includes('chapter'),
    )
  )
    await db.prepare("UPDATE sources SET chapter = title WHERE chapter = ''").run()
}

const ready = new WeakMap<SqlDatabase, Promise<void>>()
export function ensureSchema(db: SqlDatabase): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db
      .batch(schema.map((sql) => db.prepare(sql)))
      .then(() => keyTables(db))
      .then(() => addColumns(db))
      .then(() => migrate(db))
      .then(() => backfillCardEntries(db))
      .catch((error) => {
        ready.delete(db)
        throw error
      })
    ready.set(db, pending)
  }
  return pending
}

/**
 * The rows that put one deck's cards in the inventory, ready to batch with the
 * rest of a write. A key that is already there is left as it is: that makes a
 * repair pass safe to run again, and safe when two workers start on the same
 * database at once.
 */
export function cardEntryStatements(
  db: SqlDatabase,
  owner: string,
  noteId: string,
  body: string,
): SqlStatement[] {
  return parseCards(body).map((card) =>
    db
      .prepare(
        'INSERT OR IGNORE INTO card_entries (owner_sub, note_id, card_key) VALUES (?, ?, ?)',
      )
      .bind(owner, noteId, cardKey(card.question)),
  )
}

/**
 * Brings the card inventory up to date for every note that holds Q/A cards.
 * Notes are counted as they are created or edited, but a deck can arrive some
 * other way — read out of a backup into a database that already has cards, or
 * written before the inventory existed — and would otherwise never be counted,
 * leaving the picker saying a deck has nothing due. Runs on each database's
 * first request and adds only the keys that are missing.
 */
async function backfillCardEntries(db: SqlDatabase): Promise<void> {
  const [notes, tracked] = await Promise.all([
    db
      .prepare('SELECT owner_sub, id, body FROM study_notes')
      .all<{ owner_sub: string; id: string; body: string }>(),
    db
      .prepare('SELECT owner_sub, note_id, card_key FROM card_entries')
      .all<{ owner_sub: string; note_id: string; card_key: string }>(),
  ])
  if (notes.results.length === 0) return
  // A database that is already counted — the usual case — is read and left
  // alone, so starting up costs no writes.
  const seen = new Set(
    tracked.results.map((row) => `${row.owner_sub}\u0000${row.note_id}\u0000${row.card_key}`),
  )
  const statements: SqlStatement[] = []
  for (const note of notes.results) {
    for (const card of parseCards(note.body)) {
      const row = `${note.owner_sub}\u0000${note.id}\u0000${cardKey(card.question)}`
      if (seen.has(row)) continue
      seen.add(row)
      statements.push(
        db
          .prepare(
            'INSERT OR IGNORE INTO card_entries (owner_sub, note_id, card_key) VALUES (?, ?, ?)',
          )
          .bind(note.owner_sub, note.id, cardKey(card.question)),
      )
    }
  }
  // Chunked: a library of decks can hold more statements than one transaction
  // should carry.
  for (let index = 0; index < statements.length; index += 40)
    await db.batch(statements.slice(index, index + 40))
}

export type NotebookRow = { id: string; name: string; created_at: number }
export const mapNotebook = (row: NotebookRow): Notebook => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
})

export type SubjectRow = {
  id: string
  name: string
  color: string
  teacher: string
  exam_date: string
  is_custom: number
  created_at: number
}
export const mapSubject = (row: SubjectRow): Subject => ({
  id: row.id,
  name: row.name,
  color: row.color,
  teacher: row.teacher,
  examDate: row.exam_date,
  isCustom: row.is_custom === 1,
  createdAt: row.created_at,
})

export type EntryRow = {
  id: string
  subject_id: string | null
  title: string
  kind: string
  day: number
  start_min: number
  end_min: number
  room: string
  plan: string
  date: string
}
export const mapEntry = (row: EntryRow): Entry => ({
  id: row.id,
  subjectId: row.subject_id,
  title: row.title,
  kind: row.kind as EntryKind,
  day: row.day,
  startMin: row.start_min,
  endMin: row.end_min,
  room: row.room,
  plan: row.plan as Plan,
  date: row.date,
})

export type TaskRow = {
  id: string
  subject_id: string | null
  title: string
  due_date: string
  priority: string
  done: number
  details: string
  created_at: number
}
export const mapTask = (row: TaskRow): Task => ({
  id: row.id,
  subjectId: row.subject_id,
  title: row.title,
  dueDate: row.due_date,
  priority: row.priority as Priority,
  done: row.done === 1,
  details: row.details,
  createdAt: row.created_at,
})

export type PlannerRow = {
  id: string
  date: string
  title: string
  done: number
  created_at: number
}
export const mapPlannerItem = (row: PlannerRow): PlannerItem => ({
  id: row.id,
  date: row.date,
  title: row.title,
  done: row.done === 1,
  createdAt: row.created_at,
})

export type StudySessionRow = {
  date: string
  entry_id: string
  subject_id: string | null
  planned_min: number
  studied_min: number
  updated_at: number
}
export const mapStudySession = (row: StudySessionRow): StudySession => ({
  date: row.date,
  entryId: row.entry_id,
  subjectId: row.subject_id,
  plannedMin: row.planned_min,
  studiedMin: row.studied_min,
  updatedAt: row.updated_at,
})

export type NoteRow = {
  id: string
  subject_id: string | null
  title: string
  body: string
  created_at: number
  updated_at: number
}
export const mapNote = (row: NoteRow): Note => ({
  id: row.id,
  subjectId: row.subject_id,
  title: row.title,
  body: row.body,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export type AiActionRow = {
  id: string
  name: string
  prompt: string
  created_at: number
  updated_at: number
}
export const mapAiAction = (row: AiActionRow): AiAction => ({
  id: row.id,
  name: row.name,
  prompt: row.prompt,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export type SourceRow = {
  id: string
  subject_id: string | null
  title: string
  origin: string
  body: string
  kind: string
  chapter: string
  created_at: number
  updated_at: number
}
export const mapSource = (row: SourceRow): Source => ({
  id: row.id,
  subjectId: row.subject_id,
  title: row.title,
  origin: row.origin,
  body: row.body,
  kind: row.kind as SourceKind,
  chapter: row.chapter,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export type LibraryMessageRow = {
  id: string
  subject_id: string | null
  role: string
  body: string
  citations: string
  created_at: number
}

/** Citations are stored as JSON, so a damaged row must not break the load. */
function readCitations(raw: string): Citation[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const record = item as Record<string, unknown>
      const index = record.index
      if (
        typeof index !== 'number' ||
        typeof record.sourceId !== 'string' ||
        typeof record.sourceTitle !== 'string'
      )
        return []
      return [
        {
          index,
          sourceId: record.sourceId,
          sourceTitle: record.sourceTitle,
        },
      ]
    })
  } catch {
    return []
  }
}

export const mapLibraryMessage = (row: LibraryMessageRow): LibraryMessage => ({
  id: row.id,
  subjectId: row.subject_id,
  role: row.role === 'assistant' ? 'assistant' : 'student',
  body: row.body,
  citations: readCitations(row.citations),
  createdAt: row.created_at,
})

export type DayLogRow = {
  date: string
  school: string
  coaching: string
  homework: string
  free_from: number
  free_until: number
  brief: string
  updated_at: number
}

const json = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : ''

/** A damaged or hand-edited row loads as an empty day, never a crash. */
export function mapDayLog(row: DayLogRow): DayLog {
  const schoolRaw = json(row.school)
  const school: DayCovered[] = Array.isArray(schoolRaw)
    ? schoolRaw.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const record = item as Record<string, unknown>
        return [
          {
            subjectId:
              typeof record.subjectId === 'string' ? record.subjectId : null,
            title: text(record.title, 80),
            topic: text(record.topic, 300),
          },
        ]
      })
    : []

  const coachingRaw = json(row.coaching)
  let coaching: DayCoaching | null = null
  if (coachingRaw && typeof coachingRaw === 'object') {
    const record = coachingRaw as Record<string, unknown>
    coaching = {
      attending: record.attending === true,
      startMin:
        typeof record.startMin === 'number' ? record.startMin : 0,
      endMin: typeof record.endMin === 'number' ? record.endMin : 0,
      topic: text(record.topic, 300),
    }
  }

  const homeworkRaw = json(row.homework)
  const homework: DayHomework[] = Array.isArray(homeworkRaw)
    ? homeworkRaw.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const record = item as Record<string, unknown>
        return [
          {
            id: text(record.id, 64) || crypto.randomUUID(),
            subjectId:
              typeof record.subjectId === 'string' ? record.subjectId : null,
            source: record.source === 'coaching' ? 'coaching' : 'school',
            title: text(record.title, 120),
            minutes:
              typeof record.minutes === 'number' ? record.minutes : 0,
          },
        ]
      })
    : []

  return {
    date: row.date,
    school,
    coaching,
    homework,
    freeFrom: row.free_from,
    freeUntil: row.free_until,
    brief: row.brief,
    updatedAt: row.updated_at,
  }
}

export type ProfileRow = {
  class_level: number
  school_days: string
  school_start: number
  school_end: number
  period_length: number
  study_hours: number
  setup_at: number
}
export const mapProfile = (row: ProfileRow): Profile => ({
  classLevel: row.class_level,
  schoolDays: row.school_days
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 6),
  schoolStart: row.school_start,
  schoolEnd: row.school_end,
  periodLength: row.period_length,
  studyHours: row.study_hours,
  setupAt: row.setup_at,
})

export async function readProfile(
  db: SqlDatabase,
  owner: string,
): Promise<Profile | null> {
  const row = await db
    .prepare(
      'SELECT class_level, school_days, school_start, school_end, period_length, study_hours, setup_at FROM profiles WHERE owner_sub = ?',
    )
    .bind(owner)
    .first<ProfileRow>()
  return row ? mapProfile(row) : null
}
