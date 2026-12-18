import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupApiServer, unauthorizedUserHandler, userHandler } from '../../../utils/testUtils'
import RequireAuth from '../RequireAuth'

const server = setupApiServer()

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('RequireAuth', () => {
  it('RequireAuth_SessionValid_RendersChildren', async () => {
    server.use(userHandler())
    const replaceSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, replace: replaceSpy })

    render(
      <RequireAuth>
        <span>protected content</span>
      </RequireAuth>,
    )

    expect(await screen.findByText('protected content')).toBeInTheDocument()
    expect(replaceSpy).not.toHaveBeenCalled()

    vi.unstubAllGlobals()
  })

  it('RequireAuth_Unauthorized_RedirectsToLoginWithoutChildren', async () => {
    server.use(unauthorizedUserHandler())
    const replaceSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, replace: replaceSpy })

    render(
      <RequireAuth>
        <span>protected content</span>
      </RequireAuth>,
    )

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/login?next=%2F'))
    expect(screen.queryByText('protected content')).not.toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('RequireAuth_UnauthorizedOnGraphPage_ReturnsToThatPageAfterLogin', async () => {
    server.use(unauthorizedUserHandler())
    const replaceSpy = vi.fn()
    vi.stubGlobal('location', {
      ...window.location,
      pathname: '/graphs/repo-commits-per-week',
      search: '?range=all',
      replace: replaceSpy,
    })

    render(
      <RequireAuth>
        <span>protected content</span>
      </RequireAuth>,
    )

    const expected = `/login?next=${encodeURIComponent('/graphs/repo-commits-per-week?range=all')}`
    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith(expected))

    vi.unstubAllGlobals()
  })
})
