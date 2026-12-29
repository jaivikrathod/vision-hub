/**
 * Typed client for the analysis hub (media, model library, analyses).
 *
 * Shares `request` with `api.ts`, so the base URL and error handling live in
 * one place; together the two files are the only places a URL is built.
 */

import type {
  AnalysisRequest,
  ActivityModelSummary,
  ActivitySegment,
  FramesResponse,
  HubDashboard,
  HubSystem,
  Job,
  JobPage,
  Media,
  MediaKind,
  MediaPage,
  Person,
  Plan,
  Progress,
  Results,
  TrackedObject,
  VisionModel,
  VisionModelDetail,
} from '../hub/types'
import { request } from './api'
import { API_BASE } from './config'
import { fileUrl } from './session'

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body ?? {}),
})

function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export const hubApi = {
  // --- Overview -------------------------------------------------------
  dashboard: () => request<HubDashboard>('/hub/dashboard'),
  system: () => request<HubSystem>('/hub/system'),
  cleanup: (days: number) => request<{ detail: string }>(`/hub/cleanup${query({ days })}`, { method: 'POST' }),

  // --- Media ----------------------------------------------------------
  listMedia: (options: { page?: number; pageSize?: number; kind?: MediaKind | null; search?: string } = {}) =>
    request<MediaPage>(
      `/media${query({
        page: options.page ?? 1,
        page_size: options.pageSize ?? 24,
        kind: options.kind,
        search: options.search,
      })}`,
    ),
  getMedia: (id: number) => request<Media>(`/media/${id}`),
  uploadMedia: (file: File, allowDuplicate = false) => {
    const form = new FormData()
    form.append('file', file)
    form.append('allow_duplicate', String(allowDuplicate))
    return request<Media>('/media/upload', { method: 'POST', body: form })
  },
  deleteMedia: (id: number) => request<{ detail: string }>(`/media/${id}`, { method: 'DELETE' }),

  // --- Models ---------------------------------------------------------
  listModels: (projectId?: number) => request<VisionModel[]>(`/vision-models${query({ project_id: projectId })}`),
  getModel: (id: string) => request<VisionModelDetail>(`/vision-models/${encodeURIComponent(id)}`),

  // --- Analyses -------------------------------------------------------
  plan: (body: AnalysisRequest) => request<Plan>('/analysis/plan', json('POST', body)),
  start: (body: AnalysisRequest) => request<Job>('/analysis/start', json('POST', body)),
  listJobs: (options: { page?: number; pageSize?: number; status?: string | null; mediaId?: number } = {}) =>
    request<JobPage>(
      `/analysis${query({
        page: options.page ?? 1,
        page_size: options.pageSize ?? 20,
        status: options.status,
        video_id: options.mediaId,
      })}`,
    ),
  getJob: (id: number) => request<Job>(`/analysis/${id}`),
  progress: (id: number) => request<Progress>(`/analysis/${id}/status`),
  cancel: (id: number) => request<{ detail: string }>(`/analysis/${id}/cancel`, { method: 'POST' }),
  deleteJob: (id: number) => request<{ detail: string }>(`/analysis/${id}`, { method: 'DELETE' }),
  results: (id: number) => request<Results>(`/analysis/${id}/results`),
  frames: (id: number, start: number, end: number) =>
    request<FramesResponse>(`/analysis/${id}/frames${query({ start, end })}`),
  persons: (id: number) => request<Person[]>(`/analysis/${id}/persons`),
  activities: (id: number) =>
    request<{ segments: ActivitySegment[]; models: ActivityModelSummary[] }>(`/analysis/${id}/activities`),
  objects: (id: number) => request<TrackedObject[]>(`/analysis/${id}/objects`),
}

/** URLs the browser loads directly (media elements, downloads). */
export const hubUrls = {
  stream: (mediaId: number) => fileUrl(`${API_BASE}/media/${mediaId}/stream`),
  thumbnail: (mediaId: number) => fileUrl(`${API_BASE}/media/${mediaId}/thumbnail`),
  download: (mediaId: number) => fileUrl(`${API_BASE}/media/${mediaId}/download`),
  annotated: (jobId: number, download = false) =>
    fileUrl(`${API_BASE}/analysis/${jobId}/annotated-video${download ? '?download=true' : ''}`),
  resultsJson: (jobId: number) => fileUrl(`${API_BASE}/analysis/${jobId}/results`),
}
