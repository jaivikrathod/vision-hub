/**
 * Configure and start analyses: pick media (one or many), pick models (your
 * trained versions first), adjust settings, review the live plan, start.
 *
 * One job is created per media item. The plan is validated against every
 * selected item, so a video-only model is caught before anything is queued.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { ErrorBanner, Spinner } from '../../components/Common'
import { SchemaForm } from '../../components/hub/SchemaForm'
import { formatSeconds } from '../../hub/overlay'
import {
  DEFAULT_OVERLAY,
  type AnalysisRequest,
  type ConfigValues,
  type Media,
  type OverlayOptions,
  type Plan,
  type VisionModel,
  type VisionModelDetail,
} from '../../hub/types'
import { hubApi, hubUrls } from '../../services/hubApi'
import { mediaMeta } from './MediaLibrary'
import { speedText } from './ModelLibrary'

const OVERLAY_FIELDS: [keyof OverlayOptions, string][] = [
  ['show_objects', 'Trained-model objects'],
  ['show_outlines', 'Segmentation outlines'],
  ['show_boxes', 'Boxes'],
  ['show_ids', 'Track IDs'],
  ['show_skeleton', 'Skeletons'],
  ['show_posture', 'Posture'],
  ['show_activity', 'Activity'],
  ['show_confidence', 'Confidence scores'],
]

interface PlanState {
  plans: Record<number, Plan>
  errors: Record<number, string>
}

export function NewAnalysisPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [media, setMedia] = useState<Media[] | null>(null)
  const [models, setModels] = useState<VisionModel[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedMedia, setSelectedMedia] = useState<number[]>(() =>
    (params.get('media') ?? '').split(',').map(Number).filter(Boolean))
  const [selectedModels, setSelectedModels] = useState<string[]>(() =>
    (params.get('model') ?? '').split(',').filter(Boolean))
  const [details, setDetails] = useState<Record<string, VisionModelDetail>>({})
  const [configs, setConfigs] = useState<Record<string, ConfigValues>>({})
  const [openSettings, setOpenSettings] = useState<string | null>(null)
  const [frameInterval, setFrameInterval] = useState(1)
  const [renderOutput, setRenderOutput] = useState(true)
  const [overlay, setOverlay] = useState<OverlayOptions>(DEFAULT_OVERLAY)
  const [planState, setPlanState] = useState<PlanState>({ plans: {}, errors: {} })
  const [planning, setPlanning] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([hubApi.listMedia({ pageSize: 100 }), hubApi.listModels()])
      .then(([page, list]) => {
        setMedia(page.items.filter((m) => m.status === 'ready'))
        setModels(list)
      })
      .catch((cause: Error) => setLoadError(cause.message))
  }, [])

  const modelById = useMemo(() => Object.fromEntries((models ?? []).map((m) => [m.model_id, m])), [models])
  const chosenMedia = useMemo(() => (media ?? []).filter((m) => selectedMedia.includes(m.id)), [media, selectedMedia])
  const kinds = useMemo(() => new Set(chosenMedia.map((m) => m.kind)), [chosenMedia])

  const request = (mediaId: number): AnalysisRequest => ({
    video_id: mediaId,
    models: selectedModels,
    configs,
    options: { frame_interval: frameInterval, render_video: renderOutput, overlay },
  })

  // Live plan for every selected item (debounced).
  const planKey = JSON.stringify([selectedMedia, selectedModels, configs, frameInterval, renderOutput])
  useEffect(() => {
    if (!selectedMedia.length || !selectedModels.length) {
      setPlanState({ plans: {}, errors: {} })
      return undefined
    }
    let current = true
    setPlanning(true)
    const timer = window.setTimeout(async () => {
      const next: PlanState = { plans: {}, errors: {} }
      await Promise.all(selectedMedia.slice(0, 50).map(async (id) => {
        try {
          next.plans[id] = await hubApi.plan(request(id))
        } catch (cause) {
          next.errors[id] = (cause as Error).message
        }
      }))
      if (current) {
        setPlanState(next)
        setPlanning(false)
      }
    }, 300)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey])

  const firstPlan = Object.values(planState.plans)[0]
  const planIds = firstPlan ? firstPlan.steps.map((s) => s.model_id) : selectedModels
  useEffect(() => {
    for (const id of planIds) {
      if (details[id]) continue
      hubApi.getModel(id).then((detail) => setDetails((all) => ({ ...all, [id]: detail }))).catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planIds.join(',')])

  const toggleMedia = (id: number) =>
    setSelectedMedia((list) => (list.includes(id) ? list.filter((m) => m !== id) : [...list, id]))
  const toggleModel = (id: string) =>
    setSelectedModels((list) => (list.includes(id) ? list.filter((m) => m !== id) : [...list, id]))

  const errorCount = Object.keys(planState.errors).length
  const totalEstimate = Object.values(planState.plans).reduce((sum, plan) => sum + plan.estimated_seconds, 0)
  const warnings = [...new Set(Object.values(planState.plans).flatMap((plan) => plan.warnings))]
  const canStart = selectedMedia.length > 0 && selectedModels.length > 0 && !planning && errorCount === 0 && !starting

  const start = async () => {
    setStarting(true)
    setStartError(null)
    try {
      const jobs = []
      for (const id of selectedMedia) jobs.push(await hubApi.start(request(id)))
      navigate(jobs.length === 1 ? `/hub/analyses/${jobs[0].id}` : '/hub/analyses')
    } catch (cause) {
      setStartError((cause as Error).message)
      setStarting(false)
    }
  }

  if (loadError) return <div className="page"><ErrorBanner error={loadError} /></div>
  if (!media || !models) return <div className="page"><Spinner /></div>

  const trained = models.filter((m) => m.source === 'trained')
  const builtIn = models.filter((m) => m.source === 'built-in')

  const modelOption = (model: VisionModel) => {
    const on = selectedModels.includes(model.model_id)
    const auto = firstPlan?.auto_added.includes(model.model_id)
    const unsupported = [...kinds].filter((k) => !model.input_types.includes(k))
    return (
      <label key={model.model_id} className={`pick-card ${on ? 'pick-on' : ''} ${auto ? 'pick-auto' : ''}`}>
        <input type="checkbox" checked={on} onChange={() => toggleModel(model.model_id)} />
        <span>
          <strong>{model.name}</strong>
          <span className="muted small block">{model.category} · {speedText(model)}</span>
          {auto && <span className="small block accent-text">Added automatically: a selected model needs it</span>}
          {unsupported.length > 0 && <span className="small block warning-text">Not for {unsupported.join(' or ')}s</span>}
          {model.status === 'weights_missing' && <span className="small block warning-text">{model.status_detail}</span>}
        </span>
      </label>
    )
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>New analysis</h1>
          <p className="muted">Only the models you pick (plus anything they need) run. Each selected file becomes its own analysis.</p>
        </div>
      </header>

      <div className="analysis-layout">
        <div className="analysis-main">
          <section className="card">
            <h3>1 · Media</h3>
            {media.length === 0 ? (
              <div className="banner banner-info">
                <span>Nothing is ready to analyse yet.</span>
                <Link className="btn btn-primary small" to="/hub/media">Upload media</Link>
              </div>
            ) : (
              <div className="pick-media-grid">
                {media.map((item) => (
                  <label key={item.id} className={`pick-media ${selectedMedia.includes(item.id) ? 'pick-on' : ''}`}>
                    <input type="checkbox" checked={selectedMedia.includes(item.id)} onChange={() => toggleMedia(item.id)} />
                    {item.has_thumbnail ? <img src={hubUrls.thumbnail(item.id)} alt="" loading="lazy" /> : <span className="media-thumb-empty">{item.kind}</span>}
                    <span className="small pick-media-name">{item.filename}</span>
                    <span className="muted small">{mediaMeta(item)}</span>
                  </label>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h3>2 · Models</h3>
            <h4 className="subhead">Your trained models</h4>
            {trained.length === 0 ? (
              <p className="muted small">No trained models yet. Train one from a project’s Train page.</p>
            ) : (
              <div className="pick-grid">{trained.map(modelOption)}</div>
            )}
            <h4 className="subhead">Built-in models</h4>
            <div className="pick-grid">{builtIn.map(modelOption)}</div>
          </section>

          <section className="card">
            <h3>3 · Model settings</h3>
            {planIds.length === 0 ? (
              <p className="muted small">Select a model to see its settings.</p>
            ) : (
              planIds.map((id) => {
                const detail = details[id]
                const isOpen = openSettings === id
                return (
                  <div key={id} className="settings-block">
                    <button type="button" className="settings-toggle" aria-expanded={isOpen} onClick={() => setOpenSettings(isOpen ? null : id)}>
                      {isOpen ? '▾' : '▸'} {modelById[id]?.name ?? id}
                      {configs[id] && <span className="chip">customised</span>}
                    </button>
                    {isOpen && (detail ? (
                      <div className="settings-body">
                        <SchemaForm
                          schema={detail.config_schema}
                          value={configs[id] ?? detail.default_config}
                          choices={{ only_classes: detail.labels }}
                          onChange={(value) => setConfigs((all) => ({ ...all, [id]: value }))}
                        />
                        {configs[id] && (
                          <button
                            type="button" className="btn btn-ghost small"
                            onClick={() => setConfigs(({ [id]: _removed, ...rest }) => rest)}
                          >
                            Reset to defaults
                          </button>
                        )}
                      </div>
                    ) : <Spinner />)}
                  </div>
                )
              })
            )}
          </section>

          <section className="card">
            <h3>4 · Output</h3>
            {kinds.has('video') && (
              <label className="field">
                <span>Process every Nth video frame</span>
                <input
                  type="number" className="input narrow-input" min={1} max={30} value={frameInterval}
                  onChange={(event) => setFrameInterval(Math.min(30, Math.max(1, Number(event.target.value) || 1)))}
                />
                <span className="muted small">1 analyses every frame. Higher is faster; tracking gets less stable above 3.</span>
              </label>
            )}
            <label className="checkbox">
              <input type="checkbox" checked={renderOutput} onChange={(event) => setRenderOutput(event.target.checked)} />
              <span>Also save an annotated copy (MP4 for videos, JPEG for images)</span>
            </label>
            {renderOutput && (
              <fieldset className="fieldset">
                <legend>Draw on the annotated copy</legend>
                <div className="chip-row">
                  {OVERLAY_FIELDS.map(([key, label]) => (
                    <label key={key} className={`chip ${overlay[key] ? 'chip-on' : ''}`}>
                      <input
                        type="checkbox" checked={overlay[key]}
                        onChange={(event) => setOverlay({ ...overlay, [key]: event.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </section>
        </div>

        <aside className="analysis-side">
          <section className="card plan-card">
            <h3>Plan</h3>
            {!selectedMedia.length || !selectedModels.length ? (
              <p className="muted small">Pick at least one file and one model.</p>
            ) : planning ? (
              <Spinner label="Checking the plan…" />
            ) : (
              <>
                {firstPlan && (
                  <ol className="plan-steps">
                    {firstPlan.steps.map((step) => (
                      <li key={step.model_id}>
                        {step.name}
                        {step.auto_added && <span className="chip">auto</span>}
                      </li>
                    ))}
                  </ol>
                )}
                {errorCount > 0 && (
                  <div className="banner banner-error" role="alert">
                    <ul className="plain-list">
                      {Object.entries(planState.errors).map(([id, message]) => (
                        <li key={id}>
                          <strong>{media.find((m) => m.id === Number(id))?.filename}:</strong> {message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {warnings.map((warning) => <p key={warning} className="small warning-text">{warning}</p>)}
                {Object.keys(planState.plans).length > 0 && (
                  <p className="small">
                    Estimated time: <strong>{formatSeconds(totalEstimate)}</strong>
                    {selectedMedia.length > 1 ? ` for ${selectedMedia.length} files` : ''}
                  </p>
                )}
              </>
            )}
            <ErrorBanner error={startError} />
            <button type="button" className="btn btn-primary full" disabled={!canStart} onClick={() => void start()}>
              {starting ? 'Starting…' : selectedMedia.length > 1 ? `Start ${selectedMedia.length} analyses` : 'Start analysis'}
            </button>
          </section>
        </aside>
      </div>
    </div>
  )
}
