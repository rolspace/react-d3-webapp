import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { homeCards } from '../../pages/homeCards'
import { CommitRow } from '../../types/commit.types'
import AppRouter from '../AppRouter'

const server = setupServer()

const TWO_COMMITS: CommitRow[] = [
  { oid: 'a'.repeat(40), date: '2024-01-08T10:00:00Z', additions: 10, deletions: 5, changedFiles: 2, author: 'octocat' },
  { oid: 'b'.repeat(40), date: '2024-01-09T10:00:00Z', additions: 300, deletions: 40, changedFiles: 9, author: 'octocat' },
]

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

    await waitFor(() => expect(container.querySelectorAll('.MuiCard-root')).toHaveLength(homeCards.length))
    expect(screen.getByRole('heading', { name: 'Adds / Deletes', level: 2 })).toBeInTheDocument()
  })

  const graphRoutes = [
    {
      name: 'AppRouter_SummaryPathAuthenticated_RendersSummaryPanel',
      path: '/graphs/repo-summary',
      find: () => screen.findByText(/Totals cover the latest 2 commits/),
      marks: null,
    },
    {
      name: 'AppRouter_ScatterPathAuthenticated_RendersScatterPlot',
      path: '/graphs/repo-commit-scatter',
      find: () => screen.findByRole('group', { name: /scatter plot of lines added versus lines deleted/i }),
      marks: 'circle.scatter-point',
    },
    {
      name: 'AppRouter_BeeswarmPathAuthenticated_RendersBeeswarmPlot',
      path: '/graphs/repo-commit-beeswarm',
      find: () => screen.findByRole('group', { name: /beeswarm plot of additions \+ deletions/i }),
      marks: 'circle.beeswarm-dot',
    },
  ]

  for (const { name, path, find, marks } of graphRoutes) {
    it(name, async () => {
      server.use(
        http.get('http://localhost/api/user/me', () => HttpResponse.json({ login: 'octocat' })),
        http.get(/\/api\/repo\//, () => HttpResponse.json({ commits: TWO_COMMITS, hasNextPage: false })),
      )

      const { container } = renderAt(path)

      expect(await find()).toBeInTheDocument()
      if (marks) {
        expect(container.querySelectorAll(marks)).toHaveLength(TWO_COMMITS.length)
      }
    })
  }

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
