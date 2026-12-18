import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ComponentType } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import RepoCommits from '../../features/repo/RepoCommits'
import { CommitRow } from '../../types/commit.types'
import { RepoGraphProps } from '../../types/graph.types'
import { Status } from '../../types/state.types'
import {
  commitRow as row, hex, renderGraph, renderWithStores, repoHandler, resetStores, setupApiServer,
} from '../../utils/testUtils'

/**
 * Shared tests for charts that draw one focusable, linked mark per commit (the scatter and beeswarm plots).
 * Call inside the chart's `describe`; chart-specific tests go next to it, using the returned helpers.
 */
export interface CommitPointChartConfig {
  /** Component name, used as the test-name prefix, e.g. 'CommitSizeScatter'. */
  name: string
  /** What one mark is called in test names: 'Point' or 'Dot'. */
  noun: 'Point' | 'Dot'
  /** Route name in the RepoCommits integration test, e.g. 'Scatter'. */
  routeName: string
  /** Keyboard order in the test name: '...ArrowsMoveIn<order>Order'. */
  keyboardOrder: string
  Component: ComponentType<RepoGraphProps>
  /** The drawn mark, e.g. 'circle.scatter-point'. */
  markSelector: string
  /** The link around a mark, e.g. 'a.scatter-point-target'. */
  linkSelector: string
  /** The focus ring, e.g. 'circle.scatter-active'. */
  ringSelector: string
  /** Tooltip lines for a commit with additions 1234, deletions 0 and changedFiles 3. */
  focusedTooltipLines: string[]
}

type RenderProps = { hasNextPage?: boolean; status?: Status }
export type RenderChart = (commits: CommitRow[], props?: RenderProps) => ReturnType<typeof renderGraph>

/** The focusable mark for a commit, found by the short oid in its accessible name. */
export const markFor = (container: HTMLElement, oid: string) =>
  Array.from(container.querySelectorAll<SVGElement>('[data-index]')).find((el) =>
    el.getAttribute('aria-label')?.startsWith(`Commit ${oid.slice(0, 7)}.`))

export const tooltip = () => screen.queryByRole('tooltip')

/** Four valid commits with additions 1 to 4. */
const fourRows = () => ['a', 'b', 'c', 'd'].map((c, i) => row({ oid: hex(c), additions: i + 1 }))

export function describeCommitPointChart(config: CommitPointChartConfig) {
  const {
    name, noun, routeName, keyboardOrder, Component, markSelector, linkSelector, ringSelector, focusedTooltipLines,
  } = config
  const server = setupApiServer()
  const renderChart: RenderChart = (commits, props) => renderGraph(Component, commits, props)

  beforeEach(() => {
    resetStores()
  })

  afterEach(() => {
    cleanup()
  })

  it(`${name}_${noun}Focused_ShowsTooltipWithCommitDetails`, () => {
    const { container } = renderChart([
      row({ oid: hex('a'), author: null, date: null, additions: 1234, deletions: 0, changedFiles: 3 }),
    ])

    act(() => {
      markFor(container, hex('a'))!.focus()
    })

    const tip = tooltip()!
    expect(tip).toHaveTextContent('Commit aaaaaaa')
    expect(tip).toHaveTextContent('Author: Unknown')
    expect(tip).toHaveTextContent('Date: No date')
    for (const line of focusedTooltipLines) {
      expect(tip).toHaveTextContent(line)
    }
    expect(container.querySelector(ringSelector)).not.toBeNull()
  })

  it(`${name}_${noun}Hovered_ShowsTooltipAndHidesOnLeave`, () => {
    const { container } = renderChart([row({ oid: hex('a') }), row({ oid: hex('b'), additions: 9 })])

    fireEvent.pointerOver(markFor(container, hex('b'))!)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    fireEvent.pointerLeave(container.querySelector('svg')!)
    expect(tooltip()).toBeNull()
  })

  it(`${name}_ValidRepo_${noun}LinksToCommitInNewTab`, () => {
    const { container } = renderChart([row({ oid: hex('a') })])

    const link = container.querySelector(linkSelector)!
    expect(link).toHaveAttribute('href', `https://github.com/facebook/react/commit/${hex('a')}`)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it(`${name}_InvalidOid_RendersFocusable${noun}WithoutLink`, () => {
    const { container } = renderChart([row({ oid: 'not-a-sha' })])

    const mark = container.querySelector('[data-index]')!
    expect(mark.tagName.toLowerCase()).toBe('g')
    expect(mark).not.toHaveAttribute('href')
    expect(container.querySelector('a')).toBeNull()

    act(() => {
      (mark as SVGElement).focus()
    })
    expect(tooltip()).toHaveTextContent('Commit not-a-s')
  })

  it(`${name}_Keyboard_SingleTabStopAndArrowsMoveIn${keyboardOrder}Order`, async () => {
    const user = userEvent.setup()
    // Deletions are 0, so additions order is also value order for additions + deletions.
    const { container } = renderChart([
      row({ oid: hex('a'), additions: 30 }),
      row({ oid: hex('b'), additions: 10 }),
      row({ oid: hex('c'), additions: 20 }),
    ])

    expect(container.querySelectorAll('[data-index][tabindex="0"]')).toHaveLength(1)

    // The chart's toggle buttons come before the marks in tab order.
    const target = markFor(container, hex('b'))
    for (let i = 0; i < 10 && document.activeElement !== target; i += 1) {
      await user.tab()
    }
    expect(document.activeElement).toBe(target)
    expect(tooltip()).toHaveTextContent('Commit bbbbbbb')

    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(markFor(container, hex('c')))
    expect(tooltip()).toHaveTextContent('Commit ccccccc')

    await user.keyboard('{End}')
    expect(document.activeElement).toBe(markFor(container, hex('a')))

    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(markFor(container, hex('b')))

    await user.keyboard('{Escape}')
    expect(tooltip()).toBeNull()
    expect(document.activeElement).toBe(markFor(container, hex('b')))
    expect(container.querySelector(ringSelector)).not.toBeNull()
  })

  it(`${name}_NoCommits_ShowsEmptyState`, () => {
    const { container } = renderChart([])

    expect(screen.getByRole('status')).toHaveTextContent('No commits to display')
    expect(container.querySelector('.axis')).toBeNull()
    expect(container.querySelector(markSelector)).toBeNull()
  })

  it(`${name}_HasNextPage_ShowsLatestNCommitsNote`, () => {
    const rows = fourRows()
    const { unmount } = renderChart(rows, { hasNextPage: true })
    expect(screen.getByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    unmount()

    renderChart(rows, { hasNextPage: false })
    expect(screen.queryByText(/covers the latest/)).toBeNull()
  })

  it(`${name}_Pending_ShowsSpinner`, () => {
    const { container } = renderChart([], { status: Status.Pending })

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('.axis')).toBeNull()
  })

  it(`${name}_HtmlInAuthor_RenderedAsText`, () => {
    const { container } = renderChart([row({ oid: hex('a'), author: '<img src=x onerror=alert(1)>' })])

    act(() => {
      markFor(container, hex('a'))!.focus()
    })

    expect(tooltip()).toHaveTextContent('Author: <img src=x onerror=alert(1)>')
    expect(container.querySelector('img')).toBeNull()
  })

  it(`RepoCommits_${routeName}Route_FetchesAndRenders${noun}s`, async () => {
    server.use(repoHandler(fourRows(), true))

    const { container } = renderWithStores(<RepoCommits graphComponent={Component} />, {
      repoInitialState: { status: Status.Idle, commits: [], error: null },
    })

    expect(await screen.findByText('This plot covers the latest 4 commits only.')).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll(markSelector)).toHaveLength(4))
  })

  return { server, renderChart }
}
