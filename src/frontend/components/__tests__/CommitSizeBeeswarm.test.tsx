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
import CommitSizeBeeswarm from '../CommitSizeBeeswarm'

const server = setupServer()

const row = (overrides: Partial<CommitRow> & { oid: string }): CommitRow => ({
  date: '2024-01-08T10:00:00Z', additions: 1, deletions: 0, changedFiles: 1, author: 'octocat', ...overrides,
})
const hex = (c: string) => c.repeat(40)

const renderChart = (commits: CommitRow[], props: { hasNextPage?: boolean; status?: Status } = {}) =>
  render(
    <CommitSizeBeeswarm
      commits={commits}
      hasNextPage={props.hasNextPage ?? false}
      status={props.status ?? Status.Success}
    />,
  )

/** The focusable dot for a commit, found by the short oid in its accessible name. */
const dotFor = (container: HTMLElement, oid: string) =>
  Array.from(container.querySelectorAll<SVGElement>('[data-index]')).find((el) =>
    el.getAttribute('aria-label')?.startsWith(`Commit ${oid.slice(0, 7)}.`))

const circleFor = (container: HTMLElement, oid: string) => dotFor(container, oid)!.querySelector('circle')!

const tooltip = () => screen.queryByRole('tooltip')
const tickLabels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.axis--x .tick text')).map((t) => t.textContent)
const dots = (container: HTMLElement) => Array.from(container.querySelectorAll('circle.beeswarm-dot'))

describe('CommitSizeBeeswarm', () => {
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

  it('CommitSizeBeeswarm_Commits_RendersOneDotPerCommit', () => {
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 1 }),
      row({ oid: hex('b'), additions: 2 }),
      row({ oid: hex('c'), additions: 3 }),
      row({ oid: hex('d'), additions: 4 }),
    ])

    expect(dots(container)).toHaveLength(4)
    expect(container.querySelector('.axis-label--x')).toHaveTextContent('Lines changed per commit (additions + deletions)')
  })

  it('CommitSizeBeeswarm_MetricSwitched_RedrawsForMetric', async () => {
    const user = userEvent.setup()
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 10, deletions: 0, changedFiles: 1 }),
      row({ oid: hex('b'), additions: 0, deletions: 50, changedFiles: 2 }),
      row({ oid: hex('c'), additions: 5, deletions: 5, changedFiles: Number.NaN }),
    ])

    await user.click(screen.getByRole('button', { name: 'Changed files' }))
    expect(container.querySelector('.axis-label--x')).toHaveTextContent('Files changed per commit')
    expect(dots(container)).toHaveLength(2)
    expect(screen.getByText(/1 commit without a valid changed files value is not shown\./)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Deletions' }))
    expect(container.querySelector('.axis-label--x')).toHaveTextContent('Lines deleted per commit')
    expect(dots(container)).toHaveLength(3)
    expect(container.querySelector('text.beeswarm-largest-label')).toHaveTextContent('bbbbbbb')
  })

  it('CommitSizeBeeswarm_DotFocused_ShowsTooltipWithCommitDetails', () => {
    const { container } = renderChart([row({ oid: hex('a'), author: null, date: null, additions: 1234, deletions: 0 })])

    act(() => {
      dotFor(container, hex('a'))!.focus()
    })

    const tip = tooltip()!
    expect(tip).toHaveTextContent('Commit aaaaaaa')
    expect(tip).toHaveTextContent('Author: Unknown')
    expect(tip).toHaveTextContent('Date: No date')
    expect(tip).toHaveTextContent('Additions + deletions: 1,234 lines')
    expect(container.querySelector('circle.beeswarm-active')).not.toBeNull()
  })

  it('CommitSizeBeeswarm_DotHovered_ShowsTooltipAndHidesOnLeave', () => {
    const { container } = renderChart([row({ oid: hex('a') }), row({ oid: hex('b'), additions: 9 })])

    fireEvent.pointerOver(dotFor(container, hex('b'))!)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    fireEvent.pointerLeave(container.querySelector('svg')!)
    expect(tooltip()).toBeNull()
  })

  it('CommitSizeBeeswarm_ValidRepo_DotLinksToCommitInNewTab', () => {
    const { container } = renderChart([row({ oid: hex('a') })])

    const link = container.querySelector('a.beeswarm-dot-target')!
    expect(link).toHaveAttribute('href', `https://github.com/facebook/react/commit/${hex('a')}`)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('CommitSizeBeeswarm_InvalidOid_RendersFocusableDotWithoutLink', () => {
    const { container } = renderChart([row({ oid: 'not-a-sha' })])

    const dot = container.querySelector('[data-index]')!
    expect(dot.tagName.toLowerCase()).toBe('g')
    expect(dot).not.toHaveAttribute('href')
    expect(container.querySelector('a')).toBeNull()

    act(() => {
      (dot as SVGElement).focus()
    })
    expect(tooltip()).toHaveTextContent('Commit not-a-s')
  })

  it('CommitSizeBeeswarm_Keyboard_SingleTabStopAndArrowsMoveInValueOrder', async () => {
    const user = userEvent.setup()
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 30 }),
      row({ oid: hex('b'), additions: 10 }),
      row({ oid: hex('c'), additions: 20 }),
    ])

    expect(container.querySelectorAll('[data-index][tabindex="0"]')).toHaveLength(1)

    // The metric and scale toggle buttons come before the chart in tab order.
    const target = dotFor(container, hex('b'))
    for (let i = 0; i < 10 && document.activeElement !== target; i += 1) {
      await user.tab()
    }
    expect(document.activeElement).toBe(target)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(dotFor(container, hex('c')))
    expect(tooltip()).toHaveTextContent('Commit ccccccc')

    await user.keyboard('{End}')
    expect(document.activeElement).toBe(dotFor(container, hex('a')))

    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(dotFor(container, hex('b')))

    await user.keyboard('{Escape}')
    expect(tooltip()).toBeNull()
    expect(document.activeElement).toBe(dotFor(container, hex('b')))
    expect(container.querySelector('circle.beeswarm-active')).not.toBeNull()
  })

  it('CommitSizeBeeswarm_Rendered_DrawsMedianAndP90AndLabelsLargest', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ oid: hex(String.fromCharCode(97 + i)), additions: i + 1 }))
    const { container } = renderChart(rows)

    expect(container.textContent).toContain('Median: 5.5')
    expect(container.textContent).toContain('90th percentile: 9.1')
    expect(container.querySelector('text.beeswarm-largest-label')).toHaveTextContent('jjjjjjj')
    expect(dotFor(container, hex('j'))).toHaveAttribute('aria-label', expect.stringContaining('Largest commit.'))
  })

  it('CommitSizeBeeswarm_DefaultScale_IsLogWithDecadeTicksAndNoNaN', () => {
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 0 }),
      row({ oid: hex('b'), additions: 3 }),
      row({ oid: hex('c'), additions: 300 }),
    ])

    expect(screen.getByRole('button', { name: 'Log' })).toHaveAttribute('aria-pressed', 'true')
    expect(tickLabels(container)).toEqual(expect.arrayContaining(['1', '10', '100']))
    expect(dots(container)).toHaveLength(3)
    for (const circle of dots(container)) {
      expect(circle.getAttribute('cx')).not.toContain('NaN')
      expect(circle.getAttribute('cy')).not.toContain('NaN')
    }
    expect(circleFor(container, hex('a')).getAttribute('cx')).toBe('0')
  })

  it('CommitSizeBeeswarm_LinearScaleToggled_RedrawsWithLinearAxis', async () => {
    const user = userEvent.setup()
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 0 }),
      row({ oid: hex('b'), additions: 3 }),
      row({ oid: hex('c'), additions: 300 }),
    ])
    const logCx = Number(circleFor(container, hex('b')).getAttribute('cx'))

    await user.click(screen.getByRole('button', { name: 'Linear' }))

    expect(screen.getByRole('button', { name: 'Linear' })).toHaveAttribute('aria-pressed', 'true')
    const ticks = tickLabels(container)
    expect(ticks[0]).toBe('0')
    expect(ticks).not.toContain('1')
    expect(ticks).not.toContain('10')
    const numbers = ticks.map((t) => Number(t!.replace(/,/g, '')))
    const steps = new Set(numbers.slice(1).map((n, i) => n - numbers[i]))
    expect(steps.size).toBe(1)
    expect(dots(container)).toHaveLength(3)
    for (const circle of dots(container)) {
      expect(circle.getAttribute('cx')).not.toContain('NaN')
      expect(circle.getAttribute('cy')).not.toContain('NaN')
    }
    expect(Number(circleFor(container, hex('b')).getAttribute('cx'))).toBeLessThan(logCx)
  })

  it('CommitSizeBeeswarm_AllValuesEqual_StacksDotsAtOneX', () => {
    const { container } = renderChart(['a', 'b', 'c', 'd'].map((c) => row({ oid: hex(c), additions: 7 })))

    const circles = dots(container)
    expect(circles).toHaveLength(4)
    expect(new Set(circles.map((c) => c.getAttribute('cx'))).size).toBe(1)
    expect(new Set(circles.map((c) => c.getAttribute('cy'))).size).toBe(4)
  })

  it('CommitSizeBeeswarm_SingleCommit_RendersOneDot', () => {
    const { container } = renderChart([row({ oid: hex('a') })])

    expect(dots(container)).toHaveLength(1)
    expect(container.querySelectorAll('text.beeswarm-largest-label')).toHaveLength(1)
  })

  it('CommitSizeBeeswarm_NoCommits_ShowsEmptyState', () => {
    const { container } = renderChart([])

    expect(screen.getByRole('status')).toHaveTextContent('No commits to display')
    expect(container.querySelector('.axis')).toBeNull()
    expect(container.querySelector('circle.beeswarm-dot')).toBeNull()
  })

  it('CommitSizeBeeswarm_AllRowsInvalid_ShowsNoValidValueMessageAndSkippedNote', () => {
    renderChart([row({ oid: hex('a'), additions: Number.NaN }), row({ oid: hex('b'), additions: Number.NaN })])

    expect(screen.getByRole('status')).toHaveTextContent('No commits with a valid value for this metric.')
    expect(screen.getByText(/2 commits without a valid additions \+ deletions value are not shown\./)).toBeInTheDocument()
  })

  it('CommitSizeBeeswarm_HasNextPage_ShowsLatestNCommitsNote', () => {
    const rows = [row({ oid: hex('a') }), row({ oid: hex('b') }), row({ oid: hex('c') }), row({ oid: hex('d') })]
    const { unmount } = renderChart(rows, { hasNextPage: true })
    expect(screen.getByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    unmount()

    renderChart(rows, { hasNextPage: false })
    expect(screen.queryByText(/covers the latest/)).toBeNull()
  })

  it('CommitSizeBeeswarm_Pending_ShowsSpinner', () => {
    const { container } = renderChart([], { status: Status.Pending })

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('.axis')).toBeNull()
  })

  it('CommitSizeBeeswarm_HtmlInAuthor_RenderedAsText', () => {
    const { container } = renderChart([row({ oid: hex('a'), author: '<img src=x onerror=alert(1)>' })])

    act(() => {
      dotFor(container, hex('a'))!.focus()
    })

    expect(tooltip()).toHaveTextContent('Author: <img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
  })

  it('RepoCommits_BeeswarmRoute_FetchesAndRendersDots', async () => {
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

    const { container } = renderWithStores(<RepoCommits graphComponent={CommitSizeBeeswarm} />, {
      repoInitialState: { status: Status.Idle, commits: [], error: null },
    })

    expect(await screen.findByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll('circle.beeswarm-dot')).toHaveLength(4))
  })
})
