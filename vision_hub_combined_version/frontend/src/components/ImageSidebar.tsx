/**
 * Left sidebar: thumbnails, filenames and annotation status, plus adding
 * images (upload or folder) and removing them (one, or several in select mode).
 *
 * Thumbnails are served lazily by the backend and the list is paginated, so a
 * large dataset never ships to the browser all at once.
 */

import { useEffect, useRef, useState } from 'react'

import type { ImageMeta, ImportResult } from '../types'
import { api } from '../services/api'
import { AddImagesMenu } from './AddImagesMenu'
import { Icon } from './Icon'

export interface ImageSidebarProps {
  images: ImageMeta[]
  total: number
  currentImageId: number | null
  filter: 'all' | 'annotated' | 'unannotated'
  search: string
  loading: boolean
  hasMore: boolean
  onSelect: (imageId: number) => void
  onFilterChange: (filter: 'all' | 'annotated' | 'unannotated') => void
  onSearchChange: (search: string) => void
  onLoadMore: () => void
  /** Shows the image's class instead of a box count (classification projects). */
  classify?: boolean
  /** Enables the add/remove controls. */
  projectId?: number
  onImagesAdded?: (result: ImportResult, message: string) => void
  /** Remove images; resolves true when they were removed. */
  onDeleteImages?: (imageIds: number[]) => Promise<boolean>
  onError?: (message: string) => void
}

export function ImageSidebar({
  images,
  total,
  currentImageId,
  filter,
  search,
  loading,
  hasMore,
  onSelect,
  onFilterChange,
  onSearchChange,
  onLoadMore,
  classify = false,
  projectId,
  onImagesAdded,
  onDeleteImages,
  onError,
}: ImageSidebarProps) {
  // Keep the open image visible in the list as N/P move through it.
  const activeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [currentImageId])

  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const canManage = projectId !== undefined && Boolean(onDeleteImages)

  const toggle = (imageId: number) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(imageId)) next.delete(imageId)
      else next.add(imageId)
      return next
    })

  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  const remove = async (imageIds: number[]) => {
    if (!onDeleteImages || !imageIds.length) return
    setDeleting(true)
    try {
      if (await onDeleteImages(imageIds)) stopSelecting()
    } finally {
      setDeleting(false)
    }
  }

  return (
    <aside className="sidebar sidebar-left">
      <div className="sidebar-header">
        <h3>Images</h3>
        <span className="badge">{total}</span>
      </div>

      {canManage && (
        <div className="sidebar-actions">
          {selecting ? (
            <>
              <button
                type="button" className="btn btn-danger small" disabled={!selected.size || deleting}
                onClick={() => void remove([...selected])}
              >
                <Icon name="trash" size={14} /> {deleting ? 'Removing…' : `Remove ${selected.size || ''}`.trim()}
              </button>
              <button
                type="button" className="btn btn-ghost small"
                onClick={() => setSelected(selected.size === images.length ? new Set() : new Set(images.map((i) => i.id)))}
              >
                {selected.size === images.length && images.length ? 'None' : 'All shown'}
              </button>
              <button type="button" className="btn btn-ghost small" onClick={stopSelecting}>Done</button>
            </>
          ) : (
            <>
              <AddImagesMenu
                projectId={projectId}
                onAdded={(result, message) => onImagesAdded?.(result, message)}
                onError={(message) => onError?.(message)}
              />
              <button
                type="button" className="btn btn-ghost small" disabled={!images.length}
                onClick={() => setSelecting(true)}
              >
                Select
              </button>
            </>
          )}
        </div>
      )}

      <input
        type="search"
        className="input"
        placeholder="Filter by filename…"
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
      />

      <div className="segmented">
        {(['all', 'unannotated', 'annotated'] as const).map((option) => (
          <button
            key={option}
            type="button"
            className={filter === option ? 'active' : ''}
            onClick={() => onFilterChange(option)}
          >
            {option === 'all' ? 'All' : option === 'annotated' ? 'Done' : 'To do'}
          </button>
        ))}
      </div>

      <div className="image-list">
        {images.length === 0 && !loading && (
          <p className="muted small">No images match this filter.</p>
        )}
        {images.map((image) =>
          selecting ? (
            <label key={image.id} className={`image-item ${selected.has(image.id) ? 'active' : ''}`}>
              <input
                type="checkbox" className="image-check" checked={selected.has(image.id)}
                onChange={() => toggle(image.id)} aria-label={`Select ${image.filename}`}
              />
              <img src={api.thumbnailUrl(image.id)} alt="" loading="lazy" width={48} height={48} />
              <span className="image-item-body">
                <span className="image-item-name" title={image.filename}>{image.filename}</span>
                <span className="muted small">{describeStatus(image, classify)}</span>
              </span>
            </label>
          ) : (
          <div key={image.id} className="image-row">
          <button
            type="button"
            className={`image-item ${image.id === currentImageId ? 'active' : ''}`}
            aria-current={image.id === currentImageId ? 'true' : undefined}
            ref={image.id === currentImageId ? activeRef : undefined}
            onClick={() => onSelect(image.id)}
          >
            <img
              src={api.thumbnailUrl(image.id)}
              alt=""
              loading="lazy"
              width={48}
              height={48}
            />
            <span className="image-item-body">
              <span className="image-item-name" title={image.filename}>
                {image.filename}
              </span>
              <span className="muted small">{describeStatus(image, classify)}</span>
            </span>
            <span
              className={`status-dot ${image.is_annotated ? 'done' : 'todo'}`}
              title={image.is_annotated ? 'Reviewed' : 'Not reviewed yet'}
            />
          </button>
          {canManage && (
            <button
              type="button" className="image-remove" title="Remove from project"
              aria-label={`Remove ${image.filename}`} disabled={deleting}
              onClick={() => void remove([image.id])}
            >
              <Icon name="trash" size={14} />
            </button>
          )}
          </div>
          ),
        )}
        {hasMore && (
          <button type="button" className="btn btn-ghost full" onClick={onLoadMore} disabled={loading}>
            {loading ? 'Loading…' : 'Load more'}
          </button>
        )}
      </div>
    </aside>
  )
}

/** One plain sentence about where an image stands. */
function describeStatus(image: ImageMeta, classify: boolean): string {
  if (!image.is_annotated) {
    return image.annotation_count > 0 ? 'Suggestions to confirm' : 'Not reviewed yet'
  }
  if (image.annotation_count === 0) return classify ? 'Reviewed, no class' : 'Nothing to label'
  if (classify) return 'Labelled'
  return `${image.annotation_count} box${image.annotation_count === 1 ? '' : 'es'}`
}
