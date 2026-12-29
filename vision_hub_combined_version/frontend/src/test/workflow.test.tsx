/**
 * Labelling-speed features on the annotation page, against a mocked local API:
 * shortcut sheet, next unlabelled, "nothing to label", end-of-list notice and
 * importing images straight from an empty project.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '../components/Toast'
import { AnnotationPage } from '../pages/Annotation'
import type { ImageMeta, Project } from '../types'

const mocks = vi.hoisted(() => ({ api: {} as Record<string, ReturnType<typeof vi.fn>> }))

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return { ...actual, api: mocks.api }
})

const project: Project = {
  id: 1, name: 'Kits', slug: 'kits', description: '', created_at: '', updated_at: '',
  task: 'detect',
  settings: {
    model_size: 'nano', imgsz: 640, epochs: 100, batch_size: -1,
    split: { train: 0.7, val: 0.2, test: 0.1 },
  },
  attribute_schema: [],
  classes: [{ id: 11, project_id: 1, name: 'kit', class_index: 0, color: '#0a84ff' }],
  stats: {
    total_images: 3, annotated_images: 1, unannotated_images: 2,
    total_annotations: 0, class_count: 1, completion_percent: 33,
  },
}

const image = (id: number, filename: string, done = false): ImageMeta => ({
  id, project_id: 1, filename, file_path: `/photos/${filename}`, width: 400, height: 300,
  is_annotated: done, annotation_count: 0, split: null, attributes: {}, created_at: '',
})

const a = image(5, 'a.jpg')
const b = image(6, 'b.jpg', true)
const c = image(7, 'c.jpg')
const byId: Record<number, ImageMeta> = { 5: a, 6: b, 7: c }

beforeEach(() => {
  for (const key of Object.keys(mocks.api)) delete mocks.api[key]
  Object.assign(mocks.api, {
    getProject: vi.fn().mockResolvedValue(project),
    listImages: vi.fn(async (_id: number, options: { annotated?: boolean }) => {
      const items = options?.annotated === false ? [a, c] : [a, b, c]
      return { items, total: items.length, offset: 0, limit: 100 }
    }),
    getImage: vi.fn(async (id: number) => byId[id]),
    listAnnotations: vi.fn().mockResolvedValue([]),
    listModels: vi.fn().mockResolvedValue([]),
    neighbours: vi.fn(async (id: number) => ({
      previous_id: id === 5 ? null : id - 1,
      next_id: id === 7 ? null : id + 1,
    })),
    imageFileUrl: vi.fn((id: number) => `/api/images/${id}/file`),
    thumbnailUrl: vi.fn((id: number) => `/api/images/${id}/thumbnail`),
    saveAnnotations: vi.fn().mockResolvedValue([]),
    importFolder: vi.fn(),
    addClass: vi.fn(),
  })
})

function renderPage(imageId = 5) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/projects/1/annotate?image=${imageId}`]}>
        <Routes>
          <Route path="/projects/:projectId/annotate" element={<AnnotationPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  )
}

const ready = () => screen.findByTestId('annotation-canvas')

describe('annotation workflow', () => {
  it('opens and closes the shortcut sheet with ?', async () => {
    renderPage()
    await ready()
    fireEvent.keyDown(window, { key: '?', shiftKey: true })
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getByText('Mark the image as having nothing to label')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Shift+N skips reviewed images and opens the next unlabelled one', async () => {
    renderPage(5)
    await ready()
    fireEvent.keyDown(window, { key: 'N', shiftKey: true })
    await waitFor(() => expect(mocks.api.getImage).toHaveBeenCalledWith(7))
    expect(mocks.api.listImages).toHaveBeenCalledWith(1, expect.objectContaining({ annotated: false }))
  })

  it('0 records an empty image and moves on', async () => {
    renderPage(5)
    await ready()
    fireEvent.keyDown(window, { key: '0' })
    await waitFor(() => expect(mocks.api.saveAnnotations).toHaveBeenCalledWith(5, []))
    await waitFor(() => expect(mocks.api.getImage).toHaveBeenCalledWith(6))
    expect(await screen.findByText(/marked as having nothing to label/)).toBeInTheDocument()
  })

  it('says so at the end of the list instead of doing nothing', async () => {
    renderPage(7)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    expect(await screen.findByText('This is the last image.')).toBeInTheDocument()
  })

  it('shows the state of the workspace in the status bar', async () => {
    renderPage(5)
    await ready()
    const status = screen.getByRole('contentinfo', { name: 'Status' })
    expect(status).toHaveTextContent('Mode Draw')
    expect(status).toHaveTextContent('kit')
    fireEvent.keyDown(window, { key: 'h' })
    expect(status).toHaveTextContent('Labels hidden')
    expect(screen.getByRole('button', { name: /Show labels/ })).toBeInTheDocument()
  })

  it('imports a folder straight from an empty project', async () => {
    mocks.api.listImages.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100 })
    mocks.api.importFolder.mockResolvedValue({
      imported: 12, skipped_duplicates: 0, skipped_existing: 0, failed: 0, errors: [], total_found: 12,
    })
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/projects/1/annotate']}>
          <Routes>
            <Route path="/projects/:projectId/annotate" element={<AnnotationPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    )
    const input = await screen.findByLabelText('Folder on this computer')
    fireEvent.change(input, { target: { value: '/photos' } })
    fireEvent.click(screen.getByRole('button', { name: /Import folder/ }))
    await waitFor(() =>
      expect(mocks.api.importFolder).toHaveBeenCalledWith(1, { directory: '/photos' }),
    )
    expect(await screen.findByText('Added 12 images.')).toBeInTheDocument()
  })

  it('uploads photos from an empty project, ignoring files that are not images', async () => {
    mocks.api.listImages.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100 })
    mocks.api.uploadImages = vi.fn().mockResolvedValue({
      imported: 2, skipped_duplicates: 0, skipped_existing: 0, failed: 0, errors: [], total_found: 2,
    })
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/projects/1/annotate']}>
          <Routes>
            <Route path="/projects/:projectId/annotate" element={<AnnotationPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    )
    await screen.findByRole('button', { name: /Upload photos/ })
    const files = [
      new File(['a'], 'one.jpg', { type: 'image/jpeg' }),
      new File(['b'], 'two.PNG', { type: 'image/png' }),
      new File(['c'], 'notes.txt', { type: 'text/plain' }),
    ]
    // The sidebar menu and the empty-state panel both offer it; either works.
    fireEvent.change(screen.getAllByLabelText('Choose photos to upload')[0], { target: { files } })
    await waitFor(() => expect(mocks.api.uploadImages).toHaveBeenCalledTimes(1))
    const sent = mocks.api.uploadImages.mock.calls[0][1] as File[]
    expect(sent.map((f) => f.name)).toEqual(['one.jpg', 'two.PNG'])
    expect(await screen.findByText('Added 2 images, 1 non-image file ignored.')).toBeInTheDocument()
  })

  it('removes the open image and moves on to the next one', async () => {
    mocks.api.deleteImages = vi.fn().mockResolvedValue({ message: 'Removed 1 image' })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/projects/1/annotate?image=5']}>
          <Routes>
            <Route path="/projects/:projectId/annotate" element={<AnnotationPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Remove a.jpg' }))
    await waitFor(() => expect(mocks.api.deleteImages).toHaveBeenCalledWith(1, [5]))
    expect(confirm).toHaveBeenCalled()
    await waitFor(() => expect(mocks.api.getImage).toHaveBeenLastCalledWith(6))
    confirm.mockRestore()
  })
})
