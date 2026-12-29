/**
 * Where the backend lives.
 *
 * Empty by default: the app then talks only to its own origin. A build hosted apart
 * from the backend sets VITE_API_BASE_URL (see docs/DEPLOYMENT.md).
 */
const BACKEND_ORIGIN = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')

export const API_BASE = `${BACKEND_ORIGIN}/api`

/** True when images go to a server, so the UI must not claim they stay on this computer. */
export const IS_REMOTE = BACKEND_ORIGIN !== ''
