import { useCallback, useEffect, useState } from 'react'
import type { BackupEntry } from '../shared/types'
import { api } from './api'
import ApiKeys from './ApiKeys'
import type { ThemeChoice } from './theme'
import { useWorkspace } from './workspace'

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: 'system', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

/** "27 Nov, 18:04" — short enough for a list, exact enough to choose from. */
function writtenAt(stamp: number): string {
  return new Date(stamp).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** The notebooks in a copy, short enough to sit in one row. */
function notebookNames(names: string[]): string {
  return names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

function sizeOf(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function Settings({
  theme,
  onTheme,
  onOpenSetup,
}: {
  theme: ThemeChoice
  onTheme: (choice: ThemeChoice) => void
  onOpenSetup: () => void
}) {
  const { data, refresh } = useWorkspace()
  const [copies, setCopies] = useState<BackupEntry[] | null>(null)
  const [copyError, setCopyError] = useState('')
  const [restoring, setRestoring] = useState('')
  const [notice, setNotice] = useState('')
  const [claiming, setClaiming] = useState(false)
  const [claimNotice, setClaimNotice] = useState('')
  const [claimError, setClaimError] = useState('')

  const loadCopies = useCallback(async () => {
    try {
      const result = await api<{ backups: BackupEntry[] }>('/api/backups')
      setCopies(result.backups)
    } catch (e) {
      setCopies([])
      setCopyError(
        e instanceof Error
          ? e.message
          : 'The automatic copies could not be read.',
      )
    }
  }, [])

  useEffect(() => {
    void loadCopies()
  }, [loadCopies])

  /** Moves the notebooks this browser built before signing in onto the account. */
  async function claimGuest() {
    setClaiming(true)
    setClaimError('')
    setClaimNotice('')
    try {
      const result = await api<{ moved: number }>('/api/account/claim', {
        method: 'POST',
      })
      await refresh()
      setClaimNotice(
        result.moved === 1
          ? 'Your guest notebook is now in this account.'
          : `Moved ${result.moved} guest notebooks into this account.`,
      )
    } catch (e) {
      setClaimError(
        e instanceof Error ? e.message : 'Those notebooks could not be moved.',
      )
    } finally {
      setClaiming(false)
    }
  }

  async function restoreCopy(copy: BackupEntry) {
    const when = writtenAt(copy.writtenAt)
    // Name the copy's notebooks, and anything here that it would drop.
    const held = copy.notebooks.length
      ? copy.notebooks.join(', ')
      : 'no notebooks'
    const inCopy = new Set(copy.notebooks.map((name) => name.toLowerCase()))
    const removed = data.notebooks
      .map((notebook) => notebook.name)
      .filter((name) => !inCopy.has(name.toLowerCase()))
    const proceed = window.confirm(
      [
        `Put back the copy from ${when}?`,
        '',
        `It holds: ${held}.`,
        removed.length
          ? `Not in it, so removed: ${removed.join(', ')}. Everything else is replaced with what the copy holds.`
          : 'Every notebook here is replaced with what the copy holds.',
        'The workspace as it is now is kept as a new automatic copy first, so you can come back to it.',
      ].join('\n'),
    )
    if (!proceed) return
    setRestoring(copy.name)
    setCopyError('')
    setNotice('')
    try {
      await api<unknown>(`/api/backups/${encodeURIComponent(copy.name)}/restore`, {
        method: 'POST',
      })
      await refresh()
      await loadCopies()
      setNotice(`Put back the copy from ${when}.`)
    } catch (e) {
      setCopyError(
        e instanceof Error ? e.message : 'That copy could not be put back.',
      )
    } finally {
      setRestoring('')
    }
  }

  return (
    <div className="stack">
      <ApiKeys />

      <section className="card">
        <div className="card-head">
          <h3>Appearance</h3>
          <span className="count">
            {THEMES.find((item) => item.id === theme)?.label ?? 'Auto'} theme
          </span>
        </div>
        <p className="muted">
          Auto follows the light or dark setting of this device. Light and Dark
          stay put until you change them, and the browser&rsquo;s own toolbar is
          painted to match.
        </p>
        <div className="theme-picker" role="group" aria-label="Colour theme">
          {THEMES.map((option) => (
            <button
              key={option.id}
              type="button"
              className={
                theme === option.id ? 'theme-option active' : 'theme-option'
              }
              aria-pressed={theme === option.id}
              onClick={() => onTheme(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="fineprint">
          The choice is remembered in this browser only.
        </p>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Keyboard</h3>
          <span className="count">Works anywhere</span>
        </div>
        <ul className="shortcut-list">
          <li>
            <span className="shortcut-keys">
              <kbd>⌘</kbd>
              <kbd>K</kbd>
              <span className="shortcut-or">or</span>
              <kbd>Ctrl</kbd>
              <kbd>K</kbd>
            </span>
            <span>Search notes, material, work, chapters and notebooks</span>
          </li>
          <li>
            <span className="shortcut-keys">
              <kbd>Esc</kbd>
            </span>
            <span>Close the search</span>
          </li>
          <li>
            <span className="shortcut-keys">
              <kbd>Space</kbd>
            </span>
            <span>Show the answer while reviewing</span>
          </li>
          <li>
            <span className="shortcut-keys">
              <kbd>1</kbd>
              <kbd>2</kbd>
              <kbd>3</kbd>
              <kbd>4</kbd>
            </span>
            <span>Again, Hard, Good, Easy — once the answer is showing</span>
          </li>
        </ul>
        <p className="fineprint">
          The tab title carries the number of cards due, so another tab shows
          what is waiting.
        </p>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Your data</h3>
          <span className="count">
            {data.notebooks.length} notebook
            {data.notebooks.length === 1 ? '' : 's'}
          </span>
        </div>
        <p className="muted">
          Every notebook, note, timetable, task and library chat lives in one
          SQLite database on this server. Keep a copy as a JSON file whenever
          you like, or open class setup to import a backup, change your
          timetable or empty a notebook.
        </p>
        <p className="fineprint">
          Studydeck also keeps a rolling copy on its own — before anything can
          be emptied, and now and then while you work —{' '}
          {data.account.hosted ? (
            <>in this site&rsquo;s database, keeping the newest seven.</>
          ) : (
            <>
              in a <code>backups</code> folder beside the data file, keeping the
              newest seven.
            </>
          )}{' '}
          If that copy cannot be written, the delete stops instead of going
          ahead. Put any of them back below.
        </p>
        <div className="backup-list">
          <div className="backup-head">
            <h4>Automatic backups</h4>
            <span className="count">
              {copies === null ? 'Reading them' : `${copies.length} kept`}
            </span>
          </div>
          {copies === null ? null : copies.length === 0 ? (
            <p className="muted">
              No copies yet. One is written as you work, and again before
              anything can be emptied.
            </p>
          ) : (
            <ul className="backup-rows">
              {copies.map((copy) => (
                <li key={copy.name}>
                  <span className="backup-when">
                    <strong>{writtenAt(copy.writtenAt)}</strong>
                    {copy.notebooks.length ? (
                      <span className="backup-books">
                        {notebookNames(copy.notebooks)}
                      </span>
                    ) : null}
                    <span className="muted">
                      {copy.summary} · {sizeOf(copy.bytes)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn ghost small"
                    disabled={Boolean(restoring)}
                    onClick={() => void restoreCopy(copy)}
                  >
                    {restoring === copy.name ? 'Putting back…' : 'Restore'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {copyError ? <p className="error">{copyError}</p> : null}
          {notice ? <p className="fineprint">{notice}</p> : null}
        </div>
        <div className="form-actions">
          <a className="btn ghost" href="/api/export" download>
            Download a backup
          </a>
          <button type="button" className="btn ghost" onClick={onOpenSetup}>
            Open class setup
          </button>
        </div>
      </section>

      {data.account.guest ? (
        <section className="card">
          <div className="card-head">
            <h3>Account</h3>
            <span className="count">No account</span>
          </div>
          <p className="muted">
            You are working without an account, so these notebooks live in this
            browser only. Signing in opens your Freebuff account and its own
            notebooks, on every device you use; these guest notebooks stay here
            and come back when you sign out.
          </p>
          <div className="form-actions">
            <a className="btn" href="/auth/freebuff/signin">
              Sign in with Freebuff
            </a>
          </div>
        </section>
      ) : data.account.hosted ? (
        <section className="card">
          <div className="card-head">
            <h3>Account</h3>
            <span className="count">Signed in with Freebuff</span>
          </div>
          <p className="muted">
            Your notebooks are kept on your Freebuff account, so signing in on
            another device opens the same ones. Signing out leaves them here,
            waiting for the next sign-in.
          </p>
          {data.account.guestNotebooks > 0 ? (
            <>
              <p className="muted">
                The notebooks you made before signing in are still in this
                browser. Keeping them puts them in your account too.
              </p>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={claiming}
                  onClick={() => void claimGuest()}
                >
                  {claiming
                    ? 'Moving…'
                    : `Keep ${data.account.guestNotebooks} guest ${
                        data.account.guestNotebooks === 1
                          ? 'notebook'
                          : 'notebooks'
                      }`}
                </button>
              </div>
            </>
          ) : null}
          {claimNotice ? <p className="fineprint">{claimNotice}</p> : null}
          {claimError ? <p className="error">{claimError}</p> : null}
          {/* The auth route only accepts a form post, never a plain link. */}
          <form method="post" action="/auth/freebuff/signout">
            <input type="hidden" name="returnTo" value="/" />
            <button type="submit" className="btn ghost">
              Sign out
            </button>
          </form>
        </section>
      ) : null}
    </div>
  )
}
