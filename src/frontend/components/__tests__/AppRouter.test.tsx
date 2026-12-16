import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AppRouter from '../AppRouter'

const server = setupServer()

class ResizeObserverStub {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

beforeAll(() => {
  process.env.API_URL = 'http://localhost'
  server.listen({ onUnhandledRequest: 'error' })
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  cleanup()
  server.resetHandlers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

afterAll(() => {
  server.close()
  delete process.env.API_URL
})

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  )

describe('AppRouter', () => {
  it('AppRouter_RootPathAuthenticated_RendersHomePage', async () => {
    server.use(
      http.get('http://localhost/api/user/me', () => HttpResponse.json({ login: 'octocat' })),
    )

    const { container } = renderAt('/')

    await waitFor(() => expect(container.querySelectorAll('.MuiCard-root')).toHaveLength(6))
    expect(screen.getByRole('heading', { name: 'Adds / Deletes', level: 2 })).toBeInTheDocument()
  })

  it('AppRouter_SummaryPathAuthenticated_RendersSummaryPanel', async () => {
    server.use(
      http.get('http://localhost/api/user/me', () => HttpResponse.json({ login: 'octocat' })),
      http.get(/\/api\/repo\//, () =>
        HttpResponse.json({
          commits: [
            { oid: 'a'.repeat(40), date: '2024-01-08T10:00:00Z', additions: 1, deletions: 0, changedFiles: 1, author: 'octocat' },
            { oid: 'b'.repeat(40), date: '2024-01-09T10:00:00Z', additions: 2, deletions: 0, changedFiles: 1, author: 'octocat' },
          ],
          hasNextPage: false,
        })),
    )

    renderAt('/graphs/repo-summary')

    expect(await screen.findByText(/Totals cover the latest 2 commits/)).toBeInTheDocument()
  })

  it('AppRouter_ScatterPathAuthenticated_RendersScatterPlot', async () => {
    server.use(
      http.get('http://localhost/api/user/me', () => HttpResponse.json({ login: 'octocat' })),
      http.get(/\/api\/repo\//, () =>
        HttpResponse.json({
          commits: [
            { oid: 'a'.repeat(40), date: '2024-01-08T10:00:00Z', additions: 10, deletions: 5, changedFiles: 2, author: 'octocat' },
            { oid: 'b'.repeat(40), date: '2024-01-09T10:00:00Z', additions: 300, deletions: 40, changedFiles: 9, author: 'octocat' },
          ],
          hasNextPage: false,
        })),
    )

    const { container } = renderAt('/graphs/repo-commit-scatter')

    expect(await screen.findByRole('group', { name: /scatter plot of lines added versus lines deleted/i })).toBeInTheDocument()
    expect(container.querySelectorAll('circle.scatter-point')).toHaveLength(2)
  })

  it('AppRouter_BeeswarmPathAuthenticated_RendersBeeswarmPlot', async () => {
    server.use(
      http.get('http://localhost/api/user/me', () => HttpResponse.json({ login: 'octocat' })),
      http.get(/\/api\/repo\//, () =>
        HttpResponse.json({
          commits: [
            { oid: 'a'.repeat(40), date: '2024-01-08T10:00:00Z', additions: 10, deletions: 5, changedFiles: 2, author: 'octocat' },
            { oid: 'b'.repeat(40), date: '2024-01-09T10:00:00Z', additions: 300, deletions: 40, changedFiles: 9, author: 'octocat' },
          ],
          hasNextPage: false,
        })),
    )

    const { container } = renderAt('/graphs/repo-commit-beeswarm')

    expect(await screen.findByRole('group', { name: /beeswarm plot of additions \+ deletions/i })).toBeInTheDocument()
    expect(container.querySelectorAll('circle.beeswarm-dot')).toHaveLength(2)
  })

  it('AppRouter_RootPathUnauthenticated_RedirectsToLogin', async () => {
    server.use(
      http.get('http://localhost/api/user/me', () =>
        HttpResponse.json({ error: 'Unauthorized' }, { status: 401 }),
      ),
    )
    const replaceSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, replace: replaceSpy })

    const { container } = renderAt('/')

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/login?next=%2F'))
    expect(container.querySelectorAll('.MuiCard-root')).toHaveLength(0)
  })
})
