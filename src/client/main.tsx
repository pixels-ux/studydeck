import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { WorkspaceData } from '../shared/types'
import { api, ApiError, rememberNotebook } from './api'
import Shell from './Shell'
import { WorkspaceProvider } from './workspace'
import { applyTheme, rememberTheme, themeChoice } from './theme'
import './style.css'

// The page was already painted by the inline script in index.html; this keeps
// the check in sync and starts following the system from now on.
applyTheme(themeChoice())
rememberTheme(themeChoice())

function App() {
  const [data, setData] = useState<WorkspaceData | null>(null)
  const [error, setError] = useState('')
  // The hosted app keeps the notebooks on the signed-in account.
  const [signedOut, setSignedOut] = useState(false)

  useEffect(() => {
    let live = true
    api<WorkspaceData>('/api/data')
      .then((workspace) => {
        if (!live) return
        // The server may have picked a different book than the stored one.
        rememberNotebook(workspace.notebookId)
        setData(workspace)
      })
      .catch((e) => {
        if (!live) return
        if (e instanceof ApiError && e.status === 401) {
          setSignedOut(true)
          return
        }
        setError(
          e instanceof Error ? e.message : 'Could not open your workspace.',
        )
      })
    return () => {
      live = false
    }
  }, [])

  // `/guest` sends the browser here when every guest workspace is taken.
  const guestFull =
    new URLSearchParams(window.location.search).get('guest') === 'full'

  if (signedOut)
    return (
      <div className="boot">
        <p>
          Sign in for notebooks that follow you to every device, or continue
          without an account and keep them in this browser.
        </p>
        <a className="btn primary" href="/auth/freebuff/signin">
          Sign in with Freebuff
        </a>
        {guestFull ? (
          <p className="fineprint">
            There is no room for another guest workspace right now, so signing
            in is the way in.
          </p>
        ) : (
          <a className="btn ghost" href="/guest">
            Continue without an account
          </a>
        )}
      </div>
    )
  if (error) return <div className="boot">{error}</div>
  if (!data) return <div className="boot">Opening your workspace…</div>
  return (
    <WorkspaceProvider initial={data}>
      <Shell />
    </WorkspaceProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
