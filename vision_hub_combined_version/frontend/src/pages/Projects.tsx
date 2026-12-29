/**
 * Project list: create projects (from a template or a chosen task type),
 * import local image folders and whole project packages.
 */

import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { ErrorBanner, Spinner } from '../components/Common'
import { Icon } from '../components/Icon'
import { useToast } from '../components/Toast'
import { api, ApiError } from '../services/api'
import { IS_REMOTE } from '../services/config'
import type { ImportResult, Project, ProjectTemplate, SystemInfo, TaskType } from '../types'
import { TASK_HINTS, TASK_LABELS } from '../types'

const TASKS: TaskType[] = ['detect', 'segment', 'classify']

/** "1 box", "3 boxes", "1 label" — a count with the task's own noun. */
export function countOf(count: number, task: TaskType): string {
  const singular = task === 'classify' ? 'label' : task === 'segment' ? 'shape' : 'box'
  const plural = annotationNoun(task).toLowerCase()
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`
}

/** What a project's annotations are called, so counters read naturally. */
export function annotationNoun(task: TaskType): string {
  if (task === 'classify') return 'Labels'
  if (task === 'segment') return 'Shapes'
  return 'Boxes'
}

export function ProjectsPage() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [templates, setTemplates] = useState<ProjectTemplate[]>([])
  const [templateKey, setTemplateKey] = useState<string | null>(null)
  const [task, setTask] = useState<TaskType>('detect')
  const [name, setName] = useState('')
  const [classNames, setClassNames] = useState('')
  const [creating, setCreating] = useState(false)
  // The form opens by itself when there is nothing else to show.
  const [showCreate, setShowCreate] = useState(false)
  const toast = useToast()

  const [packagePath, setPackagePath] = useState('')
  const [packageName, setPackageName] = useState('')
  const [showPackageImport, setShowPackageImport] = useState(false)
  const [importingPackage, setImportingPackage] = useState(false)

  const [importTarget, setImportTarget] = useState<Project | null>(null)
  const [importPath, setImportPath] = useState('')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [projectList, systemInfo, templateList] = await Promise.all([
        api.listProjects(),
        api.info(),
        api.projectTemplates(),
      ])
      setProjects(projectList)
      setInfo(systemInfo)
      setTemplates(templateList)
      setError(null)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const createProject = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setCreating(true)
    try {
      const created = await api.createProject({
        name: name.trim(),
        task,
        template: templateKey,
        classes: classNames
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      })
      setName('')
      setClassNames('')
      setTemplateKey(null)
      setShowCreate(false)
      await load()
      navigate(`/projects/${created.id}/annotate`)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setCreating(false)
    }
  }

  const runImport = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!importTarget || !importPath.trim()) return
    setImporting(true)
    setImportResult(null)
    try {
      const result = await api.importFolder(importTarget.id, { directory: importPath.trim() })
      setImportResult(result)
      await load()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setImporting(false)
    }
  }

  const chooseTemplate = (template: ProjectTemplate | null) => {
    setTemplateKey(template?.key ?? null)
    if (template) {
      setTask(template.task)
      setClassNames(template.classes.join(', '))
    } else {
      setClassNames('')
    }
  }

  const importPackage = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!packagePath.trim()) return
    setImportingPackage(true)
    try {
      const response = await api.importPackage({
        path: packagePath.trim(),
        name: packageName.trim() || null,
      })
      setPackagePath('')
      setPackageName('')
      setShowPackageImport(false)
      await load()
      navigate(`/projects/${response.project_id}/annotate`)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause))
    } finally {
      setImportingPackage(false)
    }
  }

  const selectedTemplate = templates.find((item) => item.key === templateKey) ?? null

  const removeProject = async (project: Project) => {
    const confirmed = window.confirm(
      `Delete the project "${project.name}"?\n\n` +
        'Generated datasets, models and predictions for this project will be removed.\n' +
        'Your original image files on disk are NEVER deleted.',
    )
    if (!confirmed) return
    try {
      await api.deleteProject(project.id, true)
      await load()
      toast.show(`Deleted ${project.name}. Your original image files were not touched.`, 'success')
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause))
    }
  }

  if (loading) return <Spinner label="Loading projects…" />

  const createOpen = showCreate || projects.length === 0

  return (
    <div className="page">
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="page-header">
        <div>
          <h2>Projects</h2>
          <p className="muted">
            Each project keeps its own images, classes and models, and its task decides how you
            label.
          </p>
        </div>
        {projects.length > 0 && (
          <div className="button-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowPackageImport((value) => !value)}
            >
              <Icon name="download" /> Import project
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowCreate((value) => !value)}
              aria-expanded={createOpen}
            >
              <Icon name="plus" /> New project
            </button>
          </div>
        )}
      </div>

      {showPackageImport && (
        <section className="card">
          <h3>Import a project package</h3>
          <p className="muted">A .zip exported from this app on any computer, with or without its images.</p>
          <form onSubmit={importPackage} className="form-row">
            <label className="field grow">
              <span>Path to the .zip file</span>
              <input
                className="input"
                placeholder="/home/you/Downloads/fruit-detection_project.zip"
                value={packagePath}
                onChange={(event) => setPackagePath(event.target.value)}
              />
            </label>
            <label className="field">
              <span>New name (optional)</span>
              <input
                className="input"
                value={packageName}
                onChange={(event) => setPackageName(event.target.value)}
              />
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!packagePath.trim() || importingPackage}
            >
              {importingPackage ? 'Importing…' : 'Import package'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setShowPackageImport(false)}>
              Cancel
            </button>
          </form>
        </section>
      )}

      {createOpen && (
        <section className="card" aria-labelledby="new-project-title">
          <h3 id="new-project-title">New project</h3>
          <div className="field">
            <span>Start from</span>
            <div className="template-row" role="group" aria-label="Start from">
              <button
                type="button"
                className={templateKey === null ? 'chip active' : 'chip'}
                onClick={() => chooseTemplate(null)}
              >
                Blank
              </button>
              {templates.map((template) => (
                <button
                  key={template.key}
                  type="button"
                  className={templateKey === template.key ? 'chip active' : 'chip'}
                  title={template.description}
                  onClick={() => chooseTemplate(template)}
                >
                  {template.name}
                </button>
              ))}
            </div>
            {selectedTemplate && (
              <p className="muted small">
                {selectedTemplate.description}
                {selectedTemplate.attribute_schema.length > 0 &&
                  ` Asks for: ${selectedTemplate.attribute_schema.map((a) => a.label).join(', ')}.`}
              </p>
            )}
          </div>

          <div className="field">
            <span>What will you label?</span>
            <div className="task-options" role="radiogroup" aria-label="Task type">
              {TASKS.map((option) => (
                <label key={option} className={task === option ? 'task-option active' : 'task-option'}>
                  <input
                    type="radio"
                    name="task"
                    value={option}
                    checked={task === option}
                    onChange={() => setTask(option)}
                  />
                  <span className="task-option-title">{TASK_LABELS[option]}</span>
                  <span className="muted small">{TASK_HINTS[option]}</span>
                </label>
              ))}
            </div>
          </div>

          <form onSubmit={createProject} className="form-row">
            <label className="field grow">
              <span>Project name</span>
              <input
                className="input"
                placeholder="Fruit Detection"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="field grow">
              <span>Classes, separated by commas (you can add more later)</span>
              <input
                className="input"
                placeholder="apple, banana"
                value={classNames}
                onChange={(event) => setClassNames(event.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={!name.trim() || creating}>
              {creating ? 'Creating…' : 'Create project'}
            </button>
          </form>

          {projects.length === 0 && (
            <button
              type="button"
              className="btn btn-ghost small package-import-toggle"
              onClick={() => setShowPackageImport((value) => !value)}
            >
              Or import a project package (.zip)
            </button>
          )}
        </section>
      )}

      {projects.length > 0 && (
        <section className="card">
          <table className="project-table">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col" className="hide-narrow">Task</th>
                <th scope="col" className="num">Images</th>
                <th scope="col">Progress</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  importOpen={importTarget?.id === project.id}
                  onToggleImport={() => {
                    setImportTarget(importTarget?.id === project.id ? null : project)
                    setImportResult(null)
                  }}
                  onDelete={() => void removeProject(project)}
                >
                  <form onSubmit={runImport} className="import-form">
                    <div className="form-row">
                      <label className="field grow">
                        <span>{IS_REMOTE ? 'Folder of images on the server' : 'Folder of images on this computer'}</span>
                        <input
                          className="input"
                          placeholder="/home/you/photos/fruit"
                          value={importPath}
                          onChange={(event) => setImportPath(event.target.value)}
                          autoFocus
                        />
                      </label>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={!importPath.trim() || importing}
                      >
                        {importing ? 'Scanning…' : 'Import'}
                      </button>
                    </div>
                    <p className="muted small">
                      Images are read where they are and never copied or uploaded. Subfolders are
                      included.
                    </p>
                    {importResult && (
                      <div className="banner banner-info">
                        <span>
                          Found {importResult.total_found}, imported {importResult.imported}.
                          {importResult.skipped_duplicates > 0 &&
                            ` Skipped ${importResult.skipped_duplicates} duplicates.`}
                          {importResult.skipped_existing > 0 &&
                            ` ${importResult.skipped_existing} were already in the project.`}
                          {importResult.failed > 0 && ` ${importResult.failed} could not be read.`}
                        </span>
                      </div>
                    )}
                  </form>
                </ProjectRow>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {info && (
        <p className="muted small privacy-note">
          <Icon name="lock" size={14} />
          <span>
            {IS_REMOTE
              ? 'Images you add are uploaded to the server and stored there.'
              : 'Images stay at their original paths on this computer. No external services, no telemetry.'}{' '}
            Compute: {info.detected_device}
            {info.cuda_available ? ' (CUDA available)' : ' (CPU)'}. Data folder: {info.data_root}
          </span>
        </p>
      )}
    </div>
  )
}

function ProjectRow({
  project,
  importOpen,
  onToggleImport,
  onDelete,
  children,
}: {
  project: Project
  importOpen: boolean
  onToggleImport: () => void
  onDelete: () => void
  children: React.ReactNode
}) {
  const { stats } = project
  const classes = project.classes.map((c) => c.name).join(', ')
  return (
    <>
      <tr>
        <td>
          <Link className="project-name" to={`/projects/${project.id}/annotate`}>
            {project.name}
          </Link>
          <div className="project-classes" title={classes}>
            {classes || 'No classes yet'}
          </div>
        </td>
        <td className="hide-narrow">
          <span className={`badge task-badge task-${project.task}`}>{TASK_LABELS[project.task]}</span>
        </td>
        <td className="num">{stats.total_images.toLocaleString()}</td>
        <td className="progress-cell">
          <div className="progress-track" aria-hidden="true">
            <div className="progress-fill" style={{ width: `${Math.min(stats.completion_percent, 100)}%` }} />
          </div>
          <span className="muted small">
            {stats.total_images === 0
              ? 'No images yet'
              : `${stats.annotated_images.toLocaleString()} of ${stats.total_images.toLocaleString()} reviewed, ` +
                countOf(stats.total_annotations, project.task)}
          </span>
        </td>
        <td>
          <div className="row-actions">
            <Link className="btn btn-primary small" to={`/projects/${project.id}/annotate`}>
              Open
            </Link>
            <button
              type="button"
              className="btn btn-secondary small"
              onClick={onToggleImport}
              aria-expanded={importOpen}
            >
              <Icon name="folder" size={16} /> Import images
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={onDelete}
              aria-label={`Delete ${project.name}`}
              title="Delete project"
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        </td>
      </tr>
      {importOpen && (
        <tr className="inline-panel">
          <td colSpan={5}>{children}</td>
        </tr>
      )}
    </>
  )
}
