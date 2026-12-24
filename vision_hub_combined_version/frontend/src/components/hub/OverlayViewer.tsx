/**
 * Shows the original media with the analysis drawn live on a canvas on top.
 *
 * Videos: overlay data is fetched in 10 s chunks around the playhead; between
 * processed frames (frame interval > 1) the last processed result is held.
 * Images: the single frame's results are fetched once.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'

import {
  activitiesByTrack,
  drawOverlay,
  lastAtOrBefore,
  resultTransform,
  type OverlayToggles,
} from '../../hub/overlay'
import type { ActivitySegment, Frame, Media } from '../../hub/types'
import { hubApi, hubUrls } from '../../services/hubApi'

const CHUNK_SECONDS = 10

export interface OverlayViewerHandle {
  seek: (seconds: number) => void
}

interface Props {
  jobId: number
  media: Media
  coordWidth: number | null
  coordHeight: number | null
  fps: number | null
  frameInterval: number
  segments: ActivitySegment[]
  modelNames: Record<string, string>
  toggles: OverlayToggles
  onTime?: (seconds: number) => void
}

export const OverlayViewer = forwardRef<OverlayViewerHandle, Props>(function OverlayViewer(
  { jobId, media, coordWidth, coordHeight, fps, frameInterval, segments, modelNames, toggles, onTime },
  ref,
) {
  const isImage = media.kind === 'image'
  const mediaRef = useRef<HTMLVideoElement & HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const chunks = useRef(new Map<number, Frame[] | 'loading'>())
  const segmentIndex = useRef(activitiesByTrack(segments))
  const togglesRef = useRef(toggles)
  const rafRef = useRef(0)
  const [failed, setFailed] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  togglesRef.current = toggles

  useEffect(() => {
    segmentIndex.current = activitiesByTrack(segments)
  }, [segments])

  useImperativeHandle(ref, () => ({
    seek: (seconds: number) => {
      const element = mediaRef.current
      if (element && !isImage) {
        element.currentTime = Math.max(0, seconds)
        element.focus()
      }
    },
  }), [isImage])

  const draw = useCallback(() => {
    const element = mediaRef.current
    const canvas = canvasRef.current
    if (!element || !canvas || !coordWidth || !coordHeight) return
    const width = element.clientWidth
    const height = element.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const time = isImage ? 0 : element.currentTime
    onTime?.(time)
    const frame = isImage ? frameAt(0) : frameAt(time)
    drawOverlay(ctx, frame, {
      view: resultTransform(coordWidth, coordHeight, width, height),
      width, time, toggles: togglesRef.current, segments: segmentIndex.current, modelNames,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordWidth, coordHeight, fps, frameInterval, isImage, modelNames, onTime])

  const ensureChunk = useCallback((n: number) => {
    if (n < 0 || chunks.current.has(n)) return
    chunks.current.set(n, 'loading')
    const start = isImage ? 0 : n * CHUNK_SECONDS
    const end = isImage ? 1 : (n + 1) * CHUNK_SECONDS - 0.0001
    hubApi
      .frames(jobId, start, end)
      .then((data) => {
        chunks.current.set(n, data.frames)
        draw()
      })
      .catch((cause: unknown) => {
        chunks.current.delete(n)
        setLoadError(cause instanceof Error ? cause.message : 'Could not load the overlay data.')
      })
  }, [jobId, isImage, draw])

  function frameAt(time: number): Frame | null {
    const n = Math.floor(time / CHUNK_SECONDS)
    ensureChunk(n)
    if (!isImage) ensureChunk(n + 1) // prefetch
    const frameIndex = Math.round(time * (fps || 25))
    for (const k of [n, n - 1]) {
      const frames = chunks.current.get(k)
      if (!Array.isArray(frames) || !frames.length) continue
      const i = lastAtOrBefore(frames, frameIndex)
      if (i >= 0) {
        const record = frames[i]
        // Hold a result only until the next processed frame would be due.
        return isImage || frameIndex - record.f <= Math.max(1, frameInterval) * 2 ? record : null
      }
    }
    return null
  }

  useEffect(() => {
    const element = mediaRef.current
    if (!element) return undefined
    const loop = () => {
      draw()
      rafRef.current = requestAnimationFrame(loop)
    }
    const play = () => {
      cancelAnimationFrame(rafRef.current)
      loop()
    }
    const pause = () => {
      cancelAnimationFrame(rafRef.current)
      draw()
    }
    element.addEventListener('play', play)
    element.addEventListener('pause', pause)
    element.addEventListener('seeked', draw)
    element.addEventListener('loadeddata', draw)
    element.addEventListener('load', draw)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw)
    observer?.observe(element)
    return () => {
      cancelAnimationFrame(rafRef.current)
      element.removeEventListener('play', play)
      element.removeEventListener('pause', pause)
      element.removeEventListener('seeked', draw)
      element.removeEventListener('loadeddata', draw)
      element.removeEventListener('load', draw)
      observer?.disconnect()
    }
  }, [draw])

  useEffect(() => {
    draw()
  }, [toggles, segments, draw])

  return (
    <div className="overlay-viewer">
      <div className="overlay-stage">
        {failed ? (
          <p className="overlay-failed">This file can’t be shown in the browser.</p>
        ) : (
          <>
            {isImage ? (
              <img ref={mediaRef} src={hubUrls.stream(media.id)} alt={media.filename} onError={() => setFailed(true)} />
            ) : (
              <video
                ref={mediaRef} src={hubUrls.stream(media.id)} controls preload="metadata" playsInline
                onError={() => setFailed(true)}
              />
            )}
            <canvas ref={canvasRef} className="overlay-canvas" aria-hidden="true" />
          </>
        )}
      </div>
      {loadError && <p className="error-text small">{loadError}</p>}
    </div>
  )
})
