/**
 * One analysis: live progress while it runs, then the media with an
 * interactive overlay, per-model results, people, tracks and downloads.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ErrorBanner, ProgressBar, Spinner, StatCard, StatusPill } from '../../components/Common'
import { OverlayViewer, type OverlayViewerHandle } from '../../components/hub/OverlayViewer'
import {
  ObjectModelCard,
  PeopleSection,
  Reproducibility,
  TrackedObjectsTable,
} from '../../components/hub/ResultsPanels'
import { ALL_TOGGLES_ON, formatSeconds, type OverlayToggles } from '../../hub/overlay'
import type { ActivitySegment, Job, Person, Progress, Results, TrackedObject } from '../../hub/types'
import { hubApi, hubUrls } from '../../services/hubApi'
import { WorkerBanner } from './HubOverview'

const TOGGLE_LABELS: [keyof OverlayToggles, string, string][] = [
  ['objects', 'Objects', 'objects'],
  ['outlines', 'Outlines', 'outlines'],
  ['boxes', 'Boxes', 'boxes'],
  ['ids', 'IDs', 'ids'],
  ['skeleton', 'Skeleton', 'skeleton'],
  ['posture', 'Posture', 'posture'],
  ['activity', 'Activity', 'activity'],
  ['confidence', 'Confidence', 'confidence'],
]

function ProgressCard({ job, progress, onCancel }: { job: Job; progress: Progress | null; onCancel: () => void }) {
  const detail = progress?.detail ?? job.progress_detail
  const status = progress?.status ?? job.status
  const queued = status === 'queued'
  return (
    <section className="card">
      <div className="card-title-row">
        <h3>{queued ? 'Waiting in the queue' : 'Analysing…'}</h3>
        <button type="button" className="btn btn-ghost small" onClick={onCancel}>Cancel</button>
      </div>
      <ProgressBar
        percent={progress?.progress ?? job.progress}
        label={queued ? `Position ${progress?.queue_position ?? job.queue_position ?? '?'} in the queue` : progress?.current_stage ?? job.current_stage ?? ''}
      />
      <div className="stat-row">
        {detail.processing_fps != null && <StatCard label="Frames per second" value={detail.processing_fps} />}
        {detail.eta_seconds != null && <StatCard label="Time left" value={formatSeconds(Number(detail.eta_seconds))} />}
        {detail.elapsed_seconds != null && <StatCard label="Elapsed" value={formatSeconds(Number(detail.elapsed_seconds))} />}
        {detail.objects_in_frame != null && <StatCard label="Objects in frame" value={detail.objects_in_frame} />}
        {detail.people_in_frame != null && <StatCard label="People in frame" value={detail.people_in_frame} />}
      </div>
      <ul className="model-status-list">
        {(progress?.models ?? job.models).map((model) => (
          <li key={model.model_id}>
            <span>{job.models.find((m) => m.model_id === model.model_id)?.name ?? model.model_id}</span>
            <StatusPill status={model.execution_status} />
          </li>
        ))}
      </ul>
    </section>
  )
}

export function AnalysisViewPage() {
  const jobId = Number(useParams().jobId)
  const [job, setJob] = useState<Job | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [results, setResults] = useState<Results | null>(null)
  const [persons, setPersons] = useState<Person[]>([])
  const [segments, setSegments] = useState<ActivitySegment[]>([])
  const [objects, setObjects] = useState<TrackedObject[]>([])
  const [workerAlive, setWorkerAlive] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toggles, setToggles] = useState<OverlayToggles>(ALL_TOGGLES_ON)
  const viewer = useRef<OverlayViewerHandle>(null)

  const loadResults = useCallback(async () => {
    const [loaded, people, activities, tracked] = await Promise.all([
      hubApi.results(jobId), hubApi.persons(jobId), hubApi.activities(jobId), hubApi.objects(jobId),
    ])
    setResults(loaded)
    setPersons(people)
    setSegments(activities.segments)
    setObjects(tracked)
  }, [jobId])

  useEffect(() => {
    let cancelled = false
    let timer = 0
    const poll = async () => {
      try {
        const current = await hubApi.getJob(jobId)
        if (cancelled) return
        setJob(current)
        if (current.status === 'completed') {
          await loadResults()
          return
        }
        if (current.status === 'queued' || current.status === 'processing') {
          setProgress(await hubApi.progress(jobId))
          if (current.status === 'queued') {
            hubApi.system().then((info) => !cancelled && setWorkerAlive(info.worker.alive)).catch(() => undefined)
          }
          timer = window.setTimeout(() => void poll(), 1000)
        }
      } catch (cause) {
        if (!cancelled) setError((cause as Error).message)
      }
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [jobId, loadResults])

  const modelNames = useMemo(
    () => Object.fromEntries((job?.models ?? []).map((m) => [m.model_id, m.name ?? m.model_id])),
    [job],
  )
  const seek = useCallback((seconds: number) => viewer.current?.seek(seconds), [])

  if (error && !job) return <div className="page"><ErrorBanner error={error} /></div>
  if (!job) return <div className="page"><Spinner /></div>

  const running = job.status === 'queued' || job.status === 'processing'
  const isImage = results?.media_kind === 'image'
  const available = new Set(results?.available_overlays ?? [])

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="muted small"><Link to="/hub/analyses">Analyses</Link> / #{job.id}</p>
          <h1>{job.video_filename ?? `Media #${job.video_id}`}</h1>
          <p className="muted">
            {job.models.filter((m) => !m.auto_added).map((m) => m.name ?? m.model_id).join(' · ')}
            {' '}<StatusPill status={job.status} />
          </p>
        </div>
        <div className="button-row">
          {job.has_annotated_video && (
            <a className="btn btn-secondary" href={hubUrls.annotated(job.id, true)}>
              Download annotated {isImage ? 'image' : 'video'}
            </a>
          )}
          {results && <a className="btn btn-ghost" href={hubUrls.resultsJson(job.id)} download={`analysis_${job.id}.json`} target="_blank" rel="noreferrer">Export JSON</a>}
          <Link className="btn btn-primary" to={`/hub/new?media=${job.video_id}`}>Analyse again</Link>
        </div>
      </header>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {job.status === 'queued' && <WorkerBanner alive={workerAlive} />}
      {running && (
        <ProgressCard
          job={job} progress={progress}
          onCancel={() => void hubApi.cancel(job.id).catch((cause: Error) => setError(cause.message))}
        />
      )}
      {(job.status === 'failed' || job.status === 'cancelled') && (
        <div className={`banner ${job.status === 'failed' ? 'banner-error' : 'banner-info'}`} role="alert">
          <span>{job.error_message ?? `This analysis was ${job.status}.`}</span>
        </div>
      )}

      {job.status === 'completed' && !results && <Spinner label="Loading results…" />}
      {results && (
        <>
          {Array.isArray(job.summary.failed_models) && (job.summary.failed_models as string[]).length > 0 && (
            <div className="banner banner-warning">
              <span>Some models did not finish: {(job.summary.failed_models as string[]).map((m) => modelNames[m] ?? m).join(', ')}. See Reproducibility below.</span>
            </div>
          )}
          <section className="card viewer-card">
            <OverlayViewer
              ref={viewer} jobId={job.id} media={results.video}
              coordWidth={results.coord_width} coordHeight={results.coord_height}
              fps={(job.summary.fps as number | undefined) ?? results.video.fps}
              frameInterval={Number(job.options.frame_interval ?? 1)}
              segments={segments} modelNames={modelNames} toggles={toggles}
            />
            <div className="chip-row" role="group" aria-label="Show on the media">
              {TOGGLE_LABELS.filter(([, , needs]) => available.has(needs)).map(([key, label]) => (
                <label key={key} className={`chip ${toggles[key] ? 'chip-on' : ''}`}>
                  <input type="checkbox" checked={toggles[key]} onChange={(e) => setToggles({ ...toggles, [key]: e.target.checked })} />
                  {label}
                </label>
              ))}
            </div>
            <p className="muted small">
              {isImage ? 'Image' : `${results.frames_processed.toLocaleString()} frames analysed`}
              {results.processing_seconds !== null && ` in ${formatSeconds(results.processing_seconds)}`}
              {job.device && ` on ${job.device}`}
            </p>
          </section>

          {results.object_models.map((summary) => (
            <ObjectModelCard
              key={summary.model_id} summary={summary} isImage={isImage} onSeek={seek}
              objectsOverTime={results.object_models.length === 1 ? results.objects_over_time : []}
            />
          ))}
          <TrackedObjectsTable objects={objects} modelNames={modelNames} onSeek={seek} />
          <PeopleSection results={results} persons={persons} onSeek={seek} />
          <Reproducibility job={job} />
        </>
      )}
    </div>
  )
}
