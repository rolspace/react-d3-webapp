import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import RepoCommits from '../../features/repo/RepoCommits'
import { CommitRow } from '../../types/commit.types'
import { Status } from '../../types/state.types'
import { renderWithStores, resetStores } from '../../utils/testUtils'
import { POINT_OPACITY } from '../../services/scatterChart'
import CommitSizeScatter from '../CommitSizeScatter'

const server = setupServer()

const row = (overrides: Partial<CommitRow> & { oid: string }): CommitRow => ({
  date: '2024-01-08T10:00:00Z', additions: 1, deletions: 0, changedFiles: 1, author: 'octocat', ...overrides,
})
const hex = (c: string) => c.repeat(40)

const renderChart = (commits: CommitRow[], props: { hasNextPage?: boolean; status?: Status } = {}) =>
  render(
    <CommitSizeScatter
      commits={commits}
      hasNextPage={props.hasNextPage ?? false}
      status={props.status ?? Status.Success}
    />,
  )

/** The focusable point for a commit, found by the short oid in its accessible name. */
const pointFor = (container: HTMLElement, oid: string) =>
  Array.from(container.querySelectorAll<SVGElement>('[data-index]')).find((el) =>
    el.getAttribute('aria-label')?.startsWith(`Commit ${oid.slice(0, 7)}.`))

const tooltip = () => screen.queryByRole('tooltip')

describe('CommitSizeScatter', () => {
  beforeAll(() => {
    process.env.API_URL = 'http://localhost'
    server.listen({ onUnhandledRequest: 'error' })
  })

  beforeEach(() => {
    resetStores()
  })

  afterEach(() => {
    cleanup()
    server.resetHandlers()
  })

  afterAll(() => {
    server.close()
    delete process.env.API_URL
  })

  it('CommitSizeScatter_Commits_RendersOnePointPerCommit', () => {
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 1 }),
      row({ oid: hex('b'), additions: 2 }),
      row({ oid: hex('c'), additions: 3 }),
      row({ oid: hex('d'), additions: 4 }),
    ])

    expect(container.querySelectorAll('circle.scatter-point')).toHaveLength(4)
    expect(container.textContent).toContain('Lines added per commit')
    expect(container.textContent).toContain('Lines deleted per commit')
    expect(container.textContent).toContain('Additions = deletions')
  })

  it('CommitSizeScatter_Rendered_PointsSizedByChangedFilesWithPartialOpacity', () => {
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 5, changedFiles: 1 }),
      row({ oid: hex('b'), additions: 6, changedFiles: 16 }),
    ])

    // Points are painted largest first, so compare radii rather than DOM position.
    const radii = Array.from(container.querySelectorAll('circle.scatter-point')).map((c) => Number(c.getAttribute('r')))
    expect(Math.max(...radii)).toBeGreaterThan(Math.min(...radii))
    for (const circle of Array.from(container.querySelectorAll('circle.scatter-point'))) {
      expect(circle.getAttribute('fill-opacity')).toBe(String(POINT_OPACITY))
      expect(POINT_OPACITY).toBeLessThan(1)
    }
    expect(container.textContent).toContain('Bubble area grows with files changed')
  })

  it('CommitSizeScatter_PointFocused_ShowsTooltipWithCommitDetails', () => {
    const { container } = renderChart([row({ oid: hex('a'), author: null, date: null, additions: 1234, changedFiles: 3 })])

    act(() => {
      pointFor(container, hex('a'))!.focus()
    })

    const tip = tooltip()!
    expect(tip).toHaveTextContent('Commit aaaaaaa')
    expect(tip).toHaveTextContent('Author: Unknown')
    expect(tip).toHaveTextContent('Date: No date')
    expect(tip).toHaveTextContent('Additions: 1,234')
    expect(tip).toHaveTextContent('Changed files: 3')
    expect(container.querySelector('circle.scatter-active')).not.toBeNull()
  })

  it('CommitSizeScatter_PointHovered_ShowsTooltipAndHidesOnLeave', () => {
    const { container } = renderChart([row({ oid: hex('a') }), row({ oid: hex('b'), additions: 9 })])

    fireEvent.pointerOver(pointFor(container, hex('b'))!)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    fireEvent.pointerLeave(container.querySelector('svg')!)
    expect(tooltip()).toBeNull()
  })

  it('CommitSizeScatter_ValidRepo_PointLinksToCommitInNewTab', () => {
    const { container } = renderChart([row({ oid: hex('a') })])

    const link = container.querySelector('a.scatter-point-target')!
    expect(link).toHaveAttribute('href', `https://github.com/facebook/react/commit/${hex('a')}`)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('CommitSizeScatter_InvalidOid_RendersFocusablePointWithoutLink', () => {
    const { container } = renderChart([row({ oid: 'not-a-sha' })])

    const point = container.querySelector('[data-index]')!
    expect(point.tagName.toLowerCase()).toBe('g')
    expect(point).not.toHaveAttribute('href')
    expect(container.querySelector('a')).toBeNull()

    act(() => {
      (point as SVGElement).focus()
    })
    expect(tooltip()).toHaveTextContent('Commit not-a-s')
  })

  it('CommitSizeScatter_Keyboard_SingleTabStopAndArrowsMoveInAdditionsOrder', async () => {
    const user = userEvent.setup()
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 30 }),
      row({ oid: hex('b'), additions: 10 }),
      row({ oid: hex('c'), additions: 20 }),
    ])

    expect(container.querySelectorAll('[data-index][tabindex="0"]')).toHaveLength(1)

    // The Linear and Log toggle buttons come before the chart in tab order.
    const target = pointFor(container, hex('b'))
    for (let i = 0; i < 5 && document.activeElement !== target; i += 1) {
      await user.tab()
    }
    expect(document.activeElement).toBe(target)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(pointFor(container, hex('c')))
    expect(tooltip()).toHaveTextContent('Commit ccccccc')

    await user.keyboard('{End}')
    expect(document.activeElement).toBe(pointFor(container, hex('a')))

    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(pointFor(container, hex('b')))

    await user.keyboard('{Escape}')
    expect(tooltip()).toBeNull()
    expect(document.activeElement).toBe(pointFor(container, hex('b')))
    expect(container.querySelector('circle.scatter-active')).not.toBeNull()
  })

  it('CommitSizeScatter_LogScaleToggled_RedrawsWithDecadeTicks', async () => {
    const user = userEvent.setup()
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 0, deletions: 0 }),
      row({ oid: hex('b'), additions: 300, deletions: 10 }),
    ])

    await user.click(screen.getByRole('button', { name: 'Log' }))

    const ticks = Array.from(container.querySelectorAll('.axis--x .tick text')).map((t) => t.textContent)
    expect(ticks).toEqual(expect.arrayContaining(['1', '10', '100']))
    expect(container.querySelectorAll('circle.scatter-point')).toHaveLength(2)
    for (const circle of Array.from(container.querySelectorAll('circle'))) {
      expect(circle.getAttribute('cx')).not.toContain('NaN')
      expect(circle.getAttribute('cy')).not.toContain('NaN')
    }
  })

  it('CommitSizeScatter_ZeroAdditionsAndDeletions_DrawsPointAtOrigin', async () => {
    const user = userEvent.setup()
    const rows = [row({ oid: hex('a'), additions: 0, deletions: 0 }), row({ oid: hex('b'), additions: 10, deletions: 10 })]
    const { container } = renderChart(rows)
    // Fallback width 800 px: inner height is 500 - 24 - 48 = 428.
    const originCircle = () => container.querySelector('circle.scatter-point')!

    expect(originCircle().getAttribute('cx')).toBe('0')
    expect(originCircle().getAttribute('cy')).toBe('428')

    await user.click(screen.getByRole('button', { name: 'Log' }))
    expect(originCircle().getAttribute('cx')).toBe('0')
    expect(originCircle().getAttribute('cy')).toBe('428')
  })

  it('CommitSizeScatter_NoCommits_ShowsEmptyState', () => {
    const { container } = renderChart([])

    expect(screen.getByRole('status')).toHaveTextContent('No commits to display')
    expect(container.querySelector('.axis')).toBeNull()
    expect(container.querySelector('circle.scatter-point')).toBeNull()
  })

  it('CommitSizeScatter_AllRowsInvalid_ShowsNoValidCommitsMessageAndSkippedNote', () => {
    renderChart([row({ oid: hex('a'), additions: Number.NaN }), row({ oid: hex('b'), additions: Number.NaN })])

    expect(screen.getByText('No commits with valid size values to display.')).toBeInTheDocument()
    expect(screen.getByText('2 commits with missing size values are not shown.')).toBeInTheDocument()
  })

  it('CommitSizeScatter_HasNextPage_ShowsLatestNCommitsNote', () => {
    const rows = [row({ oid: hex('a') }), row({ oid: hex('b') }), row({ oid: hex('c') }), row({ oid: hex('d') })]
    const { unmount } = renderChart(rows, { hasNextPage: true })
    expect(screen.getByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    unmount()

    renderChart(rows, { hasNextPage: false })
    expect(screen.queryByText(/covers the latest/)).toBeNull()
  })

  it('CommitSizeScatter_Pending_ShowsSpinner', () => {
    const { container } = renderChart([], { status: Status.Pending })

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('.axis')).toBeNull()
  })

  it('CommitSizeScatter_HtmlInAuthor_RenderedAsText', () => {
    const { container } = renderChart([row({ oid: hex('a'), author: '<img src=x onerror=alert(1)>' })])

    act(() => {
      pointFor(container, hex('a'))!.focus()
    })

    expect(tooltip()).toHaveTextContent('Author: <img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
  })

  it('RepoCommits_ScatterRoute_FetchesAndRendersPoints', async () => {
    server.use(
      http.get(/\/api\/repo\//, () =>
        HttpResponse.json({
          commits: [
            row({ oid: hex('a'), additions: 1 }),
            row({ oid: hex('b'), additions: 2 }),
            row({ oid: hex('c'), additions: 3 }),
            row({ oid: hex('d'), additions: 4 }),
          ],
          hasNextPage: true,
        })),
    )

    const { container } = renderWithStores(<RepoCommits graphComponent={CommitSizeScatter} />, {
      repoInitialState: { status: Status.Idle, commits: [], error: null },
    })

    expect(await screen.findByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll('circle.scatter-point')).toHaveLength(4))
  })
})
