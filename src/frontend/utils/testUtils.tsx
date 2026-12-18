import { render, RenderOptions } from '@testing-library/react'
import { http, HttpResponse, RequestHandler } from 'msw'
import { setupServer, SetupServer } from 'msw/node'
import { ComponentType, ReactElement, ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, vi } from 'vitest'
import { useRepoStore, RepoStore } from '../stores/repoStore'
import { CommitRow } from '../types/commit.types'
import { RepoGraphProps } from '../types/graph.types'
import { Status } from '../types/state.types'

interface RenderWithStoresOptions extends Omit<RenderOptions, 'wrapper'> {
  repoInitialState?: Partial<RepoStore>
}

export function renderWithStores(
  ui: ReactElement,
  {
    repoInitialState = {},
    ...renderOptions
  }: RenderWithStoresOptions = {},
) {
  // Initialize stores before rendering
  if (Object.keys(repoInitialState).length > 0) {
    useRepoStore.setState(repoInitialState)
  }

  function Wrapper({ children }: { children: ReactNode }) {
    return children
  }

  // Return an object with access to stores and all of RTL's query functions
  return {
    repoStore: useRepoStore,
    ...render(ui, { wrapper: Wrapper, ...renderOptions }),
  }
}

// Helper to reset stores between tests
export function resetStores() {
  useRepoStore.setState({
    owner: 'facebook',
    repository: 'react',
    commits: [],
    hasNextPage: false,
    status: Status.Idle,
    error: null,
  })
}

/** A 40-character oid made of one repeated character, e.g. hex('a'). */
export const hex = (c: string): string => c.repeat(40)

/** A valid commit row; override only the fields a test cares about. */
export const commitRow = (overrides: Partial<CommitRow> = {}): CommitRow => ({
  oid: hex('a'),
  date: '2024-01-08T10:00:00Z',
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  author: 'octocat',
  ...overrides,
})

/** Renders a repo graph component with the props RepoCommits would pass. */
export const renderGraph = (
  Graph: ComponentType<RepoGraphProps>,
  commits: CommitRow[],
  { hasNextPage = false, status = Status.Success }: { hasNextPage?: boolean; status?: Status } = {},
) => render(<Graph commits={commits} hasNextPage={hasNextPage} status={status} />)

export const TEST_API_URL = 'http://localhost'

/** GET /api/user/me answering as a signed-in user. */
export const userHandler = (login = 'octocat') =>
  http.get(`${TEST_API_URL}/api/user/me`, () => HttpResponse.json({ login }))

/** GET /api/user/me answering 401, as for a signed-out user. */
export const unauthorizedUserHandler = () =>
  http.get(`${TEST_API_URL}/api/user/me`, () => HttpResponse.json({ error: 'Unauthorized' }, { status: 401 }))

/** GET /api/repo/:owner/:repo answering with the given commits. */
export const repoHandler = (commits: CommitRow[], hasNextPage = false) =>
  http.get(/\/api\/repo\//, () => HttpResponse.json({ commits, hasNextPage }))

/**
 * Creates an MSW server and registers its lifecycle hooks in the calling scope (file or describe):
 * sets API_URL and listens before all tests, resets handlers after each, closes after all.
 * Unhandled requests fail the test.
 */
export function setupApiServer(...handlers: RequestHandler[]): SetupServer {
  const server = setupServer(...handlers)
  beforeAll(() => {
    process.env.API_URL = TEST_API_URL
    server.listen({ onUnhandledRequest: 'error' })
  })
  afterEach(() => {
    server.resetHandlers()
  })
  afterAll(() => {
    server.close()
    delete process.env.API_URL
  })
  return server
}

/** Replaces the global ResizeObserver with a stub; returns its mocks. Undo with vi.unstubAllGlobals(). */
export function stubResizeObserver() {
  const mocks = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }
  vi.stubGlobal('ResizeObserver', class {
    observe = mocks.observe
    unobserve = mocks.unobserve
    disconnect = mocks.disconnect
  })
  return mocks
}
