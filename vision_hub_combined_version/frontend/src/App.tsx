/**
 * Application shell: left navigation rail, header with breadcrumb and project
 * progress, and routing.
 *
 * Two halves share the shell: projects (annotate, dataset, train) and the
 * analysis hub (/hub: media, models, analyses), which runs trained models and
 * the built-in vision models on images and videos.
 *
 * Pages that load a project publish it through `useProjectHeader`, so the
 * header's progress meter updates the moment an image is saved.
 */

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useMatch } from 'react-router-dom'

import { Icon, type IconName } from './components/Icon'
import { ToastProvider } from './components/Toast'
import { AnnotationPage } from './pages/Annotation'
import { DatasetPage } from './pages/Dataset'
import { InferencePage } from './pages/Inference'
import { ProjectSettingsPage } from './pages/ProjectSettings'
import { ProjectsPage } from './pages/Projects'
import { TrainingPage } from './pages/Training'
import { AnalysesPage } from './pages/hub/Analyses'
import { AnalysisViewPage } from './pages/hub/AnalysisView'
import { HubOverviewPage } from './pages/hub/HubOverview'
import { MediaLibraryPage } from './pages/hub/MediaLibrary'
import { ModelLibraryPage } from './pages/hub/ModelLibrary'
import { NewAnalysisPage } from './pages/hub/NewAnalysis'
import { api } from './services/api'
import { authApi } from './services/authApi'
import { IS_REMOTE } from './services/config'
import { getSession, subscribe } from './services/session'
import type { Project } from './types'
import { TASK_LABELS } from './types'

const ProjectHeaderContext = createContext<(project: Project) => void>(() => undefined)

/** Let a page keep the header's project name and progress current. */
export function useProjectHeader() {
  return useContext(ProjectHeaderContext)
}

const SECTIONS: { path: string; label: string; icon: IconName }[] = [
  { path: 'annotate', label: 'Annotate', icon: 'annotate' },
  { path: 'dataset', label: 'Dataset', icon: 'dataset' },
  { path: 'train', label: 'Train', icon: 'train' },
  { path: 'inference', label: 'Predict', icon: 'predict' },
  { path: 'settings', label: 'Settings', icon: 'settings' },
]

const HUB_SECTIONS: { path: string; label: string; icon: IconName; end?: boolean }[] = [
  { path: '/hub', label: 'Analyse', icon: 'analyse', end: true },
  { path: '/hub/media', label: 'Media', icon: 'media' },
  { path: '/hub/models', label: 'Models', icon: 'models' },
  { path: '/hub/analyses', label: 'Results', icon: 'results' },
]

const HUB_LABELS: Record<string, string> = {
  media: 'Media', models: 'Models', analyses: 'Analyses', new: 'New analysis',
}

function Rail({ projectId }: { projectId: string | null }) {
  return (
    <nav className="rail" aria-label="Main">
      <Link to="/" className="rail-brand" aria-label="Vision Hub, all projects">
        <span className="brand-mark" aria-hidden="true" />
      </Link>
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}>
        <Icon name="projects" />
        <span>Projects</span>
      </NavLink>
      <span className="rail-divider" aria-hidden="true" />
      {HUB_SECTIONS.map((section) => (
        <NavLink
          key={section.path}
          to={section.path}
          end={section.end}
          className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}
        >
          <Icon name={section.icon} />
          <span>{section.label}</span>
        </NavLink>
      ))}
      {projectId && (
        <>
          <span className="rail-divider" aria-hidden="true" />
          {SECTIONS.map((section) => (
            <NavLink
              key={section.path}
              to={`/projects/${projectId}/${section.path}`}
              className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}
            >
              <Icon name={section.icon} />
              <span>{section.label}</span>
            </NavLink>
          ))}
        </>
      )}
    </nav>
  )
}

function Header({ project, section }: { project: Project | null; section: string | null }) {
  const sectionLabel = SECTIONS.find((item) => item.path === section)?.label
  const stats = project?.stats
  const hub = useMatch('/hub/*')
  const hubSection = hub ? (hub.params['*'] ?? '').split('/')[0] : null
  return (
    <header className="app-header">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        {hub ? (
          <>
            <Link to="/hub">Analyse</Link>
            {hubSection && HUB_LABELS[hubSection] && (
              <>
                <span className="breadcrumb-sep" aria-hidden="true">/</span>
                <span aria-current="page">{HUB_LABELS[hubSection]}</span>
              </>
            )}
          </>
        ) : (
          <Link to="/">Projects</Link>
        )}
        {project && (
          <>
            <span className="breadcrumb-sep" aria-hidden="true">/</span>
            <Link to={`/projects/${project.id}/annotate`} className="breadcrumb-project">
              {project.name}
            </Link>
            <span className="task-tag">{TASK_LABELS[project.task]}</span>
          </>
        )}
        {project && sectionLabel && (
          <>
            <span className="breadcrumb-sep" aria-hidden="true">/</span>
            <span aria-current="page">{sectionLabel}</span>
          </>
        )}
      </nav>

      {stats && stats.total_images > 0 && (
        <div className="header-progress" title={`${stats.completion_percent.toFixed(1)}% reviewed`}>
          <span className="header-progress-text">
            <strong>{stats.annotated_images.toLocaleString()}</strong> of{' '}
            {stats.total_images.toLocaleString()} reviewed
          </span>
          <span className="meter" aria-hidden="true">
            <span style={{ width: `${Math.min(stats.completion_percent, 100)}%` }} />
          </span>
        </div>
      )}

      {IS_REMOTE ? (
        <span className="offline-status" title="Files you add are stored and processed on the server">
          Files are uploaded to the server
        </span>
      ) : (
        <span className="offline-status" title="This application makes no external network calls">
          <Icon name="lock" size={14} />
          Offline, on this computer only
        </span>
      )}
      <Account />
    </header>
  )
}

function Account() {
  const session = useSyncExternalStore(subscribe, getSession)
  if (!session) return null
  return (
    <span className="account">
      <span className="account-email small muted" title={session.email}>{session.email}</span>
      <button type="button" className="btn btn-ghost small" onClick={() => void authApi.signOut()}>
        Sign out
      </button>
    </span>
  )
}

function Shell({ children }: { children: ReactNode }) {
  const match = useMatch('/projects/:projectId/:section/*')
  const projectId = match?.params.projectId ?? null
  const section = match?.params.section ?? null
  const location = useLocation()
  const [project, setProject] = useState<Project | null>(null)

  useEffect(() => {
    if (!projectId) {
      setProject(null)
      return undefined
    }
    let cancelled = false
    api
      .getProject(Number(projectId))
      .then((loaded) => {
        if (!cancelled) setProject(loaded)
      })
      .catch(() => {
        if (!cancelled) setProject(null)
      })
    return () => {
      cancelled = true
    }
    // Refetch when the user moves between sections, so counts stay honest.
  }, [projectId, location.pathname])

  const publish = useMemo(
    () => (loaded: Project) => {
      if (String(loaded.id) === projectId) setProject(loaded)
    },
    [projectId],
  )

  return (
    <ProjectHeaderContext.Provider value={publish}>
      <div className="app">
        <Rail projectId={projectId} />
        <div className="app-main">
          <Header project={projectId ? project : null} section={section} />
          <div className="app-body">{children}</div>
        </div>
      </div>
    </ProjectHeaderContext.Provider>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <Shell>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/projects/:projectId/annotate" element={<AnnotationPage />} />
          <Route path="/projects/:projectId/dataset" element={<DatasetPage />} />
          <Route path="/projects/:projectId/train" element={<TrainingPage />} />
          <Route path="/projects/:projectId/inference" element={<InferencePage />} />
          <Route path="/projects/:projectId/settings" element={<ProjectSettingsPage />} />
          <Route path="/hub" element={<HubOverviewPage />} />
          <Route path="/hub/media" element={<MediaLibraryPage />} />
          <Route path="/hub/models" element={<ModelLibraryPage />} />
          <Route path="/hub/new" element={<NewAnalysisPage />} />
          <Route path="/hub/analyses" element={<AnalysesPage />} />
          <Route path="/hub/analyses/:jobId" element={<AnalysisViewPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </ToastProvider>
  )
}
