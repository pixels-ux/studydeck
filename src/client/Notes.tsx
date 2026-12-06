import { useEffect, useState, type FormEvent } from 'react'
import { unitsFor } from '../shared/curriculum'
import type { Note, NoteInput } from '../shared/types'
import { fmtDate, isoOf } from './dates'
import Revision from './Revision'
import { noteRevisionKind, parseCards } from './revision'
import { useWorkspace } from './workspace'

const emptyDraft: NoteInput = { subjectId: null, title: '', body: '' }

/** How many cards a note gives Review, or null when the note is not a deck. */
function deckCards(note: Note): number | null {
  return noteRevisionKind(note.title, note.body) === 'cards'
    ? parseCards(note.body).length
    : null
}

function draftOf(note: Note | null): NoteInput {
  return note
    ? { subjectId: note.subjectId, title: note.title, body: note.body }
    : emptyDraft
}

export default function Notes({
  focus,
  onFocused,
}: {
  focus?: string | null
  onFocused?: () => void
}) {
  const { data, saveNote, deleteNote } = useWorkspace()
  const [selectedId, setSelectedId] = useState<string | null>(
    data.notes[0]?.id ?? null,
  )
  const [creating, setCreating] = useState(data.notes.length === 0)
  const [draft, setDraft] = useState<NoteInput>(() =>
    draftOf(data.notes[0] ?? null),
  )
  const [query, setQuery] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [deckOpen, setDeckOpen] = useState(false)
  const [deckSubject, setDeckSubject] = useState('')
  const [deckChapter, setDeckChapter] = useState('')
  const [busy, setBusy] = useState(false)
  const [revising, setRevising] = useState(false)
  const [error, setError] = useState('')

  const selected = data.notes.find((note) => note.id === selectedId) ?? null

  useEffect(() => {
    if (selected) {
      setDraft(draftOf(selected))
      setCreating(false)
    }
  }, [selected?.id, selected?.updatedAt])

  // A note found through the library search opens here.
  useEffect(() => {
    const wanted = sessionStorage.getItem('studydeck:note')
    if (!wanted) return
    sessionStorage.removeItem('studydeck:note')
    if (data.notes.some((note) => note.id === wanted)) {
      setSelectedId(wanted)
      setCreating(false)
    }
  }, [])

  // The Review screen sends a student here to start a deck of their own.
  useEffect(() => {
    if (!sessionStorage.getItem('studydeck:newDeck')) return
    sessionStorage.removeItem('studydeck:newDeck')
    setDeckOpen(true)
  }, [])

  // The search box can open a note directly.
  useEffect(() => {
    if (!focus) return
    if (data.notes.some((note) => note.id === focus)) {
      setSelectedId(focus)
      setCreating(false)
    }
    onFocused?.()
  }, [focus])

  const dirty =
    creating ||
    !selected ||
    draft.title !== selected.title ||
    draft.body !== selected.body ||
    draft.subjectId !== selected.subjectId

  const filtered = data.notes.filter((note) => {
    if (subjectFilter && note.subjectId !== subjectFilter) return false
    if (!query.trim()) return true
    const haystack = `${note.title} ${note.body}`.toLowerCase()
    return haystack.includes(query.trim().toLowerCase())
  })

  const subjectName = (id: string | null) =>
    data.subjects.find((subject) => subject.id === id)?.name ?? 'General'
  const subjectColor = (id: string | null) =>
    data.subjects.find((subject) => subject.id === id)?.color ?? '#7b857d'

  const classLevel = data.profile?.classLevel ?? 10
  const deckChapters = deckSubject
    ? unitsFor(
        classLevel,
        data.subjects.find((subject) => subject.id === deckSubject)?.name ?? '',
      )
    : []

  /** A deck is a note whose cards the student writes, so it opens for writing. */
  async function makeDeck(event: FormEvent) {
    event.preventDefault()
    const subject =
      data.subjects.find((item) => item.id === deckSubject) ?? null
    const chapter = deckChapter.trim()
    const title = `Flashcards · ${subject ? `${subject.name} · ` : ''}${
      chapter || 'My cards'
    }`
    setBusy(true)
    setError('')
    try {
      // An empty note: the editor's own hint carries the format, so the
      // notebook keeps no scaffolding to delete later.
      const made = await saveNote({
        subjectId: subject?.id ?? null,
        title: title.slice(0, 120),
        body: '',
      })
      setDeckOpen(false)
      setDeckChapter('')
      setCreating(false)
      setSelectedId(made.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start that deck.')
    } finally {
      setBusy(false)
    }
  }

  function startNew() {
    setCreating(true)
    setDeckOpen(false)
    setSelectedId(null)
    setDraft({ ...emptyDraft, subjectId: subjectFilter || null })
    setError('')
  }

  async function save() {
    if (!draft.body.trim() && !draft.title.trim()) {
      setError('Write something before saving.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await saveNote(
        {
          subjectId: draft.subjectId,
          title: draft.title.trim() || draft.body.split('\n')[0]!.slice(0, 80),
          body: draft.body,
        },
        selected?.id,
      )
      setCreating(false)
      setSelectedId(saved.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this note.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(note: Note) {
    if (!window.confirm(`Delete “${note.title}”?`)) return
    try {
      await deleteNote(note.id)
      const next = data.notes.find((item) => item.id !== note.id) ?? null
      if (next) {
        setSelectedId(next.id)
        setCreating(false)
      } else {
        setSelectedId(null)
        setCreating(true)
        setDraft(emptyDraft)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete this note.')
    }
  }

  const words = draft.body.trim() ? draft.body.trim().split(/\s+/).length : 0
  const draftCards = parseCards(draft.body).length
  // Slides always revise; a card deck only once there is a card to flip.
  const canRevise = selected
    ? noteRevisionKind(selected.title, selected.body) === 'slides' ||
      parseCards(selected.body).length > 0
    : false

  return (
    <div className="notes-layout">
      <section className="card note-list">
        <div className="card-head">
          <h3>Notebook</h3>
          <div className="card-actions">
            <button
              className="btn ghost small"
              onClick={() => setDeckOpen((open) => !open)}
            >
              {deckOpen ? 'Close' : 'New deck'}
            </button>
            <button className="btn primary small" onClick={startNew}>
              New note
            </button>
          </div>
        </div>
        <input
          className="search"
          value={query}
          placeholder="Search your notes…"
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search notes"
        />
        <select
          className="search"
          value={subjectFilter}
          onChange={(event) => setSubjectFilter(event.target.value)}
          aria-label="Filter by subject"
        >
          <option value="">All subjects</option>
          {data.subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </select>
        {deckOpen ? (
          <form className="deck-form" onSubmit={(event) => void makeDeck(event)}>
            <p className="field-hint">
              A deck is a note you write yourself: each Q: and A: pair becomes a
              card. Choose a chapter to write cards for it.
            </p>
            <label className="field">
              <span>Subject</span>
              <select
                value={deckSubject}
                onChange={(event) => {
                  setDeckSubject(event.target.value)
                  setDeckChapter('')
                }}
              >
                <option value="">General</option>
                {data.subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Chapter</span>
              <select
                value={deckChapter}
                onChange={(event) => setDeckChapter(event.target.value)}
                disabled={!deckChapters.length}
              >
                <option value="">Whole subject</option>
                {deckChapters.map((chapter) => (
                  <option key={chapter} value={chapter}>
                    {chapter}
                  </option>
                ))}
              </select>
            </label>
            <div className="form-actions">
              <button
                type="button"
                className="btn ghost small"
                onClick={() => setDeckOpen(false)}
              >
                Cancel
              </button>
              <button className="btn primary small" disabled={busy}>
                Write cards
              </button>
            </div>
          </form>
        ) : null}
        {filtered.length === 0 ? (
          <p className="empty-line">
            {data.notes.length ? 'No notes match that search.' : 'No notes yet.'}
          </p>
        ) : (
          <ul className="note-items">
            {filtered.map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  className={note.id === selectedId ? 'note-item active' : 'note-item'}
                  onClick={() => {
                    setSelectedId(note.id)
                    setCreating(false)
                  }}
                >
                  <span className="note-item-head">
                    <span
                      className="dot"
                      style={{ background: subjectColor(note.subjectId) }}
                    />
                    <strong>{note.title}</strong>
                    {deckCards(note) === null ? null : (
                      <span className="note-item-tag">
                        {deckCards(note)} {deckCards(note) === 1 ? 'card' : 'cards'}
                      </span>
                    )}
                  </span>
                  <span className="note-item-body">{note.body.slice(0, 90)}</span>
                  <span className="note-item-foot">
                    {subjectName(note.subjectId)} ·{' '}
                    {fmtDate(isoOf(new Date(note.updatedAt)))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card note-editor">
        <div className="card-head">
          <h3>{creating ? 'New note' : 'Editing'}</h3>
          <span className="count">
            {dirty ? 'Unsaved changes' : selected ? 'Saved' : ''}
          </span>
        </div>
        <label className="field">
          <span>Title</span>
          <input
            value={draft.title}
            maxLength={120}
            placeholder="Give this note a title"
            onChange={(event) =>
              setDraft((current) => ({ ...current, title: event.target.value }))
            }
          />
        </label>
        <label className="field">
          <span>Subject</span>
          <select
            value={draft.subjectId ?? ''}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                subjectId: event.target.value || null,
              }))
            }
          >
            <option value="">General</option>
            {data.subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Notes</span>
          <textarea
            className="note-body"
            aria-describedby="note-cards-hint"
            value={draft.body}
            maxLength={8000}
            placeholder={
              draft.title.trim().startsWith('Flashcards ·')
                ? 'Q: your question on one line, then A: its answer on the next. One pair is one card.'
                : 'Paste from class, or write it in your own words. The AI study desk works from whatever is here.'
            }
            onChange={(event) =>
              setDraft((current) => ({ ...current, body: event.target.value }))
            }
          />
        </label>
        <p className="field-hint" id="note-cards-hint">
          Write a question on a <strong>Q:</strong> line and its answer on the
          next <strong>A:</strong> line, and this note becomes flashcards in
          Review — no key needed.
        </p>
        <div className="form-footer">
          <span className="muted">
            {words} words · {draft.body.length}/8000 characters
            {draftCards
              ? ` · ${draftCards} card${draftCards === 1 ? '' : 's'} for Review`
              : ''}
          </span>
          <div className="form-actions">
            {selected && !creating && canRevise ? (
              <button
                className="btn ghost"
                disabled={busy}
                onClick={() => setRevising(true)}
              >
                Revise
              </button>
            ) : null}
            {selected && !creating ? (
              <button
                className="btn danger"
                disabled={busy}
                onClick={() => void remove(selected)}
              >
                Delete
              </button>
            ) : null}
            <button className="btn primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : creating ? 'Create note' : 'Save note'}
            </button>
          </div>
        </div>
        {error ? <p className="error small">{error}</p> : null}
      </section>
      {revising && selected ? (
        <Revision note={selected} onClose={() => setRevising(false)} />
      ) : null}
    </div>
  )
}
