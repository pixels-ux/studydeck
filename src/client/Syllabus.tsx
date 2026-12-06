import { useEffect } from 'react'
import { unitsFor } from '../shared/curriculum'
import { fmtDate } from './dates'
import type { Source, SourceKind, Subject } from '../shared/types'
import { useWorkspace } from './workspace'

export default function Syllabus({
  focus,
  onFocused,
  onNavigate,
}: {
  focus?: { subjectId: string; chapter: string } | null
  onFocused?: () => void
  onNavigate?: (tab: 'library') => void
}) {
  const { data, toggleChapter } = useWorkspace()
  const classLevel = data.profile?.classLevel ?? 10
  const covered = new Set(data.syllabus.map((tick) => `${tick.subjectId}::${tick.chapter}`))

  // What the Library already holds, per subject, so a gap in the main book is
  // visible here instead of only when a chapter is opened in the Library.
  const material = new Map<string, Source[]>()
  for (const source of data.sources) {
    if (!source.subjectId) continue
    const held = material.get(source.subjectId)
    if (held) held.push(source)
    else material.set(source.subjectId, [source])
  }

  /**
   * The reference a chapter already has, or null when it has none yet. The
   * chapter is stored on the material, so renaming an item keeps its badge.
   */
  const referenceOf = (subjectId: string, chapter: string): SourceKind | null => {
    const name = chapter.trim().toLowerCase()
    const matches = (material.get(subjectId) ?? []).filter(
      (source) => source.chapter.trim().toLowerCase() === name,
    )
    const best = matches.find((source) => source.kind === 'ncert') ?? matches[0]
    return best ? best.kind : null
  }

  /** Sends a chapter to the Library with its form filled in for it. */
  const addChapter = (subject: Subject, chapter: string) => {
    sessionStorage.setItem(
      'studydeck:newMaterial',
      JSON.stringify({ subjectId: subject.id, chapter, kind: 'ncert' }),
    )
    onNavigate?.('library')
  }

  const rows = data.subjects.map((subject) => {
    const chapters = unitsFor(classLevel, subject.name)
    const done = chapters.filter((chapter) =>
      covered.has(`${subject.id}::${chapter}`),
    ).length
    const refs = chapters.map((chapter) => referenceOf(subject.id, chapter))
    return {
      subject,
      chapters,
      done,
      ncert: refs.filter((kind) => kind === 'ncert').length,
      held: refs.filter((kind) => kind !== null).length,
    }
  })
  const tracked = rows.filter((row) => row.chapters.length > 0)
  const untracked = rows.filter((row) => row.chapters.length === 0)
  const totalChapters = tracked.reduce((sum, row) => sum + row.chapters.length, 0)
  const totalDone = tracked.reduce((sum, row) => sum + row.done, 0)
  const totalNcert = tracked.reduce((sum, row) => sum + row.ncert, 0)
  const percent = totalChapters ? Math.round((totalDone / totalChapters) * 100) : 0

  // A chapter searched for in the command box is scrolled into view.
  useEffect(() => {
    if (!focus) return
    const row = rows.find((item) => item.subject.id === focus.subjectId)
    const position = row ? row.chapters.indexOf(focus.chapter) : -1
    const target =
      position >= 0
        ? document.getElementById(`chapter-${focus.subjectId}-${position}`)
        : document.getElementById(`subject-${focus.subjectId}`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    onFocused?.()
  }, [focus])

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h3>NCERT chapters covered</h3>
          <span className="count">
            {totalDone} of {totalChapters}
          </span>
        </div>
        <p className="muted">
          Tick a chapter once you have revised it. Today shows what is left
          before each exam.
        </p>
        <div className="progress" role="img" aria-label={`${percent}% of chapters ticked`}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <p className="fineprint">
          {totalChapters
            ? `${percent}% of your Class ${classLevel} chapters are ticked, and ${totalNcert} of ${totalChapters} already have their NCERT chapter in the Library.`
            : `Studydeck has no chapter list for these subjects yet. Add a subject named like a CBSE subject, such as Mathematics or Science.`}
        </p>
      </section>

      {tracked.map(({ subject, chapters, done, ncert, held }) => {
        const subjectPercent = Math.round((done / chapters.length) * 100)
        return (
          <section className="card" key={subject.id} id={`subject-${subject.id}`}>
            <div className="card-head">
              <h3>
                <span
                  className="subject-dot"
                  style={{ background: subject.color }}
                />
                {subject.name}
              </h3>
              <span className="count">
                {done} of {chapters.length}
                {` · ${ncert} with NCERT`}
                {held > ncert ? ` · ${held} with material` : ''}
                {subject.examDate ? ` · exam ${fmtDate(subject.examDate)}` : ''}
              </span>
            </div>
            <div className="progress">
              <span style={{ width: `${subjectPercent}%`, background: subject.color }} />
            </div>
            <ul className="chapter-list">
              {chapters.map((chapter, position) => {
                const isDone = covered.has(`${subject.id}::${chapter}`)
                const kind = referenceOf(subject.id, chapter)
                return (
                  <li key={chapter} className="chapter-row">
                    <label
                      id={`chapter-${subject.id}-${position}`}
                      className={isDone ? 'chapter on' : 'chapter'}
                    >
                      <input
                        type="checkbox"
                        checked={isDone}
                        onChange={() => void toggleChapter(subject.id, chapter, !isDone)}
                      />
                      <span>{chapter}</span>
                    </label>
                    {kind ? (
                      <span
                        className={`chapter-ref is-${kind}`}
                        title={
                          kind === 'ncert'
                            ? 'The NCERT chapter is in your Library'
                            : kind === 'book'
                              ? 'A supplementary book covers this chapter'
                              : 'Your class notes cover this chapter'
                        }
                      >
                        {kind === 'ncert'
                          ? 'NCERT'
                          : kind === 'book'
                            ? 'Book'
                            : 'Class notes'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="chapter-ref is-empty"
                        aria-label={`Add the NCERT chapter for ${chapter}`}
                        title="Add this chapter to your Library"
                        onClick={() => addChapter(subject, chapter)}
                      >
                        + Add
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}

      {untracked.length ? (
        <p className="fineprint">
          No NCERT chapter list for{' '}
          {untracked.map((row) => row.subject.name).join(', ')}: those subjects
          are still on your timetable, just without a chapter checklist.
        </p>
      ) : null}
    </div>
  )
}
