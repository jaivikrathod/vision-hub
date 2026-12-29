/** Sign in, or create an account. */

import { useState, type FormEvent } from 'react'

import { ApiError } from '../services/api'
import { authApi, type AuthStatus } from '../services/authApi'

const MIN_PASSWORD = 8

export function SignInPage({ status }: { status: AuthStatus }) {
  const [creating, setCreating] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (creating) await authApi.signUp(email, password, code)
      else await authApi.signIn(email, password)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Something went wrong. Please try again.')
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(event) => void submit(event)}>
        <h1>{creating ? 'Create your account' : 'Sign in to Vision Hub'}</h1>
        {error && <div className="banner banner-error" role="alert">{error}</div>}
        <label className="field">
          <span>Email</span>
          <input
            className="input" type="email" autoComplete="email" required autoFocus
            value={email} onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{creating ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password'}</span>
          <input
            className="input" type="password" required
            autoComplete={creating ? 'new-password' : 'current-password'}
            minLength={creating ? MIN_PASSWORD : undefined}
            value={password} onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {creating && status.code_required && (
          <label className="field">
            <span>Sign-up code (ask the site owner)</span>
            <input
              className="input" required autoComplete="off"
              value={code} onChange={(event) => setCode(event.target.value)}
            />
          </label>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Please wait…' : creating ? 'Create account' : 'Sign in'}
        </button>
        {status.signup_allowed && (
          <button
            type="button" className="btn btn-ghost"
            onClick={() => { setCreating(!creating); setError(null) }}
          >
            {creating ? 'I already have an account' : 'Create an account'}
          </button>
        )}
      </form>
    </main>
  )
}
