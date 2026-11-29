import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Entry } from '../shared/types'
import { fmtDuration, fmtTime, minutesNow, todayISO } from './dates'
import {
  clockText,
  firstSession,
  studiedSeconds,
  tonightBlocks,
} from './session'
import { useWorkspace } from './workspace'

/** Survives a trip to another tab, so a break does not reset the clock. */
const STORE = 'studydeck.session.v1'

type Session = {
  blockId: string
  /** When the countdown ends, or null while paused. */
  endsAt: number | null
  remaining: number
  /** Seconds run on this block before the current run started. */
  studied: number
  /** When the current run started, or null while it is not running. */
  startedAt: number | null
}

const secondsOf = (block: Entry) => Math.max(0, block.endMin - block.startMin) * 60

function readStored(date: string, blocks: Entry[]): Session | null {
  try {
    const raw = localStorage.getItem(STORE)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Session> & { date?: string }
    if (
      parsed.date !== date ||
      typeof parsed.blockId !== 'string' ||
      !blocks.some((block) => block.id === parsed.blockId)
    )
      return null
    const now = Date.now()
    const storedEnds = typeof parsed.endsAt === 'number' ? parsed.endsAt : null
    const remaining =
      storedEnds !== null
        ? Math.max(0, Math.ceil((storedEnds - now) / 1000))
        : Math.max(0, Math.round(Number(parsed.remaining) || 0))
    const running = storedEnds !== null && remaining > 0
    const startedAt =
      running && typeof parsed.startedAt === 'number' ? parsed.startedAt : null
    // Seconds run before the page closed still count, up to the end of the
    // countdown that was in flight.
    const studied = studiedSeconds(
      {
        studied: Math.max(0, Math.round(Number(parsed.studied) || 0)),
        startedAt,
        endsAt: storedEnds,
      },
      now,
    )
    return {
      blockId: parsed.blockId,
      // A countdown that ran out while the page was closed is finished, not
      // silently restarted.
      endsAt: running ? storedEnds : null,
      remaining,
      studied,
      startedAt,
    }
  } catch {
    return null
  }
}

export default function SessionTimer() {
  const { data, recordStudy } = useWorkspace()
  const today = todayISO()
  const blocks = useMemo(
    () => tonightBlocks(data.entries, today),
    [data.entries, today],
  )
  const first = useMemo(() => firstSession(blocks, minutesNow()), [blocks])

  const [session, setSession] = useState<Session>(() => {
    const stored = readStored(today, blocks)
    if (stored) return stored
    if (!first) return emptySession('', 0)
    return emptySession(first.id, secondsOf(first))
  })

  // A saved block can disappear when tonight's plan is rebuilt.
  useEffect(() => {
    if (!blocks.length || blocks.some((block) => block.id === session.blockId))
      return
    const next = firstSession(blocks, minutesNow())
    if (!next) return
    setSession(emptySession(next.id, secondsOf(next)))
  }, [blocks, session.blockId])

  useEffect(() => {
    if (!session.blockId) return
    try {
      localStorage.setItem(STORE, JSON.stringify({ date: today, ...session }))
    } catch {
      // A browser that refuses storage still gets a working timer.
    }
  }, [session, today])

  // The countdown is measured from a timestamp, so a slow tab cannot drift.
  useEffect(() => {
    if (session.endsAt === null) return
    const endsAt = session.endsAt
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
      setSession((current) =>
        current.endsAt !== endsAt
          ? current
          : {
              ...current,
              remaining,
              // When the bell goes, the run in flight is banked so the studied
              // minutes are exactly the ones that were counted down.
              studied: remaining > 0 ? current.studied : studiedSeconds(current),
              startedAt: remaining > 0 ? current.startedAt : null,
              endsAt: remaining > 0 ? endsAt : null,
            },
      )
    }
    tick()
    const handle = window.setInterval(tick, 1000)
    return () => window.clearInterval(handle)
  }, [session.endsAt])

  // The minutes so far, ready to send even from a cleanup that has no render
  // to read from.
  const latest = useRef({ date: today, entryId: '', minutes: 0, rest: false })
  const kind = blocks.find((item) => item.id === session.blockId)?.kind
  latest.current = {
    date: today,
    entryId: session.blockId,
    minutes: Math.round(studiedSeconds(session) / 60),
    // A break is not study, so it never counts against the evening's plan.
    rest: kind === 'break',
  }
  const sent = useRef(0)
  const flush = useCallback(() => {
    const { date, entryId, minutes, rest } = latest.current
    if (rest || !entryId || minutes <= 0 || minutes === sent.current) return
    sent.current = minutes
    void recordStudy(date, entryId, minutes).catch(() => {
      // A minute that cannot be saved is not worth breaking the timer over.
    })
  }, [recordStudy])

  // Another block is another record, so the same count may be sent again.
  useEffect(() => {
    sent.current = 0
  }, [session.blockId])

  // Banked as it goes, so closing the tab does not lose the evening.
  useEffect(() => {
    const handle = window.setInterval(flush, 30_000)
    const onHide = () => flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearInterval(handle)
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [flush])

  if (!blocks.length || !first) return null

  const block = blocks.find((item) => item.id === session.blockId) ?? first
  const total = secondsOf(block)
  const running = session.endsAt !== null
  const finished = !running && session.remaining === 0
  const studiedMin = Math.round(studiedSeconds(session) / 60)
  const progress = total
    ? Math.min(100, Math.max(0, (1 - session.remaining / total) * 100))
    : 0
  const now = blocks.find(
    (item) => item.startMin <= minutesNow() && item.endMin > minutesNow(),
  )
  const studyMinutes = blocks
    .filter((item) => item.kind !== 'break')
    .reduce((sum, item) => sum + item.endMin - item.startMin, 0)

  const start = (seconds = session.remaining) => {
    const at = Date.now()
    setSession((current) => ({
      ...current,
      remaining: seconds,
      endsAt: at + seconds * 1000,
      startedAt: current.startedAt ?? at,
    }))
  }

  const pause = () =>
    setSession((current) => ({
      ...current,
      endsAt: null,
      startedAt: null,
      studied: studiedSeconds(current),
      remaining:
        current.endsAt !== null
          ? Math.max(0, Math.ceil((current.endsAt - Date.now()) / 1000))
          : current.remaining,
    }))

  const choose = (entry: Entry) => {
    flush()
    setSession(emptySession(entry.id, secondsOf(entry)))
  }

  const nextBlock = () => {
    const index = blocks.findIndex((item) => item.id === block.id)
    choose(blocks[(index + 1) % blocks.length]!)
  }

  return (
    <section className="card session-card">
      <div className="card-head">
        <h3>Tonight’s session</h3>
        <span className="count">
          {fmtDuration(studyMinutes)} planned · {fmtDuration(studiedMin)} studied
        </span>
      </div>
      <div className="session-body">
        <div className="session-now">
          <p className="eyebrow">
            {finished
              ? 'Time’s up'
              : running
                ? 'Running'
                : block.kind === 'break'
                  ? 'Break'
                  : 'Study block'}
          </p>
          <p className="session-title">
            {block.title}
            {now?.id === block.id ? <span className="session-badge">now</span> : null}
          </p>
          <p className="session-clock" role="timer">
            {clockText(session.remaining)}
          </p>
          <p className="muted small">
            {fmtTime(block.startMin)} – {fmtTime(block.endMin)} ·{' '}
            {fmtDuration(block.endMin - block.startMin)} planned ·{' '}
            {fmtDuration(studiedMin)} studied
            {finished ? ' · done' : ''}
          </p>
          <div className="session-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() =>
                running ? pause() : start(session.remaining > 0 ? session.remaining : total)
              }
            >
              {running
                ? 'Pause'
                : finished
                  ? 'Start again'
                  : session.remaining < total
                    ? 'Resume'
                    : 'Start'}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                setSession((current) => ({
                  ...current,
                  remaining: current.remaining + 300,
                  endsAt: current.endsAt === null ? null : current.endsAt + 300_000,
                }))
              }
            >
              +5 min
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() =>
                setSession((current) => ({
                  ...current,
                  remaining: total,
                  endsAt: null,
                  startedAt: null,
                  // Restarting a block never erases the time already studied.
                  studied: studiedSeconds(current),
                }))
              }
            >
              Reset
            </button>
            <button type="button" className="btn ghost" onClick={nextBlock}>
              Next block
            </button>
          </div>
        </div>
        <ol className="session-blocks">
          {blocks.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                className={entry.id === block.id ? 'session-block active' : 'session-block'}
                onClick={() => choose(entry)}
              >
                <span className="session-block-time">{fmtTime(entry.startMin)}</span>
                <span className="session-block-title">
                  {entry.kind === 'break' ? 'Break' : entry.title}
                </span>
                <span className="muted small">
                  {fmtDuration(entry.endMin - entry.startMin)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/** A block at its start: nothing run yet, nothing counted. */
function emptySession(blockId: string, seconds: number): Session {
  return { blockId, remaining: seconds, endsAt: null, studied: 0, startedAt: null }
}
