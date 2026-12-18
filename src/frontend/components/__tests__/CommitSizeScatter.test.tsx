import '@testing-library/jest-dom/vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { POINT_OPACITY } from '../../services/scatterChart'
import { commitRow as row, hex } from '../../utils/testUtils'
import CommitSizeScatter from '../CommitSizeScatter'
import { describeCommitPointChart } from './commitPointChartContract'

describe('CommitSizeScatter', () => {
  const { renderChart } = describeCommitPointChart({
    name: 'CommitSizeScatter',
    noun: 'Point',
    routeName: 'Scatter',
    keyboardOrder: 'Additions',
    Component: CommitSizeScatter,
    markSelector: 'circle.scatter-point',
    linkSelector: 'a.scatter-point-target',
    ringSelector: 'circle.scatter-active',
    focusedTooltipLines: ['Additions: 1,234', 'Changed files: 3'],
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

  it('CommitSizeScatter_AllRowsInvalid_ShowsNoValidCommitsMessageAndSkippedNote', () => {
    renderChart([row({ oid: hex('a'), additions: Number.NaN }), row({ oid: hex('b'), additions: Number.NaN })])

    expect(screen.getByText('No commits with valid size values to display.')).toBeInTheDocument()
    expect(screen.getByText('2 commits with missing size values are not shown.')).toBeInTheDocument()
  })
})
