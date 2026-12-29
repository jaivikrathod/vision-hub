/**
 * Dependency-free charts for analysis results (SVG + CSS, no chart library),
 * in keeping with the training chart.
 */

import { formatClock } from '../../hub/overlay'
import type { ActivitySegment, Person } from '../../hub/types'

/** Count over time, e.g. people or objects per processed frame. */
export function TimeSeries({
  points,
  label,
  onSeek,
}: {
  points: [number, number][]
  label: string
  onSeek?: (seconds: number) => void
}) {
  if (points.length < 2) return <p className="muted small">Not enough frames to chart.</p>
  const width = 640
  const height = 150
  const pad = { left: 32, right: 10, top: 10, bottom: 22 }
  const maxT = points[points.length - 1][0] || 1
  const maxY = Math.max(1, ...points.map(([, y]) => y))
  const x = (t: number) => pad.left + (t / maxT) * (width - pad.left - pad.right)
  const y = (v: number) => height - pad.bottom - (v / maxY) * (height - pad.top - pad.bottom)
  // A step line: the count holds until the next processed frame.
  let path = `M${x(points[0][0])},${y(points[0][1])}`
  for (let i = 1; i < points.length; i += 1) {
    path += ` H${x(points[i][0])} V${y(points[i][1])}`
  }
  const area = `${path} V${y(0)} H${x(points[0][0])} Z`
  const ticks = [0, Math.round(maxY / 2), maxY].filter((v, i, all) => all.indexOf(v) === i)
  return (
    <svg
      className="time-series" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}
      onClick={(event) => {
        if (!onSeek) return
        const box = event.currentTarget.getBoundingClientRect()
        const fraction = ((event.clientX - box.left) / box.width * width - pad.left) / (width - pad.left - pad.right)
        onSeek(Math.max(0, Math.min(1, fraction)) * maxT)
      }}
    >
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} className="chart-grid" />
          <text x={pad.left - 6} y={y(v) + 4} textAnchor="end" className="chart-label">{v}</text>
        </g>
      ))}
      <path d={area} className="chart-area" />
      <path d={path} className="chart-line" />
      <text x={pad.left} y={height - 6} className="chart-label">0:00</text>
      <text x={width - pad.right} y={height - 6} textAnchor="end" className="chart-label">{formatClock(maxT)}</text>
    </svg>
  )
}

/** Horizontal bars for a label -> value map, largest first. */
export function BarList({
  values,
  format = (v: number) => v.toLocaleString(),
  colors = {},
}: {
  values: Record<string, number>
  format?: (value: number) => string
  colors?: Record<string, string>
}) {
  const entries = Object.entries(values).sort((a, b) => b[1] - a[1])
  if (!entries.length) return <p className="muted small">Nothing found.</p>
  const max = Math.max(...entries.map(([, v]) => v)) || 1
  return (
    <ul className="bar-list">
      {entries.map(([label, value]) => (
        <li key={label}>
          <span className="bar-label">{label}</span>
          <span className="bar-track">
            <span
              className="bar-fill"
              style={{ width: `${(value / max) * 100}%`, background: colors[label] ?? undefined }}
            />
          </span>
          <span className="bar-value num">{format(value)}</span>
        </li>
      ))}
    </ul>
  )
}

const ACTIVITY_COLORS: Record<string, string> = {
  walking: '#3b82f6', running: '#ef4444', jumping: '#a855f7', standing: '#10b981', sitting: '#f59e0b',
  'lying down': '#64748b', bending: '#ec4899', falling: '#b91c1c', uncertain: '#cbd5e1',
}

export const activityColor = (label: string) => ACTIVITY_COLORS[label] ?? '#94a3b8'

/** One row per tracked person, coloured by activity; click a segment to seek. */
export function ActivityTimeline({
  persons,
  modelId,
  duration,
  onSeek,
}: {
  persons: Person[]
  modelId: string
  duration: number
  onSeek: (seconds: number) => void
}) {
  const total = duration || Math.max(1, ...persons.map((p) => p.last_seen))
  const rows = persons.filter((p) => p.activities.some((s) => s.model_id === modelId))
  if (!rows.length) return <p className="muted small">No activity segments for this model.</p>
  return (
    <div className="activity-timeline">
      {rows.map((person) => (
        <div key={person.track_id} className="timeline-row">
          <span className="timeline-name">#{person.track_id}</span>
          <span className="timeline-track">
            {person.activities
              .filter((s) => s.model_id === modelId)
              .map((segment: ActivitySegment, index) => (
                <button
                  key={index}
                  type="button"
                  className="timeline-segment"
                  title={`${segment.label} ${formatClock(segment.start_time)}–${formatClock(segment.end_time)} (${segment.confidence.toFixed(2)})`}
                  style={{
                    left: `${(segment.start_time / total) * 100}%`,
                    width: `${Math.max(0.4, ((segment.end_time - segment.start_time) / total) * 100)}%`,
                    background: activityColor(segment.label),
                  }}
                  onClick={() => onSeek(segment.start_time)}
                >
                  <span className="sr-only">{segment.label}</span>
                </button>
              ))}
          </span>
        </div>
      ))}
    </div>
  )
}
