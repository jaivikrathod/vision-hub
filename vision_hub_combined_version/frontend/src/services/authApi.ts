/** Client for signing up, in and out. */

import { request } from './api'
import { getSession, setSession, type Session } from './session'

export interface AuthStatus {
  enabled: boolean
  signup_allowed: boolean
  code_required: boolean
}

const post = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const authApi = {
  status: () => request<AuthStatus>('/auth/status'),
  signIn: async (email: string, password: string) =>
    setSession(await post<Session>('/auth/signin', { email, password })),
  signUp: async (email: string, password: string, code: string) =>
    setSession(await post<Session>('/auth/signup', { email, password, code })),
  signOut: async () => {
    if (!getSession()) return
    // Forget the session here even if the server cannot be reached.
    await post('/auth/signout', {}).catch(() => undefined)
    setSession(null)
  },
}
