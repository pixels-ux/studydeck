import { useEffect, useState, type FormEvent } from 'react'
import type { Notebook, NotebookSummary } from '../shared/types'
import { api } from './api'
import { useWorkspace } from './workspace'

/** "1 subject", "4 notes" — a count and the thing it counts. */
const count = (value: number, one: string, many = `${one}s`) =>
  `${value} ${value === 1 ? one : many}`

/** What a notebook holds, as the line under its name. */
function held(summary: NotebookSummary | undefined): string {
  if (!summary) return 'Reading what this book holds…'
  const parts: string[] = []
  if (summary.subjects) parts.push(count(summary.subjects, 'subject'))
  if (summary.tasksDue) parts.push(`${count(summary.tasksDue, 'task')} due`)
  if (summary.notes) parts.push(count(summary.notes, 'note'))
  if (summary.cardsDue) parts.push(`${count(summary.cardsDue, 'card')} due`)
  if (summary.material) parts.push(`${count(summary.material, 'material item')}`)
  if (summary.chapters) parts.push(`${count(summary.chapters, 'chapter')} ticked`)
  return parts.length ? parts.join(' · ') : 'Empty notebook'
}

/** The same contents, read out in the sentence that offers to delete them. */
function lost(summary: NotebookSummary | undefined): string {
  if (!summary) return ''
  const parts: string[] = []
  if (summary.subjects) parts.push(count(summary.subjects, 'subject'))
  if (summary.tasksDue) parts.push(`${count(summary.tasksDue, 'task')} due`)
  if (summary.notes) parts.push(count(summary.notes, 'note'))
  if (summary.material) parts.push(count(summary.material, 'material item'))
  if (summary.chapters) parts.push(`${count(summary.chapters, 'chapter')} ticked`)
  if (!parts.length) return ''
  if (parts.length === 1) return parts[0]!
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/**
 * Every notebook, with what it holds, so opening one is a choice between two
 * books rather than a guess. It also holds the only ways a notebook is renamed
 * or deleted, so neither happens through a browser prompt.
 */
export default function Notebooks({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const {
    data,
    switchNotebook,
    createNotebook,
    renameNotebook,
    deleteNotebook,
  } = useWorkspace()
  const [summaries, setSummaries] = useState<Record<string, NotebookSummary> | null>(
    null,
  )
  const [error, setError] = useState('')
  /** The notebook a slow action is running on, or 'new' while one is made. */
  const [busy, setBusy] = useState('')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState('')
  const [renameValue, setRenameValue] = useState('')
  const [confirming, setConfirming] = useState('')

  /** Sums are read when the dialog opens and after each change to a book. */
  async function loadSummaries() {
    const result = await api<{ summaries: Record<string, NotebookSummary> }>(
      '/api/notebooks',
    )
    setSummaries(result.summaries)
  }

  useEffect(() => {
    if (!open) return
    let live = true
    setError('')
    setCreating(false)
    setRenaming('')
    setConfirming('')
    // Counts from the last time the dialog was open stay on screen while the
    // fresh ones are read, so reopening never flashes an empty line.
    api<{ summaries: Record<string, NotebookSummary> }>('/api/notebooks')
      .then((result) => {
        if (live) setSummaries(result.summaries)
      })
      .catch((e) => {
        if (live)
          setError(
            e instanceof Error ? e.message : 'Could not read your notebooks.',
          )
      })
    return () => {
      live = false
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const fail = (e: unknown) =>
    setError(
      e instanceof Error ? e.message : 'Could not change your notebooks.',
    )

  async function play(id: string, work: () => Promise<void>) {
    setBusy(id)
    setError('')
    try {
      await work()
      await loadSummaries()
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }

  async function openBook(id: string) {
    if (id === data.notebookId) {
      onClose()
      return
    }
    setBusy(id)
    setError('')
    try {
      await switchNotebook(id)
      onClose()
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault()
    const name = newName.trim()
    if (!name) return
    setBusy('new')
    setError('')
    try {
      // Creating one opens it, so the dialog has nothing left to show.
      await createNotebook(name)
      setNewName('')
      setCreating(false)
      onClose()
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }

  async function rename(event: FormEvent, book: Notebook) {
    event.preventDefault()
    const name = renameValue.trim()
    if (!name || name === book.name) {
      setRenaming('')
      return
    }
    await play(book.id, async () => {
      await renameNotebook(book.id, name)
      setRenaming('')
    })
  }

  async function remove(id: string) {
    try {
      await play(id, async () => {
        await deleteNotebook(id)
        setConfirming('')
      })
    } finally {
      onClose()
    }
  }

  const books = data.notebooks

  return (
    <div className="books-overlay" role="presentation" onMouseDown={onClose}>
      <div
        className="books-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Open a notebook"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="books-head">
          <div>
            <p className="eyebrow">Notebooks</p>
            <h2>Open a notebook</h2>
          </div>
          <button type="button" className="btn ghost small" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="books-note">
          Each notebook keeps its own subjects, timetable, work, notes and
          library. Your class setup and AI key are shared by all of them.
        </p>
        {error ? <p className="error">{error}</p> : null}

        <ul className="books-list">
          {books.map((book) => {
            const current = book.id === data.notebookId
            const summary = summaries?.[book.id]
            return (
              <li
                key={book.id}
                className={current ? 'books-item current' : 'books-item'}
              >
                {renaming === book.id ? (
                  <form
                    className="books-rename"
                    onSubmit={(event) => void rename(event, book)}
                  >
                    <input
                      value={renameValue}
                      maxLength={60}
                      aria-label="Notebook name"
                      autoFocus
                      onChange={(event) => setRenameValue(event.target.value)}
                    />
                    <button className="btn primary small" disabled={Boolean(busy)}>
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => setRenaming('')}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="books-main">
                    <strong className="books-name">{book.name}</strong>
                    {current ? <span className="books-badge">Open now</span> : null}
                  </div>
                )}
                <p className="books-summary">{held(summary)}</p>
                {confirming === book.id ? (
                  <div className="books-confirm">
                    <p>
                      Delete “{book.name}” and everything in it
                      {lost(summary) ? ` — ${lost(summary)}` : ''}? Your other
                      notebooks stay.
                    </p>
                    <div className="books-actions">
                      <button
                        type="button"
                        className="btn danger small"
                        disabled={Boolean(busy)}
                        onClick={() => void remove(book.id)}
                      >
                        {busy === book.id ? 'Deleting…' : 'Delete'}
                      </button>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => setConfirming('')}
                      >
                        Keep
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="books-actions">
                    {current ? null : (
                      <button
                        type="button"
                        className="btn ghost small"
                        disabled={Boolean(busy)}
                        onClick={() => void openBook(book.id)}
                      >
                        {busy === book.id ? 'Opening…' : 'Open'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => {
                        // Starting another action clears the last one's message.
                        setError('')
                        setConfirming('')
                        setRenaming(book.id)
                        setRenameValue(book.name)
                      }}
                    >
                      Rename
                    </button>
                    {books.length > 1 ? (
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => {
                          setError('')
                          setRenaming('')
                          setConfirming(book.id)
                        }}
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                )}
              </li>
            )
          })}
        </ul>

        {creating ? (
          <form className="books-new" onSubmit={(event) => void create(event)}>
            <input
              value={newName}
              maxLength={60}
              placeholder="A name, like “Term 1” or “Physics only”"
              aria-label="New notebook name"
              autoFocus
              onChange={(event) => setNewName(event.target.value)}
            />
            <button
              className="btn primary small"
              disabled={!newName.trim() || Boolean(busy)}
            >
              {busy === 'new' ? 'Making…' : 'Make and open'}
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setCreating(false)}
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="books-foot">
            <button
              type="button"
              className="btn primary small"
              onClick={() => {
                setError('')
                setNewName('')
                setCreating(true)
              }}
            >
              New notebook
            </button>
            <span className="muted small">
              {books.length} of 20 notebooks · two cannot share a name
            </span>
          </div>
        )}
        <p className="fineprint">
          Deleting a notebook takes it and everything in it out of Studydeck.
          Your other notebooks stay, and the undo strip at the bottom of the
          screen brings the deleted one back for a few minutes.
        </p>
      </div>
    </div>
  )
}
