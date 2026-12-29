/**
 * Ways to add images to a project:
 *
 * - **Upload photos / a folder**: the browser sends the files and the app keeps
 *   its own copy under the project folder.
 * - **Use a folder on this computer**: the images are read where they are, by
 *   path; nothing is copied.
 *
 * Uploads go in small batches so a large folder shows progress and one bad
 * file never sinks the rest.
 */

import { useEffect, useRef, useState, type FormEvent } from 'react'

import { api, ApiError } from '../services/api'
import { IS_REMOTE } from '../services/config'
import type { ImportResult } from '../types'
import { Icon } from './Icon'

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.bmp']
const BATCH_SIZE = 20
export const IMAGE_ACCEPT = IMAGE_EXTENSIONS.join(',')

export const isImageFile = (file: File) =>
  IMAGE_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))

/** Add up two results (several upload batches become one summary). */
function combine(a: ImportResult, b: ImportResult): ImportResult {
  return {
    imported: a.imported + b.imported,
    skipped_duplicates: a.skipped_duplicates + b.skipped_duplicates,
    skipped_existing: a.skipped_existing + b.skipped_existing,
    failed: a.failed + b.failed,
    errors: [...a.errors, ...b.errors],
    total_found: a.total_found + b.total_found,
  }
}

const EMPTY: ImportResult = {
  imported: 0, skipped_duplicates: 0, skipped_existing: 0, failed: 0, errors: [], total_found: 0,
}

/** One sentence about what an import or upload did. */
export function describeImport(result: ImportResult, ignored = 0): string {
  const parts = [`Added ${result.imported} image${result.imported === 1 ? '' : 's'}`]
  if (result.skipped_duplicates) parts.push(`${result.skipped_duplicates} duplicate${result.skipped_duplicates === 1 ? '' : 's'} skipped`)
  if (result.skipped_existing) parts.push(`${result.skipped_existing} already in the project`)
  if (result.failed) parts.push(`${result.failed} unreadable`)
  if (ignored) parts.push(`${ignored} non-image file${ignored === 1 ? '' : 's'} ignored`)
  return `${parts.join(', ')}.`
}

interface Props {
  projectId: number
  /** Called after every completed upload or import, with a summary line. */
  onAdded: (result: ImportResult, message: string) => void
  onError: (message: string) => void
  /** Show the options as buttons (empty project) instead of a dropdown. */
  inline?: boolean
}

export function AddImagesMenu({ projectId, onAdded, onError, inline = false }: Props) {
  const [open, setOpen] = useState(false)
  // The sidebar scrolls (and clips); the menu is fixed-positioned under the button instead.
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [folderPath, setFolderPath] = useState('')
  const [showPath, setShowPath] = useState(inline)
  const filesInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)

  // `webkitdirectory` lets the user pick a whole folder; React has no prop for it.
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '')
    folderInput.current?.setAttribute('directory', '')
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const close = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const upload = async (picked: File[]) => {
    setOpen(false)
    const files = picked.filter(isImageFile)
    const ignored = picked.length - files.length
    if (!files.length) {
      onError(picked.length ? 'None of the chosen files are images (JPG, PNG, WEBP or BMP).' : 'No files chosen.')
      return
    }
    let total = EMPTY
    try {
      for (let start = 0; start < files.length; start += BATCH_SIZE) {
        setBusy(`Uploading ${Math.min(start + BATCH_SIZE, files.length)} of ${files.length}…`)
        total = combine(total, await api.uploadImages(projectId, files.slice(start, start + BATCH_SIZE)))
      }
      onAdded(total, describeImport(total, ignored))
    } catch (cause) {
      if (total.imported) onAdded(total, describeImport(total, ignored))
      onError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  const importPath = async (event: FormEvent) => {
    event.preventDefault()
    if (!folderPath.trim()) return
    setBusy('Reading folder…')
    try {
      const result = await api.importFolder(projectId, { directory: folderPath.trim() })
      onAdded(result, describeImport(result))
      setFolderPath('')
      setOpen(false)
      if (!inline) setShowPath(false)
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  const inputs = (
    <>
      <input
        ref={filesInput} type="file" multiple accept={IMAGE_ACCEPT} hidden aria-label="Choose photos to upload"
        onChange={(event) => {
          void upload(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      <input
        ref={folderInput} type="file" multiple hidden aria-label="Choose a folder to upload"
        onChange={(event) => {
          void upload(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
    </>
  )

  const pathForm = (
    <form className="add-images-path" onSubmit={importPath}>
      <label className="field">
        <span>{IS_REMOTE ? 'Folder on the server' : 'Folder on this computer'}</span>
        <input
          className="input" placeholder="/home/you/photos" value={folderPath} autoFocus={!inline}
          onChange={(event) => setFolderPath(event.target.value)}
        />
      </label>
      <p className="muted small">Read where they are, subfolders included. Nothing is copied.</p>
      <button type="submit" className="btn btn-secondary small" disabled={!folderPath.trim() || Boolean(busy)}>
        <Icon name="folder" size={14} /> Import folder
      </button>
    </form>
  )

  if (inline) {
    return (
      <div className="add-images-inline">
        {inputs}
        <div className="button-row">
          <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => filesInput.current?.click()}>
            <Icon name="plus" /> Upload photos
          </button>
          <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => folderInput.current?.click()}>
            <Icon name="folder" /> Upload a folder
          </button>
        </div>
        {busy && <p className="muted small" role="status">{busy}</p>}
        <div className="add-images-or"><span>or</span></div>
        {pathForm}
      </div>
    )
  }

  return (
    <div className="add-images" ref={root}>
      {inputs}
      <button
        type="button" className="btn btn-secondary small" aria-haspopup="menu" aria-expanded={open}
        disabled={Boolean(busy)}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setMenuPosition({ top: box.bottom + 4, left: box.left })
          setOpen(!open)
        }}
      >
        <Icon name="plus" size={14} /> {busy ?? 'Add images'}
      </button>
      {open && (
        <div
          className="add-images-menu" role="menu"
          style={menuPosition ? { top: menuPosition.top, left: menuPosition.left } : undefined}
        >
          <button type="button" role="menuitem" onClick={() => filesInput.current?.click()}>
            <Icon name="plus" size={16} />
            <span><strong>Upload photos</strong><span className="muted small">Choose image files; the app keeps a copy</span></span>
          </button>
          <button type="button" role="menuitem" onClick={() => folderInput.current?.click()}>
            <Icon name="folder" size={16} />
            <span><strong>Upload a folder</strong><span className="muted small">Every image in a folder you pick</span></span>
          </button>
          <button type="button" role="menuitem" onClick={() => setShowPath(!showPath)}>
            <Icon name="folder" size={16} />
            <span><strong>{IS_REMOTE ? 'Use a folder on the server' : 'Use a folder on this computer'}</strong><span className="muted small">By path, read in place</span></span>
          </button>
          {showPath && pathForm}
        </div>
      )}
    </div>
  )
}
