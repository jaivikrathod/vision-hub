/**
 * Drawing analysis results over a video or image.
 *
 * Result coordinates are pixels of the processing frame (`coord_width` x
 * `coord_height`, the media after any downscaling). The media element is shown
 * "contained" in its box, so the same fit transform the annotation canvas uses
 * (`fitToViewport`, padding 0) maps result pixels onto the screen. Screen maths
 * stays in `utils/geometry.ts`.
 */

import { fitToViewport, imageToScreen, type ViewTransform } from '../utils/geometry'
import type { ActivitySegment, Frame, FrameLabel, FrameObject, FramePerson } from './types'

export const KEYPOINT_THRESHOLD = 0.35
export const SKELETON: [number, number][] = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16], [0, 1], [0, 2], [1, 3], [2, 4],
]

export interface OverlayToggles {
  boxes: boolean
  ids: boolean
  skeleton: boolean
  posture: boolean
  activity: boolean
  confidence: boolean
  objects: boolean
  outlines: boolean
}

export const ALL_TOGGLES_ON: OverlayToggles = {
  boxes: true, ids: true, skeleton: true, posture: true, activity: true,
  confidence: false, objects: true, outlines: true,
}

/** Transform from result pixels to the element's CSS pixels (letterboxed). */
export function resultTransform(
  coordWidth: number, coordHeight: number, viewWidth: number, viewHeight: number,
): ViewTransform {
  return fitToViewport(coordWidth, coordHeight, viewWidth, viewHeight, 0)
}

/** Index of the last frame with `f <= frameIndex` in a sorted list, or -1. */
export function lastAtOrBefore(frames: Frame[], frameIndex: number): number {
  let lo = 0
  let hi = frames.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid].f <= frameIndex) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/** Stable, distinct colour per track id (golden-ratio hue spacing). */
export function trackColor(trackId: number | null | undefined): string {
  if (trackId === null || trackId === undefined) return '#22c55e'
  const hue = ((trackId * 0.618033988749895) % 1) * 360
  return `hsl(${hue.toFixed(0)} 75% 55%)`
}

export function activitiesByTrack(segments: ActivitySegment[]): Map<number, ActivitySegment[]> {
  const byTrack = new Map<number, ActivitySegment[]>()
  for (const segment of segments) {
    const list = byTrack.get(segment.track_id) ?? []
    list.push(segment)
    byTrack.set(segment.track_id, list)
  }
  for (const list of byTrack.values()) list.sort((a, b) => a.start_time - b.start_time)
  return byTrack
}

interface DrawContext {
  ctx: CanvasRenderingContext2D
  view: ViewTransform
  width: number
  fontPx: number
  toggles: OverlayToggles
}

function labelBlock(d: DrawContext, lines: string[], x: number, y: number, fill: string, text = '#0b0b0b') {
  if (!lines.length) return
  const { ctx, fontPx, width } = d
  const pad = 4
  const lineHeight = fontPx + 4
  const blockWidth = Math.max(...lines.map((line) => ctx.measureText(line).width)) + pad * 2
  const blockHeight = lines.length * lineHeight + pad
  let top = y - blockHeight
  if (top < 0) top = y
  const left = Math.min(Math.max(0, x), Math.max(0, width - blockWidth))
  ctx.fillStyle = fill
  ctx.fillRect(left, top, blockWidth, blockHeight)
  ctx.fillStyle = text
  lines.forEach((line, i) => ctx.fillText(line, left + pad, top + pad + (i + 1) * lineHeight - 5))
}

function drawObject(d: DrawContext, object: FrameObject) {
  const { ctx, view, toggles } = d
  const color = object.color || '#f59e0b'
  const [x1, y1, x2, y2] = object.box
  const a = imageToScreen({ x: x1, y: y1 }, view)
  const b = imageToScreen({ x: x2, y: y2 }, view)
  if (toggles.outlines && object.polygon && object.polygon.length > 2) {
    ctx.beginPath()
    object.polygon.forEach(([px, py], i) => {
      const p = imageToScreen({ x: px, y: py }, view)
      if (i === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.closePath()
    ctx.globalAlpha = 0.25
    ctx.fillStyle = color
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.stroke()
  } else if (toggles.boxes) {
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
  }
  const head = [
    toggles.ids && object.track !== undefined ? `#${object.track}` : '',
    object.label,
    toggles.confidence ? object.conf.toFixed(2) : '',
  ].filter(Boolean)
  labelBlock(d, [head.join(' ')], a.x, a.y, color)
}

function drawPerson(
  d: DrawContext, person: FramePerson, time: number,
  segments: Map<number, ActivitySegment[]>, modelNames: Record<string, string>,
) {
  const { ctx, view, toggles } = d
  const color = trackColor(person.track_id)
  const [x1, y1, x2, y2] = person.box
  const a = imageToScreen({ x: x1, y: y1 }, view)
  const b = imageToScreen({ x: x2, y: y2 }, view)
  if (toggles.boxes) {
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
  }
  if (toggles.skeleton && person.keypoints) {
    const kps = person.keypoints
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    for (const [i, j] of SKELETON) {
      if (kps[i][2] >= KEYPOINT_THRESHOLD && kps[j][2] >= KEYPOINT_THRESHOLD) {
        const p = imageToScreen({ x: kps[i][0], y: kps[i][1] }, view)
        const q = imageToScreen({ x: kps[j][0], y: kps[j][1] }, view)
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(q.x, q.y)
        ctx.stroke()
      }
    }
    ctx.fillStyle = '#ffffff'
    for (const [x, y, c] of kps) {
      if (c < KEYPOINT_THRESHOLD) continue
      const p = imageToScreen({ x, y }, view)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  const lines: string[] = []
  const head = [
    toggles.ids && person.track_id !== null ? `#${person.track_id}` : '',
    toggles.confidence ? person.conf.toFixed(2) : '',
  ].filter(Boolean)
  if (head.length) lines.push(head.join('  '))
  if (toggles.posture && person.posture && person.posture.label !== 'unknown') {
    lines.push(`Posture: ${person.posture.label}`)
  }
  if (toggles.activity && person.track_id !== null) {
    const mine = segments.get(person.track_id) ?? []
    const models = [...new Set(mine.map((s) => s.model_id))].sort()
    for (const model of models) {
      const current = mine.find((s) => s.model_id === model && s.start_time <= time && time <= s.end_time)
      if (current) {
        const tag = models.length > 1 ? modelNames[model] ?? model : 'Activity'
        lines.push(`${tag}: ${current.label}`)
      }
    }
  }
  labelBlock(d, lines, a.x, a.y, color)
}

function drawFrameLabels(d: DrawContext, labels: FrameLabel[]) {
  const lines = labels.map((item) => `${item.label}${d.toggles.confidence ? ` ${item.conf.toFixed(2)}` : ''}`)
  labelBlock(d, lines, 8, 8 + (d.fontPx + 8) * lines.length, 'rgba(20, 24, 31, 0.82)', '#ffffff')
}

/** Draw one frame's results. The canvas must already be sized to the element. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  frame: Frame | null,
  options: {
    view: ViewTransform
    width: number
    time: number
    toggles: OverlayToggles
    segments: Map<number, ActivitySegment[]>
    modelNames: Record<string, string>
  },
): void {
  if (!frame) return
  const fontPx = Math.max(11, Math.min(14, options.width / 70))
  ctx.font = `600 ${fontPx}px "IBM Plex Sans", system-ui, sans-serif`
  ctx.lineJoin = 'round'
  const d: DrawContext = { ctx, view: options.view, width: options.width, fontPx, toggles: options.toggles }
  if (options.toggles.objects) {
    for (const object of frame.objects) drawObject(d, object)
  }
  for (const person of frame.persons) drawPerson(d, person, options.time, options.segments, options.modelNames)
  if (options.toggles.objects && frame.labels.length) drawFrameLabels(d, frame.labels)
}

// --- Formatting ------------------------------------------------------------
export function formatSeconds(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value < 60) return `${value.toFixed(value < 10 ? 1 : 0)} s`
  const minutes = Math.floor(value / 60)
  const seconds = Math.round(value % 60)
  if (minutes < 60) return `${minutes} min ${seconds.toString().padStart(2, '0')} s`
  return `${Math.floor(minutes / 60)} h ${(minutes % 60).toString().padStart(2, '0')} min`
}

export function formatClock(value: number): string {
  const minutes = Math.floor(value / 60)
  const seconds = value - minutes * 60
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(0)} KB`
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`
  return `${(value / 1024 ** 3).toFixed(2)} GB`
}
