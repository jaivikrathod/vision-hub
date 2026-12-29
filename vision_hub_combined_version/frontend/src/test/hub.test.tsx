/**
 * Analysis hub: overlay maths, the schema-driven settings form, and starting
 * an analysis with a trained model against a mocked local API.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SchemaForm } from '../components/hub/SchemaForm'
import { lastAtOrBefore, resultTransform } from '../hub/overlay'
import type { Frame, Media, VisionModel, VisionModelDetail } from '../hub/types'
import { NewAnalysisPage } from '../pages/hub/NewAnalysis'
import { imageToScreen } from '../utils/geometry'

const mocks = vi.hoisted(() => ({ hubApi: {} as Record<string, ReturnType<typeof vi.fn>> }))

vi.mock('../services/hubApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/hubApi')>()
  return { ...actual, hubApi: mocks.hubApi }
})

describe('overlay maths', () => {
  it('maps result pixels onto a letterboxed element', () => {
    // A 640x480 result shown in an 800x450 box: 600x450 picture, 100 px bars left and right.
    const view = resultTransform(640, 480, 800, 450)
    expect(imageToScreen({ x: 0, y: 0 }, view)).toEqual({ x: 100, y: 0 })
    expect(imageToScreen({ x: 640, y: 480 }, view)).toEqual({ x: 700, y: 450 })
  })

  it('finds the last processed frame at or before the playhead', () => {
    const frames = [0, 3, 6, 9].map((f) => ({ f, t: f / 10, persons: [], objects: [], labels: [] }) as Frame)
    expect(lastAtOrBefore(frames, 7)).toBe(2)
    expect(lastAtOrBefore(frames, 0)).toBe(0)
    expect(lastAtOrBefore(frames, -1)).toBe(-1)
  })
})

describe('schema form', () => {
  const schema = {
    properties: {
      weights: { enum: ['best', 'last'], default: 'best', description: 'Which checkpoint' },
      confidence: { type: 'number', minimum: 0.01, maximum: 0.99, default: 0.25 },
      only_classes: { type: 'array', items: { type: 'string' }, title: 'Only classes' },
      track_objects: { type: 'boolean', default: true, title: 'Track objects' },
    },
  }

  it('renders each field type and reports changes', () => {
    const onChange = vi.fn()
    render(
      <SchemaForm
        schema={schema}
        value={{ weights: 'best', confidence: 0.25, only_classes: [], track_objects: true }}
        onChange={onChange}
        choices={{ only_classes: ['kit', 'lid'] }}
      />,
    )
    fireEvent.change(screen.getByLabelText('Weights'), { target: { value: 'last' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ weights: 'last' }))
    fireEvent.click(screen.getByLabelText('lid'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ only_classes: ['lid'] }))
    fireEvent.click(screen.getByLabelText('Track objects'))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ track_objects: false }))
  })
})

const image: Media = {
  id: 7, kind: 'image', filename: 'bottle.jpg', file_size: 2048, duration: 0, fps: null, width: 640, height: 480,
  total_frames: 1, codec: 'jpg', container: null, has_audio: false, status: 'ready', error_message: null,
  created_at: '', has_thumbnail: false, uses_playback_copy: false, job_count: 0, latest_job_id: null,
  latest_job_status: null,
}

const model = (overrides: Partial<VisionModel>): VisionModel => ({
  model_id: 'x', name: 'X', category: 'test', version: '1', description: '', license: '', kind: 'frame',
  requires: [], produces: [], input_types: ['image', 'video'], output_descriptions: {}, weights: [],
  status: 'available', status_detail: null, neural: true, cost_hint: '', labels: [], method: '',
  limitations: [], seconds_per_frame: 0.05, seconds_per_frame_measured: false, providers: {},
  source: 'built-in', project_id: null, task: null, ...overrides,
})

const trained = model({
  model_id: 'trained-3', name: 'Bottles · v2', source: 'trained', task: 'detect', project_id: 1, labels: ['dent'],
})
const tracking = model({ model_id: 'human_tracking', name: 'Human Tracking', input_types: ['video'] })

beforeEach(() => {
  for (const key of Object.keys(mocks.hubApi)) delete mocks.hubApi[key]
  Object.assign(mocks.hubApi, {
    listMedia: vi.fn().mockResolvedValue({ items: [image], total: 1, page: 1, page_size: 100, pages: 1 }),
    listModels: vi.fn().mockResolvedValue([trained, tracking]),
    getModel: vi.fn(async (id: string): Promise<VisionModelDetail> => ({
      ...(id === trained.model_id ? trained : tracking),
      config_schema: { properties: { confidence: { type: 'number', minimum: 0, maximum: 1, default: 0.25 } } },
      default_config: { confidence: 0.25 },
    })),
    plan: vi.fn().mockResolvedValue({
      steps: [{ model_id: 'trained-3', name: 'Bottles · v2', kind: 'frame', auto_added: false, depends_on: [], configuration: {} }],
      auto_added: [], frames_to_process: 1, estimated_seconds: 1.2, estimate_breakdown: {},
      estimate_measured: false, warnings: [],
    }),
    start: vi.fn().mockResolvedValue({ id: 42 }),
  })
})

describe('new analysis', () => {
  it('starts an analysis with a trained model preselected from the training page', async () => {
    render(
      <MemoryRouter initialEntries={['/hub/new?media=7&model=trained-3']}>
        <Routes>
          <Route path="/hub/new" element={<NewAnalysisPage />} />
          <Route path="/hub/analyses/:jobId" element={<p>job page</p>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Bottles · v2', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText('Not for images')).toBeInTheDocument()

    const start = await screen.findByRole('button', { name: 'Start analysis' })
    await waitFor(() => expect(start).toBeEnabled())
    fireEvent.click(start)

    await screen.findByText('job page')
    expect(mocks.hubApi.start).toHaveBeenCalledWith(
      expect.objectContaining({ video_id: 7, models: ['trained-3'] }),
    )
  })
})
