import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { unitsFor } from '../shared/curriculum'
import { rawFileUrl, repoName } from '../shared/github'

type ExtractedFile = { text?: string; characters?: number; truncated?: boolean }
import type {
  Citation,
  LibraryMessage,
  LibrarySearchHit,
  Note,
  Source,
  SourceInput,
  SourceKind,
} from '../shared/types'
import { api } from './api'
import Prose from './Prose'
import { useWorkspace } from './workspace'

type SearchHit = LibrarySearchHit
type AskResult = {
  student: LibraryMessage
  reply: LibraryMessage
  remaining: number
}

const MAX_CHARS = 20_000
/** Said on each AI-made action that is disabled for want of a key. */
const AI_NEEDED = 'Needs an AI key — add one in Settings.'
const emptyDraft: SourceInput = {
  subjectId: null,
  title: '',
  origin: 'Pasted',
  body: '',
  kind: 'book',
  chapter: '',
}

/** The form the Syllabus opens when a chapter has no material yet. */
type ChapterSeed = { subjectId: string | null; chapter: string; kind: SourceKind }

/** The three references, named the way a student would say them. */
const REFERENCES: { value: SourceKind | 'all'; label: string }[] = [
  { value: 'all', label: 'All references' },
  { value: 'ncert', label: 'NCERT book' },
  { value: 'book', label: 'Supplementary books' },
  { value: 'notes', label: 'My class notes' },
]

/** A row written back as an input, with no field forgotten. */
const sourceInput = (source: Source): SourceInput => ({
  subjectId: source.subjectId,
  title: source.title,
  origin: source.origin,
  body: source.body,
  kind: source.kind,
  chapter: source.chapter,
})

const KIND_LABEL: Record<SourceKind, string> = {
  ncert: 'NCERT',
  book: 'Book',
  notes: 'Class notes',
}

/** One chip per material item, numbered as the answer cited it. */
function Citations({ citations }: { citations: Citation[] }) {
  const seen = new Map<string, Citation>()
  for (const citation of citations)
    if (!seen.has(citation.sourceId)) seen.set(citation.sourceId, citation)
  if (!seen.size) return null
  return (
    <div className="citations">
      {[...seen.values()].map((citation) => (
        <span key={citation.sourceId} className="citation">
          [{citation.index}] {citation.sourceTitle}
        </span>
      ))}
    </div>
  )
}

/** A few words either side of the match, so a note hit reads like the others. */
function snippetOf(text: string, query: string): string {
  const lower = text.toLowerCase()
  const at = lower.indexOf(query.toLowerCase())
  if (at < 0) return text.slice(0, 120)
  const start = Math.max(0, at - 50)
  return `${start ? '…' : ''}${text
    .slice(start, at + query.length + 70)
    .trim()}…`
}

export default function Library({
  onNavigate,
  focus,
  onFocused,
}: {
  onNavigate?: (tab: 'notes' | 'settings') => void
  focus?: string | null
  onFocused?: () => void
}) {
  const {
    data,
    saveSource,
    deleteSource,
    adoptNote,
    appendLibrary,
    clearLibrary,
    setAiRemaining,
  } = useWorkspace()

  const [scope, setScope] = useState('')
  const [filter, setFilter] = useState('')
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<SourceInput>(emptyDraft)
  const [saving, setSaving] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [repoLink, setRepoLink] = useState('')
  const [repoBranch, setRepoBranch] = useState('')
  const [repoPath, setRepoPath] = useState('')
  const [readingRepo, setReadingRepo] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState('')
  const [working, setWorking] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  /** Which reference the list shows and the answers read. */
  const [reference, setReference] = useState<SourceKind | 'all'>('all')
  /** The item whose title is being edited in place. */
  const [renaming, setRenaming] = useState('')
  const [renameValue, setRenameValue] = useState('')

  const scopeId = scope || null
  const subjectName = (id: string | null) =>
    data.subjects.find((subject) => subject.id === id)?.name ?? 'General'
  const subjectColor = (id: string | null) =>
    data.subjects.find((subject) => subject.id === id)?.color ?? '#7b857d'
  const scopeName =
    data.subjects.find((subject) => subject.id === scopeId)?.name ??
    'all your material'
  const scopeCount = data.sources.filter(
    (source) => scope && source.subjectId === scope,
  ).length

  const classLevel = data.profile?.classLevel ?? 10
  const draftChapters = draft.subjectId
    ? unitsFor(
        classLevel,
        data.subjects.find((subject) => subject.id === draft.subjectId)?.name ??
          '',
      )
    : []

  const sources = data.sources.filter((source) => {
    if (scope && source.subjectId !== scope) return false
    if (reference !== 'all' && source.kind !== reference) return false
    if (!filter.trim()) return true
    return `${source.title} ${source.body}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase())
  })
  const messages = data.library.filter(
    (message) => message.subjectId === scopeId,
  )
  const materialHere = data.sources.some(
    (source) => !scope || source.subjectId === scope,
  )
  const ready = data.ai.enabled && materialHere

  // The search box opens one item: its subject is shown and its title filtered.
  // A chapter pressed on the Syllabus opens this form filled in for it.
  useEffect(() => {
    const raw = sessionStorage.getItem('studydeck:newMaterial')
    if (!raw) return
    sessionStorage.removeItem('studydeck:newMaterial')
    try {
      const seed = JSON.parse(raw) as Partial<ChapterSeed>
      setAdding(true)
      setDraft({
        ...emptyDraft,
        subjectId: seed.subjectId ?? null,
        chapter: seed.chapter ?? '',
        kind: seed.kind ?? 'ncert',
        title: seed.chapter ?? '',
        origin: seed.kind === 'ncert' ? 'NCERT' : 'Pasted',
      })
      window.setTimeout(() => {
        document
          .querySelector('form.source-form')
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }, 80)
    } catch {
      // A malformed seed just means the form opens empty.
    }
  }, [])

  useEffect(() => {
    if (!focus) return
    const source = data.sources.find((item) => item.id === focus)
    if (source) {
      setScope(source.subjectId ?? '')
      setFilter(source.title)
      window.setTimeout(() => {
        document
          .getElementById(`source-${source.id}`)
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }, 60)
    }
    onFocused?.()
  }, [focus])
  const query = searchQuery.trim()
  const noteHits =
    hits === null || !query
      ? []
      : data.notes
          .filter((note) =>
            `${note.title} ${note.body}`
              .toLowerCase()
              .includes(query.toLowerCase()),
          )
          .slice(0, 5)

  /** The server opens the file, so PDF, Word and PowerPoint read the same way. */
  async function extractFile(name: string, body: Blob | ArrayBuffer, type: string) {
    const response = await fetch(
      `/api/library/extract?name=${encodeURIComponent(name)}`,
      { method: 'POST', headers: { 'Content-Type': type }, body },
    )
    const payload = (await response.json().catch(() => null)) as
      | (ExtractedFile & { error?: string })
      | null
    if (!response.ok)
      throw new Error(payload?.error ?? 'That file could not be read.')
    return payload ?? {}
  }

  /** The words go in the box, ready to add. Nothing is saved until Add. */
  function fillDraft(name: string, origin: string, payload: ExtractedFile) {
    const stem = name.replace(/\.[^.]+$/, '').slice(0, 120)
    setAdding(true)
    setDraft((current) => {
      // A title the student typed is kept. A title that only came from the last
      // file is replaced, so reading a second file does not keep the old name.
      const fromLastFile =
        current.title === (current.origin.split('/').pop() ?? '').replace(/\.[^.]+$/, '').slice(0, 120)
      return {
        ...current,
        title: current.title && !fromLastFile ? current.title : stem,
        origin: origin.slice(0, 120),
        body: payload.text ?? '',
      }
    })
    if (payload.truncated)
      setNotice(
        `That file holds ${(payload.characters ?? 0).toLocaleString()} characters. The library takes ${MAX_CHARS.toLocaleString()} per item, so split it into chapters. The first part is in the box, ready to edit.`,
      )
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    setNotice('')
    const extension = /\.[^.]+$/.exec(file.name.toLowerCase())?.[0] ?? ''

    if (['.pdf', '.docx', '.doc', '.pptx'].includes(extension)) {
      setExtracting(true)
      try {
        const payload = await extractFile(
          file.name,
          file,
          file.type || 'application/octet-stream',
        )
        fillDraft(file.name, file.name, payload)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That file could not be read.')
      } finally {
        setExtracting(false)
      }
      return
    }

    try {
      const text = await file.text()
      if (text.length > MAX_CHARS) {
        setError(
          `That file is ${text.length.toLocaleString()} characters. The library takes ${MAX_CHARS.toLocaleString()} per item, so split it into chapters.`,
        )
        return
      }
      fillDraft(file.name, file.name, { text })
    } catch {
      setError(
        'That file could not be read. Choose a PDF, .pptx, .docx, .txt or .md file.',
      )
    }
  }

  /**
   * A file in a public repo, read the same way as a picked file: the words
   * arrive in the box and nothing is saved until Add to library.
   */
  async function readFromGitHub() {
    const repo = repoName(repoLink)
    const path = repoPath.trim().replace(/^\/+/, '')
    if (!repo) {
      setError('Write the repo as owner/repo, for example ncert-textbooks/class-10.')
      return
    }
    if (!path) {
      setError('Write the path of the file in the repo, for example science/chapter-6.md.')
      return
    }
    const name = path.split('/').pop() ?? path
    setReadingRepo(true)
    setError('')
    setNotice('')
    try {
      // With no branch typed, HEAD is the repo's own default branch.
      const response = await fetch(rawFileUrl(repo, path, repoBranch.trim()))
      if (response.status === 404)
        throw new Error(
          'That file was not found. Check the repo name and the path, and that the repo is public.',
        )
      if (!response.ok) throw new Error('GitHub did not send that file. Try again.')
      const payload = await extractFile(
        name,
        await response.arrayBuffer(),
        'application/octet-stream',
      )
      fillDraft(name, `${repo}/${path}`, payload)
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'That file could not be read from GitHub.',
      )
    } finally {
      setReadingRepo(false)
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!draft.body.trim()) {
      setError('Paste some text or choose a file first.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await saveSource({
        ...draft,
        subjectId: draft.subjectId,
        title: draft.title.trim() || draft.body.split('\n')[0]!.slice(0, 80),
      })
      setDraft({ ...emptyDraft, subjectId: scopeId })
      setAdding(false)
      setNotice('Added to your material.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that material.')
    } finally {
      setSaving(false)
    }
  }

  /** A title change keeps the chapter the material is filed under. */
  async function rename(event: FormEvent<HTMLFormElement>, source: Source) {
    event.preventDefault()
    const title = renameValue.trim().slice(0, 120)
    if (!title || title === source.title) {
      setRenaming('')
      return
    }
    setError('')
    try {
      await saveSource({ ...sourceInput(source), title }, source.id)
      setRenaming('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rename that material.')
    }
  }

  async function remove(source: Source) {
    // No question first: the undo strip takes it back, as on every other page.
    setError('')
    try {
      await deleteSource(source.id)
      setHits(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove that material.')
    }
  }

  async function ask() {
    const text = question.trim()
    if (!text || asking) return
    setAsking(true)
    setError('')
    setNotice('')
    setPending(text)
    setQuestion('')
    try {
      const result = await api<AskResult>('/api/library/ask', {
        method: 'POST',
        body: { question: text, subjectId: scopeId, reference },
      })
      appendLibrary([result.student, result.reply])
      setAiRemaining(result.remaining)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The assistant could not answer.')
      setQuestion(text)
    } finally {
      setPending('')
      setAsking(false)
    }
  }

  async function transform(
    source: Source,
    kind: 'summary' | 'questions' | 'flashcards' | 'slides',
  ) {
    setWorking(`${source.id}:${kind}`)
    setError('')
    setNotice('')
    try {
      const result = await api<{ note: Note; remaining: number }>(
        '/api/library/transform',
        { method: 'POST', body: { sourceId: source.id, kind } },
      )
      adoptNote(result.note)
      setAiRemaining(result.remaining)
      setNotice(`Saved “${result.note.title}” in Notes.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make that note.')
    } finally {
      setWorking('')
    }
  }

  /** Revision for a whole subject, not one chapter at a time. */
  async function transformSubject(kind: 'flashcards' | 'slides') {
    if (!scope) return
    setWorking(`subject:${scope}:${kind}`)
    setError('')
    setNotice('')
    try {
      const result = await api<{ note: Note; remaining: number }>(
        '/api/library/transform',
        { method: 'POST', body: { subjectId: scope, kind } },
      )
      adoptNote(result.note)
      setAiRemaining(result.remaining)
      setNotice(
        `Saved “${result.note.title}” in Notes, from all ${scopeName} material.`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make that note.')
    } finally {
      setWorking('')
    }
  }

  async function find(event: FormEvent) {
    event.preventDefault()
    const text = searchQuery.trim()
    if (!text) {
      setHits(null)
      return
    }
    setSearching(true)
    setError('')
    try {
      const query = new URLSearchParams({ q: text })
      if (scopeId) query.set('subjectId', scopeId)
      const result = await api<{ results: SearchHit[] }>(
        `/api/library/search?${query}`,
      )
      setHits(result.results)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not search your material.')
    } finally {
      setSearching(false)
    }
  }

  async function startOver() {
    if (!window.confirm('Clear this conversation? Your material stays.')) return
    setError('')
    try {
      await clearLibrary(scopeId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clear that.')
    }
  }

  return (
    <div className="stack">
      <section className="card desk-intro">
        <div>
          <div className="card-head">
            <h3>A notebook of your material</h3>
            <span className="count">
              {data.ai.enabled
                ? `${data.ai.remaining} of ${data.ai.limit} actions left today`
                : 'AI not connected'}
            </span>
          </div>
          <p className="muted">
            Add chapters, articles or your own notes, then ask questions that are
            answered from them. Answers name the material they used, Find matches
            on words or on meaning, and one click turns material into revision
            notes or practice questions.
          </p>
        </div>
        <label className="field">
          <span>Work from</span>
          <select value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="">All your material</option>
            {data.subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="notice">{notice}</p> : null}

      <div className="library-layout">
        <section className="card">
          <div className="card-head">
            <h3>Material</h3>
            <button
              className="btn primary small"
              onClick={() => {
                setError('')
                setAdding(!adding)
                if (!adding)
                  setDraft({ ...emptyDraft, subjectId: scopeId })
              }}
            >
              {adding ? 'Close' : 'Add material'}
            </button>
          </div>

          {scope && scopeCount > 0 ? (
            <div className="scope-revision">
              <p className="muted">
                Revise all {scopeCount} {scopeCount === 1 ? 'item' : 'items'} of{' '}
                {scopeName} at once:
              </p>
              <div className="form-actions">
                <button
                  className="btn ghost small"
                  disabled={!data.ai.enabled || Boolean(working)}
                  title={data.ai.enabled ? undefined : AI_NEEDED}
                  aria-describedby={
                    data.ai.enabled ? undefined : 'library-ai-needed'
                  }
                  onClick={() => void transformSubject('flashcards')}
                >
                  {working === `subject:${scope}:flashcards`
                    ? 'Making cards…'
                    : 'Flashcards for the subject'}
                </button>
                <button
                  className="btn ghost small"
                  disabled={!data.ai.enabled || Boolean(working)}
                  title={data.ai.enabled ? undefined : AI_NEEDED}
                  aria-describedby={
                    data.ai.enabled ? undefined : 'library-ai-needed'
                  }
                  onClick={() => void transformSubject('slides')}
                >
                  {working === `subject:${scope}:slides`
                    ? 'Making slides…'
                    : 'Slides for the subject'}
                </button>
              </div>
            </div>
          ) : null}

          {!data.ai.enabled ? (
            <p className="ai-needed" id="library-ai-needed">
              <span>
                Summarise, practice questions, flashcards and slides are made by
                the AI study desk, which needs a key. Adding, searching and
                reading material works without one.
              </span>
              {onNavigate ? (
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => onNavigate('settings')}
                >
                  Add a key in Settings
                </button>
              ) : null}
            </p>
          ) : null}

          {adding ? (
            <form className="source-form" onSubmit={(event) => void add(event)}>
              <label className="field">
                <span>Title</span>
                <input
                  value={draft.title}
                  maxLength={120}
                  placeholder="Chapter 6 · Life processes"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      title: event.target.value,
                    }))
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
                      // A chapter belongs to the subject it was chosen from, so
                      // switching subject drops it instead of filing this
                      // material under another subject's chapter.
                      chapter: '',
                      title:
                        current.title === current.chapter ? '' : current.title,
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
              <label className="field">
                <span>Reference</span>
                <select
                  value={draft.kind}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      kind: event.target.value as SourceKind,
                    }))
                  }
                >
                  <option value="ncert">NCERT book</option>
                  <option value="book">Supplementary book</option>
                  <option value="notes">My class notes</option>
                </select>
              </label>
              {draftChapters.length ? (
                <label className="field">
                  <span>Chapter</span>
                  <select
                    value={draft.chapter}
                    onChange={(event) =>
                      setDraft((current) => {
                        const chapter = event.target.value
                        return {
                          ...current,
                          chapter,
                          // The title is what the list shows; a title the
                          // student wrote themselves is left alone.
                          title:
                            !current.title.trim() || current.title === current.chapter
                              ? chapter
                              : current.title,
                          origin:
                            current.kind === 'ncert' ? 'NCERT' : current.origin,
                        }
                      })
                    }
                  >
                    <option value="">Whole book</option>
                    {draftChapters.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="field">
                <span>
                  {extracting
                    ? 'Reading that file…'
                    : 'A file: PDF, Word (.docx), PowerPoint (.pptx) or .txt/.md'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/markdown"
                  disabled={extracting}
                  onChange={(event) => void pickFile(event)}
                />
              </label>
              <div className="github-add">
                <span className="github-add-title">Add from GitHub</span>
                <p className="muted">
                  A file in a public repo. Paste the repo and the path, and the
                  words land in the box below.
                </p>
                <label className="field">
                  <span>Public repo</span>
                  <input
                    value={repoLink}
                    maxLength={200}
                    placeholder="owner/repo"
                    onChange={(event) => setRepoLink(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Branch (optional)</span>
                  <input
                    value={repoBranch}
                    maxLength={200}
                    placeholder="Leave empty for the default branch"
                    onChange={(event) => setRepoBranch(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>File path</span>
                  <input
                    value={repoPath}
                    maxLength={400}
                    placeholder="notes/chapter-6.md"
                    onChange={(event) => setRepoPath(event.target.value)}
                  />
                </label>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn ghost small"
                    disabled={readingRepo}
                    onClick={() => void readFromGitHub()}
                  >
                    {readingRepo ? 'Reading that file…' : 'Read that file'}
                  </button>
                </div>
              </div>
              <label className="field">
                <span>Material</span>
                <textarea
                  className="source-body"
                  value={draft.body}
                  maxLength={MAX_CHARS}
                  placeholder="Paste the chapter, the article or your class notes here."
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      body: event.target.value,
                      origin:
                        current.origin === 'Pasted' ? 'Pasted' : current.origin,
                    }))
                  }
                />
              </label>
              <div className="form-footer">
                <span className="muted">
                  {draft.body.length.toLocaleString()} /{' '}
                  {MAX_CHARS.toLocaleString()} characters
                </span>
                <div className="form-actions">
                  <button className="btn primary" disabled={saving}>
                    {saving ? 'Adding…' : 'Add to library'}
                  </button>
                </div>
              </div>
            </form>
          ) : null}

          <form className="ask-form" onSubmit={(event) => void find(event)}>
            <input
              value={searchQuery}
              maxLength={200}
              placeholder="Find a phrase or an idea in your material…"
              aria-label="Search your material"
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            <button
              className="btn ghost"
              disabled={searching || !searchQuery.trim()}
            >
              {searching ? 'Searching…' : 'Find'}
            </button>
          </form>
          {hits ? (
            hits.length ? (
              <ul className="hit-list">
                {hits.map((hit) => (
                  <li key={hit.sourceId} className="hit">
                    <strong>
                      {hit.sourceTitle}
                      {hit.byMeaning ? (
                        <span className="hit-meaning">by meaning</span>
                      ) : null}
                    </strong>
                    <span>{hit.snippet}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-line">
                Nothing in your material is close to that.
              </p>
            )
          ) : null}
          {noteHits.length ? (
            <>
              <p className="eyebrow">In your notes</p>
              <ul className="hit-list">
                {noteHits.map((note) => (
                  <li key={note.id} className="hit">
                    <button
                      type="button"
                      className="hit-open"
                      onClick={() => {
                        sessionStorage.setItem('studydeck:note', note.id)
                        onNavigate?.('notes')
                      }}
                    >
                      <strong>{note.title}</strong>
                    </button>
                    <span>{snippetOf(note.body, query)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <div className="reference-row">
            <input
              className="search"
              value={filter}
              placeholder="Filter by title or text…"
              aria-label="Filter your material"
              onChange={(event) => setFilter(event.target.value)}
            />
            <select
              className="reference-pick"
              value={reference}
              aria-label="Reference to show"
              onChange={(event) =>
                setReference(event.target.value as SourceKind | 'all')
              }
            >
              {REFERENCES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          {sources.length === 0 ? (
            <p className="empty-line">
              {data.sources.length
                ? 'Nothing here matches that filter.'
                : 'No material yet. Add a chapter to start.'}
            </p>
          ) : (
            <ul className="source-list">
              {sources.map((source) => (
                <li key={source.id} id={`source-${source.id}`} className="source-item">
                  <div className="source-head">
                    <span
                      className="dot"
                      style={{ background: subjectColor(source.subjectId) }}
                    />
                    {renaming === source.id ? (
                      <form
                        className="source-rename"
                        onSubmit={(event) => void rename(event, source)}
                      >
                        <input
                          value={renameValue}
                          maxLength={120}
                          aria-label="Material title"
                          autoFocus
                          onChange={(event) => setRenameValue(event.target.value)}
                        />
                        <button className="btn primary small">Save</button>
                        <button
                          type="button"
                          className="btn ghost small"
                          onClick={() => setRenaming('')}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <strong>{source.title}</strong>
                    )}
                    <span className={`source-kind kind-${source.kind}`}>
                      {KIND_LABEL[source.kind]}
                    </span>
                    <span className="count">
                      {subjectName(source.subjectId)}
                    </span>
                  </div>
                  <p className="source-preview">{source.body.slice(0, 140)}</p>
                  <div className="source-actions">
                    <button
                      className="btn ghost small"
                      disabled={!data.ai.enabled || Boolean(working)}
                      title={data.ai.enabled ? undefined : AI_NEEDED}
                      aria-describedby={
                        data.ai.enabled ? undefined : 'library-ai-needed'
                      }
                      onClick={() => void transform(source, 'summary')}
                    >
                      {working === `${source.id}:summary`
                        ? 'Summarising…'
                        : 'Summarise'}
                    </button>
                    <button
                      className="btn ghost small"
                      disabled={!data.ai.enabled || Boolean(working)}
                      title={data.ai.enabled ? undefined : AI_NEEDED}
                      aria-describedby={
                        data.ai.enabled ? undefined : 'library-ai-needed'
                      }
                      onClick={() => void transform(source, 'questions')}
                    >
                      {working === `${source.id}:questions`
                        ? 'Writing…'
                        : 'Practice questions'}
                    </button>
                    <button
                      className="btn ghost small"
                      disabled={!data.ai.enabled || Boolean(working)}
                      title={data.ai.enabled ? undefined : AI_NEEDED}
                      aria-describedby={
                        data.ai.enabled ? undefined : 'library-ai-needed'
                      }
                      onClick={() => void transform(source, 'flashcards')}
                    >
                      {working === `${source.id}:flashcards`
                        ? 'Making cards…'
                        : 'Flashcards'}
                    </button>
                    <button
                      className="btn ghost small"
                      disabled={!data.ai.enabled || Boolean(working)}
                      title={data.ai.enabled ? undefined : AI_NEEDED}
                      aria-describedby={
                        data.ai.enabled ? undefined : 'library-ai-needed'
                      }
                      onClick={() => void transform(source, 'slides')}
                    >
                      {working === `${source.id}:slides` ? 'Making slides…' : 'Slides'}
                    </button>
                    <button
                      className="btn ghost small"
                      onClick={() => {
                        setRenaming(source.id)
                        setRenameValue(source.title)
                      }}
                    >
                      Rename
                    </button>
                    <button
                      className="btn danger small"
                      onClick={() => void remove(source)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="fineprint">
            Your <strong>NCERT book</strong> is the main reference; supplementary
            books and your class notes sit beside it, and{' '}
            <strong>Read from</strong> decides which one a question or a set of
            questions may use. Material is matched by keyword, so nothing is sent
            anywhere to be indexed. A summary or practice questions from a subject
            covers all of that subject's material. Open a flashcard or slide note
            and press <strong>Revise</strong> to work through it.
          </p>
        </section>

        <section className="card">
          <div className="card-head">
            <h3>Ask your material</h3>
            <span className="count">
              {messages.length
                ? `${Math.ceil(messages.length / 2)} question${messages.length > 2 ? 's' : ''}`
                : 'New conversation'}
            </span>
            {messages.length ? (
              <button
                className="btn ghost small"
                onClick={() => void startOver()}
              >
                Start over
              </button>
            ) : null}
          </div>

          {!data.ai.enabled ? (
            <p className="muted">
              Connect a key in Settings and questions start working. Adding,
              searching and reading material works without one.
            </p>
          ) : null}

          {messages.length === 0 && !pending ? (
            <p className="empty-line">
              {materialHere
                ? `Ask something ${scopeName} should answer from ${
                    reference === 'all'
                      ? 'any of your references'
                      : `your ${KIND_LABEL[reference].toLowerCase()}`
                  }, like “Explain the light reactions simply.”`
                : 'Add material first. Answers come from what you add.'}
            </p>
          ) : (
            <ol className="chat">
              {messages.map((message) => (
                <li key={message.id} className="chat-turn">
                  {message.role === 'student' ? (
                    <p className="chat-question">{message.body}</p>
                  ) : (
                    <div className="chat-answer">
                      <Prose text={message.body} />
                      <Citations citations={message.citations} />
                    </div>
                  )}
                </li>
              ))}
              {pending ? (
                <li className="chat-turn">
                  <p className="chat-question">{pending}</p>
                  <p className="muted small">Reading {scopeName}…</p>
                </li>
              ) : null}
            </ol>
          )}

          <div className="reference-row">
            <label className="field">
              <span>Read from</span>
              <select
                value={reference}
                aria-label="Reference to answer from"
                onChange={(event) =>
                  setReference(event.target.value as SourceKind | 'all')
                }
              >
                {REFERENCES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <form
            className="ask-form"
            onSubmit={(event) => {
              event.preventDefault()
              void ask()
            }}
          >
            <input
              value={question}
              maxLength={500}
              placeholder="Ask something your material should answer…"
              aria-label="Ask your material"
              onChange={(event) => setQuestion(event.target.value)}
              disabled={!ready || asking}
            />
            <button
              className="btn primary"
              disabled={!ready || asking || !question.trim()}
            >
              {asking ? 'Thinking…' : 'Ask'}
            </button>
          </form>
          <p className="fineprint">
            The answer sees only the paragraphs that match your question, and
            cites them like [1]. If the material does not cover it, it says so
            instead of answering from memory.
          </p>
        </section>
      </div>
    </div>
  )
}
