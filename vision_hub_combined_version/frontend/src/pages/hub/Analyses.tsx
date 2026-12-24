/** Every analysis, newest first; refreshes itself while any is queued or running. */

import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState, ErrorBanner, ProgressBar, Spinner, StatusPill } from '../../components/Common'
import { formatSeconds } from '../../hub/overlay'
import type { JobPage, JobStatus } from '../../hub/types'
import { hubApi } from '../../services/hubApi'

const FILTERS: [JobStatus | null, string][] = [
  [null, 'All'], ['processing', 'Running'], ['queued', 'Queued'], ['completed', 'Completed'], ['failed', 'Failed'],
]

export function AnalysesPage() {
  const [status, setStatus] = useState<JobStatus | null>(null)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<JobPage | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    hubApi
      .listJobs({ page, status })
      .then((loaded) => {
        setData(loaded)
        setError(null)
      })
      .catch((cause: Error) => setError(cause.message))
  }, [page, status])

  useEffect(load, [load])

  const active = data?.items.some((job) => job.status === 'queued' || job.status === 'processing') ?? false
  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(load, 1500)
    return () => window.clearInterval(timer)
  }, [active, load])

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action()
      load()
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Analyses</h1>
          <p className="muted">Queued analyses run one at a time in the background worker.</p>
        </div>
        <Link className="btn btn-primary" to="/hub/new">New analysis</Link>
      </header>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      <div className="segmented" role="group" aria-label="Filter by status">
        {FILTERS.map(([value, label]) => (
          <button
            key={label} type="button" className={status === value ? 'active' : ''}
            onClick={() => {
              setStatus(value)
              setPage(1)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        <Spinner />
      ) : data.items.length === 0 ? (
        <EmptyState title="No analyses here">
          <Link className="btn btn-secondary" to="/hub/new">Start one</Link>
        </EmptyState>
      ) : (
        <section className="card">
          <table className="table">
            <thead>
              <tr>
                <th>#</th><th>Media</th><th>Models</th><th>Status</th><th>Progress</th>
                <th className="num">Time</th><th>Queued</th><th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((job) => {
                const running = job.status === 'queued' || job.status === 'processing'
                return (
                  <tr key={job.id}>
                    <td><Link to={`/hub/analyses/${job.id}`}>#{job.id}</Link></td>
                    <td>{job.video_filename ?? `media #${job.video_id}`}</td>
                    <td className="small">
                      {job.models.filter((m) => !m.auto_added).map((m) => m.name ?? m.model_id).join(', ')}
                    </td>
                    <td><StatusPill status={job.status} /></td>
                    <td className="progress-cell">
                      {running ? (
                        <ProgressBar
                          percent={job.progress}
                          label={job.status === 'queued' ? `queued${job.queue_position ? ` (#${job.queue_position})` : ''}` : job.current_stage ?? ''}
                        />
                      ) : (
                        <span className="small muted">{job.error_message ?? job.current_stage ?? ''}</span>
                      )}
                    </td>
                    <td className="num">{formatSeconds((job.summary.processing_seconds as number | undefined) ?? null)}</td>
                    <td className="small">{new Date(`${job.queued_at}Z`).toLocaleString()}</td>
                    <td className="row-actions">
                      <Link className="btn btn-ghost small" to={`/hub/analyses/${job.id}`}>Open</Link>
                      {running ? (
                        <button type="button" className="btn btn-ghost small" onClick={() => void act(() => hubApi.cancel(job.id))}>
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button" className="btn btn-ghost small"
                          onClick={() => {
                            if (window.confirm(`Delete analysis #${job.id} and its results?`)) void act(() => hubApi.deleteJob(job.id))
                          }}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
      {data && data.pages > 1 && (
        <div className="button-row pager">
          <button type="button" className="btn btn-ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="muted small">Page {data.page} of {data.pages}</span>
          <button type="button" className="btn btn-ghost small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  )
}
