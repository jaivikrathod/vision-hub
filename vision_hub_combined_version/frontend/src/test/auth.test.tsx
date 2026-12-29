import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthGate } from '../components/AuthGate'
import { api } from '../services/api'
import { hubUrls } from '../services/hubApi'
import { getSession, setSession } from '../services/session'

const SESSION = { email: 'ann@example.test', token: 'secret', media_token: 'media' }
const STATUS = { enabled: true, signup_allowed: true, code_required: false }

const fetchMock = vi.fn()
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const app = <AuthGate><p>the app</p></AuthGate>

beforeEach(() => vi.stubGlobal('fetch', fetchMock))
afterEach(() => {
  setSession(null)
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

describe('accounts', () => {
  it('opens straight away when the backend has no accounts', async () => {
    fetchMock.mockResolvedValue(reply(200, { ...STATUS, enabled: false }))
    render(app)
    expect(await screen.findByText('the app')).toBeInTheDocument()
  })

  it('signs in and then shows the app', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, STATUS)).mockResolvedValueOnce(reply(200, SESSION))
    render(app)
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: SESSION.email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('the app')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('vision-hub-session') ?? '')).toEqual(SESSION)
  })

  it('shows why creating an account failed, and asks for the code when needed', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { ...STATUS, code_required: true }))
      .mockResolvedValueOnce(reply(403, { code: 'forbidden', message: 'That sign-up code is not correct.' }))
    render(app)
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: SESSION.email } })
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'correct horse' } })
    fireEvent.change(screen.getByLabelText(/^Sign-up code/), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That sign-up code is not correct.')
  })

  it('sends the token with requests and the media token in file links', async () => {
    setSession(SESSION)
    fetchMock.mockResolvedValue(reply(200, []))
    await api.listProjects()
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer secret')
    expect(api.imageFileUrl(5)).toBe('/api/images/5/file?media_token=media')
    expect(api.exportPackageUrl(1)).toBe('/api/projects/1/export/package?include_images=true&media_token=media')
    expect(hubUrls.annotated(2, true)).toBe('/api/analysis/2/annotated-video?download=true&media_token=media')
    expect(hubUrls.stream(2)).not.toContain('secret')
  })

  it('returns to the sign-in page when the session has ended', async () => {
    setSession(SESSION)
    fetchMock.mockResolvedValueOnce(reply(200, STATUS))
    render(app)
    await screen.findByText('the app')
    fetchMock.mockResolvedValueOnce(reply(401, { code: 'not_signed_in', message: 'Please sign in.' }))
    await expect(api.listProjects()).rejects.toThrow('Please sign in.')
    await waitFor(() => expect(screen.getByLabelText('Email')).toBeInTheDocument())
    expect(getSession()).toBeNull()
  })
})
