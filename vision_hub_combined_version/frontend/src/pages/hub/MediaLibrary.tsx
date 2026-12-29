/**
 * The analysis media library: upload images and videos, see their scan status,
 * and start an analysis. Uploads are stored under DATA_ROOT/analysis only.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState, ErrorBanner, Spinner, StatusPill } from '../../components/Common'
import { useToast } from '../../components/Toast'
import { formatBytes, formatSeconds } from '../../hub/overlay'
import type { Media, MediaKind, MediaPage } from '../../hub/types'
import { IS_REMOTE } from '../../services/config'
import { hubApi, hubUrls } from '../../services/hubApi'

export const ACCEPT = '.mp4,.avi,.mov,.mkv,.jpg,.jpeg,.png,.bmp,.webp,.tif,.tiff'

interface UploadItem {
  name: string
  state: 'uploading' | 'done' | 'failed'
  message?: string
}

export function mediaMeta(media: Media): string {
  const size = media.width && media.height ? `${media.width}×${media.height}` : null
  if (media.kind === 'image') return [size, media.codec?.toUpperCase(), formatBytes(media.file_size)].filter(Boolean).join(' · ')
  return [formatSeconds(media.duration), size, media.fps ? `${media.fps.toFixed(0)} fps` : null, formatBytes(media.file_size)]
    .filter(Boolean)
    .join(' · ')
}

export function MediaLibraryPage() {
  const toast = useToast()
  const [kind, setKind] = useState<MediaKind | null>(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<MediaPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploads, setUploads] = useState<UploadItem[]>([])
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      setData(await hubApi.listMedia({ page, kind, search }))
      setError(null)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }, [page, kind, search])

  useEffect(() => {
    void load()
  }, [load])

  // Keep polling while anything is still being scanned.
  const scanning = data?.items.some((m) => m.status === 'scanning' || m.status === 'uploaded') ?? false
  useEffect(() => {
    if (!scanning) return undefined
    const timer = window.setInterval(() => void load(), 1500)
    return () => window.clearInterval(timer)
  }, [scanning, load])

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return
    setUploads(files.map((file) => ({ name: file.name, state: 'uploading' })))
    // One at a time: each upload streams to disk and is probed before the next.
    for (const [index, file] of files.entries()) {
      try {
        await hubApi.uploadMedia(file)
        setUploads((list) => list.map((item, i) => (i === index ? { ...item, state: 'done' } : item)))
      } catch (cause) {
        const message = (cause as Error).message
        setUploads((list) => list.map((item, i) => (i === index ? { ...item, state: 'failed', message } : item)))
      }
      void load()
    }
  }

  const remove = async (media: Media) => {
    if (!window.confirm(`Delete "${media.filename}" and its ${media.job_count} analysis result(s)? This cannot be undone.`)) {
      return
    }
    try {
      await hubApi.deleteMedia(media.id)
      toast.show(`Deleted ${media.filename}`)
      void load()
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Media</h1>
          <p className="muted">
            Images and videos to analyse.{' '}
            {IS_REMOTE
              ? 'They are uploaded to the server and stored there until you delete them.'
              : 'They are copied into this app’s data folder and never leave this computer.'}
          </p>
        </div>
        <Link className="btn btn-primary" to="/hub/new">New analysis</Link>
      </header>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <section
        className={`dropzone ${dragging ? 'dropzone-active' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          void uploadFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <p><strong>Drop images or videos here</strong></p>
        <p className="muted small">JPG, PNG, BMP, WEBP, TIFF · MP4, MOV, AVI, MKV</p>
        <button type="button" className="btn btn-secondary" onClick={() => input.current?.click()}>
          Choose files
        </button>
        <input
          ref={input} type="file" multiple accept={ACCEPT} hidden aria-label="Choose files to upload"
          onChange={(event) => {
            void uploadFiles(Array.from(event.target.files ?? []))
            event.target.value = ''
          }}
        />
        {uploads.length > 0 && (
          <ul className="upload-list">
            {uploads.map((item, index) => (
              <li key={`${item.name}-${index}`} className={`upload-${item.state}`}>
                <span>{item.name}</span>
                <span className="small">
                  {item.state === 'uploading' ? 'uploading…' : item.state === 'done' ? 'added' : item.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="toolbar-line">
        <div className="segmented" role="group" aria-label="Show">
          {([[null, 'All'], ['image', 'Images'], ['video', 'Videos']] as const).map(([value, label]) => (
            <button
              key={label} type="button" className={kind === value ? 'active' : ''}
              onClick={() => {
                setKind(value)
                setPage(1)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          className="input search-input" placeholder="Search by file name" value={search} aria-label="Search media"
          onChange={(event) => {
            setSearch(event.target.value)
            setPage(1)
          }}
        />
      </div>

      {!data ? (
        <Spinner />
      ) : data.items.length === 0 ? (
        <EmptyState title="No media yet">
          <p className="muted">Upload an image or a video to analyse it with your models.</p>
        </EmptyState>
      ) : (
        <div className="media-grid">
          {data.items.map((media) => (
            <article key={media.id} className="media-card">
              <div className="media-thumb">
                {media.has_thumbnail ? (
                  <img src={hubUrls.thumbnail(media.id)} alt="" loading="lazy" />
                ) : (
                  <span className="media-thumb-empty">{media.status === 'failed' ? 'unreadable' : 'preparing…'}</span>
                )}
                <span className={`kind-tag kind-${media.kind}`}>{media.kind}</span>
              </div>
              <div className="media-card-body">
                <strong className="media-name" title={media.filename}>{media.filename}</strong>
                <span className="muted small">{mediaMeta(media)}</span>
                {media.status !== 'ready' && <StatusPill status={media.status} />}
                {media.error_message && <span className="error-text small">{media.error_message}</span>}
              </div>
              <div className="media-card-actions">
                <Link
                  className={`btn btn-primary small ${media.status !== 'ready' ? 'disabled' : ''}`}
                  to={`/hub/new?media=${media.id}`} aria-disabled={media.status !== 'ready'}
                >
                  Analyse
                </Link>
                {media.latest_job_id && (
                  <Link className="btn btn-ghost small" to={`/hub/analyses/${media.latest_job_id}`}>
                    Latest result
                  </Link>
                )}
                <button type="button" className="btn btn-ghost small" onClick={() => void remove(media)}>
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {data && data.pages > 1 && (
        <div className="button-row pager">
          <button type="button" className="btn btn-ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="muted small">Page {data.page} of {data.pages}</span>
          <button
            type="button" className="btn btn-ghost small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}
