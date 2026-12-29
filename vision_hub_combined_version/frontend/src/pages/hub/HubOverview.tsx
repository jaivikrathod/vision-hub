/**
 * Analysis hub home: what is in the library, which models can run, whether
 * the analysis worker is up, and the latest analyses.
 */

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState, ErrorBanner, Spinner, StatCard, StatusPill } from '../../components/Common'
import { formatSeconds } from '../../hub/overlay'
import type { HubDashboard } from '../../hub/types'
import { IS_REMOTE } from '../../services/config'
import { hubApi, hubUrls } from '../../services/hubApi'

export function WorkerBanner({ alive }: { alive: boolean }) {
  if (alive) return null
  return (
    <div className="banner banner-warning" role="status">
      <span>
        The analysis worker is not running, so new analyses will wait in the queue. <code>./start.sh</code> starts
        it with the app, or run <code>make worker</code> in another terminal.
      </span>
    </div>
  )
}

export function HubOverviewPage() {
  const [data, setData] = useState<HubDashboard | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      hubApi
        .dashboard()
        .then((loaded) => !cancelled && setData(loaded))
        .catch((cause: Error) => !cancelled && setError(cause.message))
    void load()
    const timer = window.setInterval(load, 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  if (error && !data) return <div className="page"><ErrorBanner error={error} /></div>
  if (!data) return <div className="page"><Spinner /></div>

  const images = data.media_by_kind.image ?? 0
  const videos = data.media_by_kind.video ?? 0
  const active = (data.jobs_by_status.queued ?? 0) + (data.jobs_by_status.processing ?? 0)

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Analyse</h1>
          <p className="muted">
            Run your trained models, and the built-in person, pose and activity models, on images and videos.
            {IS_REMOTE ? 'Everything is processed on the server.' : 'Everything is processed on this computer.'}
          </p>
        </div>
        <div className="button-row">
          <Link className="btn btn-secondary" to="/hub/media">Upload media</Link>
          <Link className="btn btn-primary" to="/hub/new">New analysis</Link>
        </div>
      </header>

      <WorkerBanner alive={data.worker.alive} />

      <div className="stat-row">
        <StatCard label="Images" value={images.toLocaleString()} />
        <StatCard label="Videos" value={videos.toLocaleString()} />
        <StatCard
          label="Trained models" value={data.trained_models}
          hint={data.trained_models ? undefined : 'Train one in a project'}
        />
        <StatCard label="Analyses" value={data.total_jobs} hint={active ? `${active} running or queued` : undefined} />
        <StatCard label="Objects tracked" value={data.objects_tracked.toLocaleString()} />
        <StatCard label="People tracked" value={data.people_tracked.toLocaleString()} />
      </div>

      <section className="card">
        <div className="card-title-row">
          <h3>Latest analyses</h3>
          <Link to="/hub/analyses" className="small">All analyses</Link>
        </div>
        {data.recent_jobs.length === 0 ? (
          <EmptyState title="No analyses yet">
            <p className="muted">Upload an image or video, then choose the models to run on it.</p>
          </EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr><th>#</th><th>Media</th><th>Models</th><th>Status</th><th className="num">Time</th></tr>
            </thead>
            <tbody>
              {data.recent_jobs.map((job) => (
                <tr key={job.id}>
                  <td><Link to={`/hub/analyses/${job.id}`}>#{job.id}</Link></td>
                  <td>{job.video_filename ?? `media #${job.video_id}`}</td>
                  <td className="small">{job.models.filter((m) => !m.auto_added).map((m) => m.name ?? m.model_id).join(', ')}</td>
                  <td><StatusPill status={job.status} /></td>
                  <td className="num">{formatSeconds((job.summary.processing_seconds as number | undefined) ?? null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {data.recent_videos.length > 0 && (
        <section className="card">
          <div className="card-title-row">
            <h3>Recently added</h3>
            <Link to="/hub/media" className="small">Media library</Link>
          </div>
          <div className="media-strip">
            {data.recent_videos.map((media) => (
              <Link key={media.id} to={`/hub/new?media=${media.id}`} className="media-strip-item" title="Analyse">
                {media.has_thumbnail ? (
                  <img src={hubUrls.thumbnail(media.id)} alt="" loading="lazy" />
                ) : (
                  <span className="media-thumb-empty">{media.kind}</span>
                )}
                <span className="small">{media.filename}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <p className="muted small">
        Worker: {data.worker.alive ? `running on ${data.worker.device ?? 'cpu'}` : 'not running'}
        {data.worker.loaded_models?.length ? ` · loaded: ${data.worker.loaded_models.join(', ')}` : ''}
        {' · '}total processing time {formatSeconds(data.total_processing_seconds)}
      </p>
    </div>
  )
}
