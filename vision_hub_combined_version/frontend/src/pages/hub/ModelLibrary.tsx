/**
 * Every model the analysis hub can run: your trained project models (one per
 * training version, newest first) and the built-in plugins.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState, ErrorBanner, Spinner, StatusPill } from '../../components/Common'
import type { VisionModel, VisionModelDetail } from '../../hub/types'
import { hubApi } from '../../services/hubApi'

export function speedText(model: VisionModel): string {
  const spf = model.seconds_per_frame
  const rate = spf > 0 ? 1 / spf : 0
  const text = rate >= 1 ? `~${rate.toFixed(rate >= 10 ? 0 : 1)} frames/s` : `~${spf.toFixed(1)} s/frame`
  return model.seconds_per_frame_measured ? `${text} measured here` : `${text} estimated`
}

const TASK_LABEL: Record<string, string> = {
  detect: 'Object detection', segment: 'Instance segmentation', classify: 'Image classification',
}

function ModelDetails({ modelId }: { modelId: string }) {
  const [detail, setDetail] = useState<VisionModelDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    hubApi.getModel(modelId).then(setDetail).catch((cause: Error) => setError(cause.message))
  }, [modelId])
  if (error) return <ErrorBanner error={error} />
  if (!detail) return <Spinner />
  return (
    <div className="model-details">
      <p>{detail.description}</p>
      <dl className="detail-list">
        <dt>Method</dt><dd>{detail.method || '—'}</dd>
        <dt>Works on</dt><dd>{detail.input_types.join(' and ')}</dd>
        <dt>Produces</dt>
        <dd>
          <ul className="plain-list">
            {Object.entries(detail.output_descriptions).map(([key, text]) => <li key={key}>{text}</li>)}
          </ul>
        </dd>
        {detail.requires.length > 0 && (
          <>
            <dt>Needs</dt>
            <dd>{detail.requires.join(', ')} (added automatically when you select this model)</dd>
          </>
        )}
        {detail.labels.length > 0 && (
          <>
            <dt>Classes</dt><dd>{detail.labels.join(', ')}</dd>
          </>
        )}
        <dt>Speed</dt><dd>{speedText(detail)}{detail.cost_hint ? ` · ${detail.cost_hint}` : ''}</dd>
        <dt>Version</dt><dd><code>{detail.version}</code></dd>
        <dt>License</dt><dd>{detail.license}</dd>
        {detail.weights.length > 0 && (
          <>
            <dt>Weights</dt>
            <dd>
              <ul className="plain-list">
                {detail.weights.map((w) => (
                  <li key={w.name}>
                    <code>{w.name}</code> {w.size_mb ? `(~${w.size_mb} MB)` : ''} —{' '}
                    {w.present ? <span className="small">installed{w.sha256 ? `, sha256 ${w.sha256.slice(0, 12)}…` : ''}</span> : 'not installed'}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      {detail.limitations.length > 0 && (
        <>
          <h4>Known limitations</h4>
          <ul>{detail.limitations.map((text) => <li key={text}>{text}</li>)}</ul>
        </>
      )}
    </div>
  )
}

function ModelCard({ model, open, onToggle }: { model: VisionModel; open: boolean; onToggle: () => void }) {
  const usable = model.status === 'available' || model.status === 'not_downloaded'
  return (
    <article className={`model-card ${open ? 'model-card-open' : ''}`}>
      <div className="model-card-head">
        <div className="grow">
          <strong>{model.name}</strong>
          <div className="muted small">
            {model.source === 'trained' ? TASK_LABEL[model.task ?? ''] ?? model.category : model.category}
            {' · '}{model.input_types.join(' + ')}{' · '}{speedText(model)}
          </div>
          {model.source === 'trained' && model.labels.length > 0 && (
            <div className="small">Classes: {model.labels.slice(0, 8).join(', ')}{model.labels.length > 8 ? '…' : ''}</div>
          )}
          {model.status !== 'available' && (
            <div className="small"><StatusPill status={model.status} /> {model.status_detail}</div>
          )}
        </div>
        <div className="button-row">
          <button type="button" className="btn btn-ghost small" aria-expanded={open} onClick={onToggle}>
            {open ? 'Hide details' : 'Details'}
          </button>
          {usable && (
            <Link className="btn btn-secondary small" to={`/hub/new?model=${encodeURIComponent(model.model_id)}`}>
              Analyse with it
            </Link>
          )}
        </div>
      </div>
      {open && <ModelDetails modelId={model.model_id} />}
    </article>
  )
}

export function ModelLibraryPage() {
  const [models, setModels] = useState<VisionModel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    hubApi.listModels().then(setModels).catch((cause: Error) => setError(cause.message))
  }, [])

  const groups = useMemo(() => {
    const trained = new Map<string, VisionModel[]>()
    for (const model of models ?? []) {
      if (model.source !== 'trained') continue
      const project = model.name.split(' · ')[0]
      trained.set(project, [...(trained.get(project) ?? []), model])
    }
    return { trained, builtIn: (models ?? []).filter((m) => m.source === 'built-in') }
  }, [models])

  if (error) return <div className="page"><ErrorBanner error={error} /></div>
  if (!models) return <div className="page"><Spinner /></div>

  const toggle = (id: string) => setOpen(open === id ? null : id)
  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Models</h1>
          <p className="muted">
            Each training version of each project appears here automatically when it finishes. Built-in models add
            person detection, pose, tracking and activity recognition.
          </p>
        </div>
      </header>

      <section className="card">
        <h3>Your trained models</h3>
        {groups.trained.size === 0 ? (
          <EmptyState title="No trained models yet">
            <p className="muted">
              Open a project, annotate some images and train it. Every finished version shows up here.
            </p>
            <Link className="btn btn-secondary" to="/">Go to projects</Link>
          </EmptyState>
        ) : (
          [...groups.trained.entries()].map(([project, list]) => (
            <div key={project} className="model-group">
              <h4>
                {project}
                {list[0].project_id !== null && (
                  <Link className="small model-group-link" to={`/projects/${list[0].project_id}/train`}>
                    Training page
                  </Link>
                )}
              </h4>
              {list.map((model) => (
                <ModelCard key={model.model_id} model={model} open={open === model.model_id} onToggle={() => toggle(model.model_id)} />
              ))}
            </div>
          ))
        )}
      </section>

      <section className="card">
        <h3>Built-in models</h3>
        {groups.builtIn.map((model) => (
          <ModelCard key={model.model_id} model={model} open={open === model.model_id} onToggle={() => toggle(model.model_id)} />
        ))}
      </section>
    </div>
  )
}
