/**
 * The signed-in account, kept in this browser.
 *
 * Only used when the backend has accounts turned on. `api.ts` sends the token in a header;
 * <img>, <video> and download links cannot, so their URLs carry the media token instead,
 * which opens files but cannot change anything.
 */

export interface Session {
  email: string
  token: string
  media_token: string
}

const KEY = 'vision-hub-session'
const listeners = new Set<() => void>()

function load(): Session | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Session> | null
    return saved?.email && saved.token && saved.media_token ? (saved as Session) : null
  } catch {
    return null
  }
}

let current = load()

export const getSession = (): Session | null => current

export function setSession(session: Session | null): void {
  current = session
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage is blocked: the session lasts until the page is closed.
  }
  listeners.forEach((listener) => listener())
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Signing in or out in another tab applies here too.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return
  current = load()
  listeners.forEach((listener) => listener())
})

/** A URL the browser loads by itself, with access to the user's files. */
export function fileUrl(url: string): string {
  if (!current) return url
  return `${url}${url.includes('?') ? '&' : '?'}media_token=${encodeURIComponent(current.media_token)}`
}
