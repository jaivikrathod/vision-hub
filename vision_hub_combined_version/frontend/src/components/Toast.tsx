/**
 * Short-lived notices ("Copied 3 boxes", "Marked as empty") that appear in a
 * corner instead of pushing the canvas down. Errors still use ErrorBanner,
 * because they need to stay until the user has read them.
 */

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

import { Icon } from './Icon'

type Tone = 'info' | 'success' | 'warning'

interface ToastItem {
  id: number
  message: string
  tone: Tone
}

interface ToastApi {
  show: (message: string, tone?: Tone) => void
}

const ToastContext = createContext<ToastApi>({ show: () => undefined })

/** How long a notice stays, in milliseconds; longer messages stay longer. */
function lifetime(message: string) {
  return Math.min(9000, 3000 + message.length * 40)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const show = useCallback(
    (message: string, tone: Tone = 'info') => {
      const id = nextId.current++
      // Keep at most three on screen; the oldest goes first.
      setItems((current) => [...current.slice(-2), { id, message, tone }])
      window.setTimeout(() => dismiss(id), lifetime(message))
    },
    [dismiss],
  )

  const api = useMemo(() => ({ show }), [show])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.tone}`}>
            <Icon name={item.tone === 'success' ? 'check' : item.tone === 'warning' ? 'alert' : 'info'} />
            <span>{item.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="Dismiss notice"
              onClick={() => dismiss(item.id)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  return useContext(ToastContext)
}
