import { afterEach, describe, expect, it, vi } from 'vitest'

/** Load the modules as a build with the given VITE_API_BASE_URL would. */
async function loadWith(baseUrl: string) {
  vi.resetModules()
  vi.stubEnv('VITE_API_BASE_URL', baseUrl)
  const { API_BASE, IS_REMOTE } = await import('../services/config')
  const { api } = await import('../services/api')
  const { hubUrls } = await import('../services/hubApi')
  return { API_BASE, IS_REMOTE, api, hubUrls }
}

afterEach(() => vi.unstubAllEnvs())

describe('backend address', () => {
  it('stays on the same origin by default', async () => {
    const { API_BASE, IS_REMOTE, hubUrls } = await loadWith('')
    expect(API_BASE).toBe('/api')
    expect(IS_REMOTE).toBe(false)
    expect(hubUrls.stream(3)).toBe('/api/media/3/stream')
  })

  it('sends every kind of URL to a configured server', async () => {
    const { API_BASE, IS_REMOTE, api, hubUrls } = await loadWith('https://api.example.test/')
    expect(API_BASE).toBe('https://api.example.test/api')
    expect(IS_REMOTE).toBe(true)
    expect(api.imageFileUrl(5)).toBe('https://api.example.test/api/images/5/file')
    for (const url of [hubUrls.stream(1), hubUrls.thumbnail(1), hubUrls.download(1), hubUrls.annotated(1), hubUrls.resultsJson(1)]) {
      expect(url).toMatch(/^https:\/\/api\.example\.test\/api\//)
    }
  })
})
