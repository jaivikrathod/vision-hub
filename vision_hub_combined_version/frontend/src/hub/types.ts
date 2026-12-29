/**
 * Types for the analysis hub: the media library, the model library (built-in
 * plugins plus every trained project model), analysis jobs and their results.
 *
 * Coordinates in results are pixels of the *processing frame* (the media after
 * any downscaling); `coord_width`/`coord_height` give its size.
 */

export type MediaKind = 'video' | 'image'
export type MediaStatus = 'uploaded' | 'scanning' | 'ready' | 'failed'
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'

export interface Media {
  id: number
  kind: MediaKind
  filename: string
  file_size: number
  duration: number | null
  fps: number | null
  width: number | null
  height: number | null
  total_frames: number | null
  codec: string | null
  container: string | null
  has_audio: boolean
  status: MediaStatus
  error_message: string | null
  created_at: string
  has_thumbnail: boolean
  uses_playback_copy: boolean
  job_count: number
  latest_job_id: number | null
  latest_job_status: JobStatus | null
}

export interface MediaPage {
  items: Media[]
  total: number
  page: number
  page_size: number
  pages: number
}

export interface WeightInfo {
  name: string
  source: string
  kind: string
  size_mb: number | null
  license: string | null
  present: boolean
  sha256: string | null
}

export type ModelStatus = 'available' | 'not_downloaded' | 'weights_missing' | 'error' | 'disabled'

export interface VisionModel {
  model_id: string
  name: string
  category: string
  version: string
  description: string
  license: string
  kind: 'frame' | 'clip' | 'post'
  requires: string[]
  produces: string[]
  input_types: MediaKind[]
  output_descriptions: Record<string, string>
  weights: WeightInfo[]
  status: ModelStatus
  status_detail: string | null
  neural: boolean
  cost_hint: string
  labels: string[]
  method: string
  limitations: string[]
  seconds_per_frame: number
  seconds_per_frame_measured: boolean
  providers: Record<string, string[]>
  source: 'built-in' | 'trained'
  project_id: number | null
  task: 'detect' | 'segment' | 'classify' | null
}

/** A JSON Schema as produced by Pydantic for a model's settings. */
export interface JsonSchema {
  type?: string
  title?: string
  description?: string
  default?: unknown
  enum?: (string | number)[]
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  multipleOf?: number
  pattern?: string
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  $ref?: string
  allOf?: JsonSchema[]
  $defs?: Record<string, JsonSchema>
}

export type ConfigValues = Record<string, unknown>

export interface VisionModelDetail extends VisionModel {
  config_schema: JsonSchema
  default_config: ConfigValues
}

export interface OverlayOptions {
  show_boxes: boolean
  show_ids: boolean
  show_skeleton: boolean
  show_posture: boolean
  show_activity: boolean
  show_confidence: boolean
  show_objects: boolean
  show_outlines: boolean
}

export interface JobOptions {
  frame_interval: number
  render_video: boolean
  overlay: OverlayOptions
}

export interface AnalysisRequest {
  video_id: number
  models: string[]
  configs: Record<string, ConfigValues>
  options: JobOptions
}

export interface PlanStep {
  model_id: string
  name: string
  kind: string
  auto_added: boolean
  depends_on: string[]
  configuration: ConfigValues
}

export interface Plan {
  steps: PlanStep[]
  auto_added: string[]
  frames_to_process: number
  estimated_seconds: number
  estimate_breakdown: Record<string, number>
  estimate_measured: boolean
  warnings: string[]
}

export interface JobModel {
  model_id: string
  name: string | null
  model_version: string
  weights_sha256: Record<string, string>
  configuration: ConfigValues
  position: number
  auto_added: boolean
  execution_status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'cancelled'
  execution_time: number | null
  error_message: string | null
}

export interface Job {
  id: number
  video_id: number
  video_filename: string | null
  status: JobStatus
  progress: number
  current_stage: string | null
  progress_detail: Record<string, number | string | null>
  options: Record<string, unknown>
  summary: Record<string, unknown>
  device: string | null
  error_message: string | null
  queued_at: string
  started_at: string | null
  completed_at: string | null
  has_annotated_video: boolean
  queue_position: number | null
  models: JobModel[]
}

export interface JobPage {
  items: Job[]
  total: number
  page: number
  page_size: number
  pages: number
}

export interface Progress {
  job_id: number
  status: JobStatus
  progress: number
  current_stage: string | null
  detail: Record<string, number | string | null>
  error_message: string | null
  queue_position: number | null
  models: { model_id: string; execution_status: string; execution_time: number | null; error_message: string | null }[]
}

export interface ActivitySegment {
  model_id: string
  track_id: number
  start_time: number
  end_time: number
  label: string
  confidence: number
  method: string
}

export interface ActivityModelSummary {
  model_id: string
  name: string
  distribution_seconds: Record<string, number>
  average_confidence: number | null
  segment_count: number
}

export interface ObjectModelSummary {
  model_id: string
  name: string
  task: string | null
  counts: Record<string, number>
  unique_counts: Record<string, number> | null
  label_seconds: Record<string, number> | null
}

export interface Results {
  job: Job
  video: Media
  unique_people: number | null
  total_detections: number
  average_people_per_frame: number | null
  max_people_in_frame: number | null
  frames_processed: number
  processing_seconds: number | null
  processing_fps: number | null
  posture_distribution: Record<string, number>
  activity_models: ActivityModelSummary[]
  people_over_time: [number, number][]
  media_kind: MediaKind
  total_objects: number | null
  max_objects_in_frame: number | null
  object_models: ObjectModelSummary[]
  objects_over_time: [number, number][]
  coord_width: number | null
  coord_height: number | null
  available_overlays: string[]
}

export interface FramePerson {
  box: number[]
  conf: number
  track_id: number | null
  keypoints: number[][] | null
  posture: { label: string; conf: number } | null
}

export interface FrameObject {
  model: string
  cls: number
  label: string
  box: number[]
  conf: number
  color?: string | null
  polygon?: number[][]
  track?: number
}

export interface FrameLabel {
  model: string
  label: string
  conf: number
  top: { label: string; conf: number }[]
}

export interface Frame {
  f: number
  t: number
  persons: FramePerson[]
  objects: FrameObject[]
  labels: FrameLabel[]
}

export interface FramesResponse {
  start: number
  end: number
  coord_width: number | null
  coord_height: number | null
  fps: number | null
  frame_interval: number
  frames: Frame[]
}

export interface Person {
  track_id: number
  first_seen: number
  last_seen: number
  duration: number
  frame_count: number
  avg_confidence: number
  trajectory: number[][]
  dominant_activity: Record<string, string | null>
  activities: ActivitySegment[]
}

export interface TrackedObject {
  model_id: string
  track_id: number
  label: string
  first_seen: number
  last_seen: number
  frame_count: number
  avg_confidence: number
}

export interface WorkerStatus {
  alive: boolean
  device?: string
  cuda_available?: boolean
  cuda_device?: string | null
  torch_threads?: number
  loaded_models?: string[]
  current_job?: number | null
}

export interface HubDashboard {
  total_videos: number
  media_by_kind: Record<string, number>
  trained_models: number
  objects_tracked: number
  videos_by_status: Record<string, number>
  total_jobs: number
  jobs_by_status: Record<string, number>
  total_models: number
  available_models: number
  people_tracked: number
  total_processing_seconds: number
  recent_jobs: Job[]
  recent_videos: Media[]
  worker: WorkerStatus
  activity_totals: Record<string, number>
}

export interface HubSystem {
  app_name: string
  version: string
  device: string
  cuda_available: boolean
  cuda_device: string | null
  torch_threads: number
  max_upload_size_mb: number
  max_video_duration_seconds: number
  max_inference_height: number
  max_loaded_models: number
  allowed_extensions: string[]
  results_retention_days: number
  allow_model_download: boolean
  worker: WorkerStatus
  disk_free_gb: number
}

export const DEFAULT_OVERLAY: OverlayOptions = {
  show_boxes: true,
  show_ids: true,
  show_skeleton: true,
  show_posture: true,
  show_activity: true,
  show_confidence: false,
  show_objects: true,
  show_outlines: true,
}
