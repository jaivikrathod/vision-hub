/** Shows the sign-in page until there is a session, when the backend uses accounts. */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { SignInPage } from '../pages/SignIn'
import { authApi, type AuthStatus } from '../services/authApi'
import { getSession, subscribe } from '../services/session'

export function AuthGate({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, getSession)
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadStatus = useCallback(() => {
    setError(null)
    authApi.status().then(setStatus, (cause: Error) => setError(cause.message))
  }, [])
  useEffect(loadStatus, [loadStatus])

  if (error) {
    return (
      <main className="auth-page">
        <div className="card auth-card">
          <h1>Vision Hub</h1>
          <p role="alert">{error}</p>
          <button type="button" className="btn btn-primary" onClick={loadStatus}>Try again</button>
        </div>
      </main>
    )
  }
  if (!status) return <main className="auth-page"><p className="muted">Loading…</p></main>
  if (!status.enabled) return <>{children}</>
  if (!session) return <SignInPage status={status} />
  // The key drops every loaded page when the account changes.
  return <div className="auth-session" key={session.token}>{children}</div>
}
