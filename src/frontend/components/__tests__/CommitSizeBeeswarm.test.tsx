import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { commitRow as row, hex } from '../../utils/testUtils'
import CommitSizeBeeswarm from '../CommitSizeBeeswarm'
import { describeCommitPointChart, markFor } from './commitPointChartContract'

const circleFor = (container: HTMLElement, oid: string) => markFor(container, oid)!.querySelector('circle')!

const tickLabels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.axis--x .tick text')).map((t) => t.textContent)
const dots = (container: HTMLElement) => Array.from(container.querySelectorAll('circle.beeswarm-dot'))

describe('CommitSizeBeeswarm', () => {
  const { renderChart } = describeCommitPointChart({
    name: 'CommitSizeBeeswarm',
    noun: 'Dot',
    routeName: 'Beeswarm',
    keyboardOrder: 'Value',
    Component: CommitSizeBeeswarm,
    markSelector: 'circle.beeswarm-dot',
    linkSelector: 'a.beeswarm-dot-target',
    ringSelector: 'circle.beeswarm-active',
    focusedTooltipLines: ['Additions + deletions: 1,234 lines'],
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

  it('CommitSizeBeeswarm_Rendered_DrawsMedianAndP90AndLabelsLargest', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ oid: hex(String.fromCharCode(97 + i)), additions: i + 1 }))
    const { container } = renderChart(rows)

    expect(container.textContent).toContain('Median: 5.5')
    expect(container.textContent).toContain('90th percentile: 9.1')
    expect(container.querySelector('text.beeswarm-largest-label')).toHaveTextContent('jjjjjjj')
    expect(markFor(container, hex('j'))).toHaveAttribute('aria-label', expect.stringContaining('Largest commit.'))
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

  it('CommitSizeBeeswarm_AllRowsInvalid_ShowsNoValidValueMessageAndSkippedNote', () => {
    renderChart([row({ oid: hex('a'), additions: Number.NaN }), row({ oid: hex('b'), additions: Number.NaN })])

    expect(screen.getByRole('status')).toHaveTextContent('No commits with a valid value for this metric.')
    expect(screen.getByText(/2 commits without a valid additions \+ deletions value are not shown\./)).toBeInTheDocument()
  })
})
