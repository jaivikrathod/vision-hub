/** Result sections of one analysis: objects, people, tracks and reproducibility. */

import { formatClock, formatSeconds } from '../../hub/overlay'
import type { Job, ObjectModelSummary, Person, Results, TrackedObject } from '../../hub/types'
import { StatCard } from '../Common'
import { activityColor, ActivityTimeline, BarList, TimeSeries } from './Charts'

const TASK_NOUN: Record<string, string> = { detect: 'objects', segment: 'objects', classify: 'frames' }

export function ObjectModelCard({
  summary, isImage, onSeek, objectsOverTime,
}: {
  summary: ObjectModelSummary
  isImage: boolean
  onSeek: (seconds: number) => void
  objectsOverTime: [number, number][]
}) {
  const classify = summary.task === 'classify'
  const total = Object.values(summary.counts).reduce((sum, n) => sum + n, 0)
  return (
    <section className="card">
      <h3>{summary.name}</h3>
      {classify ? (
        isImage ? (
          <p>Predicted class: <strong>{Object.keys(summary.counts)[0] ?? '—'}</strong></p>
        ) : (
          <>
            <p className="muted small">Time each class was the top prediction.</p>
            <BarList values={summary.label_seconds ?? {}} format={formatSeconds} />
          </>
        )
      ) : (
        <>
          <div className="stat-row">
            <StatCard label={isImage ? 'Objects found' : 'Detections (all frames)'} value={total.toLocaleString()} />
            {summary.unique_counts && (
              <StatCard
                label="Unique objects (tracked)"
                value={Object.values(summary.unique_counts).reduce((sum, n) => sum + n, 0)}
              />
            )}
          </div>
          {summary.unique_counts ? (
            <>
              <h4>Unique objects per class</h4>
              <BarList values={summary.unique_counts} />
            </>
          ) : (
            <>
              <h4>{isImage ? 'Objects per class' : `${TASK_NOUN[summary.task ?? 'detect']} per class`}</h4>
              <BarList values={summary.counts} />
            </>
          )}
          {!isImage && objectsOverTime.length > 1 && (
            <>
              <h4>Objects in view over time</h4>
              <TimeSeries points={objectsOverTime} label="Objects in view over time" onSeek={onSeek} />
            </>
          )}
        </>
      )}
    </section>
  )
}

export function PeopleSection({
  results, persons, onSeek,
}: {
  results: Results
  persons: Person[]
  onSeek: (seconds: number) => void
}) {
  if (results.unique_people === null && results.average_people_per_frame === null && !results.total_detections) {
    return null
  }
  const isImage = results.media_kind === 'image'
  return (
    <section className="card">
      <h3>People</h3>
      <div className="stat-row">
        {results.unique_people !== null && <StatCard label="Unique people" value={results.unique_people} />}
        <StatCard label={isImage ? 'People found' : 'Max in one frame'} value={results.max_people_in_frame ?? results.total_detections} />
        {!isImage && results.average_people_per_frame !== null && (
          <StatCard label="Average per frame" value={results.average_people_per_frame.toFixed(2)} />
        )}
      </div>
      {Object.keys(results.posture_distribution).length > 0 && (
        <>
          <h4>Posture (person-frames)</h4>
          <BarList values={results.posture_distribution} />
        </>
      )}
      {!isImage && results.people_over_time.length > 1 && (
        <>
          <h4>People in view over time</h4>
          <TimeSeries points={results.people_over_time} label="People in view over time" onSeek={onSeek} />
        </>
      )}
      {results.activity_models.map((model) => (
        <div key={model.model_id}>
          <h4>{model.name}</h4>
          <BarList
            values={model.distribution_seconds}
            format={formatSeconds}
            colors={Object.fromEntries(Object.keys(model.distribution_seconds).map((k) => [k, activityColor(k)]))}
          />
          <ActivityTimeline
            persons={persons} modelId={model.model_id}
            duration={(results.job.summary.duration as number | undefined) ?? 0} onSeek={onSeek}
          />
        </div>
      ))}
      {persons.length > 0 && (
        <table className="table">
          <thead>
            <tr><th>Person</th><th>First seen</th><th>Last seen</th><th className="num">Visible</th><th className="num">Confidence</th><th>Main activity</th></tr>
          </thead>
          <tbody>
            {persons.map((person) => (
              <tr key={person.track_id}>
                <td>
                  <button type="button" className="link-button" onClick={() => onSeek(person.first_seen)}>
                    #{person.track_id}
                  </button>
                </td>
                <td>{formatClock(person.first_seen)}</td>
                <td>{formatClock(person.last_seen)}</td>
                <td className="num">{formatSeconds(person.duration)}</td>
                <td className="num">{person.avg_confidence.toFixed(2)}</td>
                <td className="small">{Object.values(person.dominant_activity).filter(Boolean).join(' / ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function TrackedObjectsTable({
  objects, modelNames, onSeek,
}: {
  objects: TrackedObject[]
  modelNames: Record<string, string>
  onSeek: (seconds: number) => void
}) {
  if (!objects.length) return null
  return (
    <section className="card">
      <h3>Tracked objects</h3>
      <table className="table">
        <thead>
          <tr><th>Track</th><th>Class</th><th>Model</th><th>First seen</th><th>Last seen</th><th className="num">Frames</th><th className="num">Confidence</th></tr>
        </thead>
        <tbody>
          {objects.map((object) => (
            <tr key={`${object.model_id}-${object.track_id}`}>
              <td>
                <button type="button" className="link-button" onClick={() => onSeek(object.first_seen)}>
                  #{object.track_id}
                </button>
              </td>
              <td>{object.label}</td>
              <td className="small">{modelNames[object.model_id] ?? object.model_id}</td>
              <td>{formatClock(object.first_seen)}</td>
              <td>{formatClock(object.last_seen)}</td>
              <td className="num">{object.frame_count}</td>
              <td className="num">{object.avg_confidence.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export function Reproducibility({ job }: { job: Job }) {
  return (
    <details className="card reproducibility">
      <summary><strong>Reproducibility</strong> <span className="muted small">models, versions, weight hashes and exact settings</span></summary>
      <table className="table">
        <thead>
          <tr><th>Model</th><th>Version</th><th>Status</th><th className="num">Time</th><th>Weights</th></tr>
        </thead>
        <tbody>
          {job.models.map((model) => (
            <tr key={model.model_id}>
              <td>{model.name ?? model.model_id}{model.auto_added ? ' (auto)' : ''}</td>
              <td><code>{model.model_version}</code></td>
              <td>{model.execution_status}{model.error_message ? `: ${model.error_message}` : ''}</td>
              <td className="num">{formatSeconds(model.execution_time)}</td>
              <td className="small">
                {Object.entries(model.weights_sha256).map(([name, sha]) => (
                  <div key={name}><code>{name}</code> {sha.slice(0, 16)}…</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <pre className="config-dump">
        {JSON.stringify(
          {
            options: job.options,
            models: Object.fromEntries(job.models.map((m) => [m.model_id, m.configuration])),
          },
          null,
          2,
        )}
      </pre>
    </details>
  )
}
