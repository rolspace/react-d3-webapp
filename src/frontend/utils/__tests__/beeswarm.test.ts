import * as d3 from 'd3'
import { describe, expect, it } from 'vitest'
import { CommitRow } from '../../types/commit.types'
import {
  beeswarmAriaLabel, BeeswarmPoint, BeeswarmPosition, beeswarmTooltipContent, computeBeeswarm,
  largestPointIndex, toBeeswarmPoints, valueOrder,
} from '../beeswarm'

const noOverlap = (positions: BeeswarmPosition[], d: number) => {
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = i + 1; j < positions.length; j += 1) {
      const dist = Math.hypot(positions[i].x - positions[j].x, positions[i].y - positions[j].y)
      expect(dist).toBeGreaterThanOrEqual(d - 1e-6)
    }
  }
}

const logNormalValues = (n: number) => {
  const random = d3.randomLogNormal.source(d3.randomLcg(1))(3, 1.5)
  return d3.range(n).map(() => Math.round(random()))
}

const row = (overrides: Partial<CommitRow> = {}): CommitRow => ({
  oid: 'abcdef1234567890abcdef1234567890abcdef12',
  date: '2024-01-08T10:00:00Z',
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  author: 'octocat',
  ...overrides,
})

const point = (overrides: Partial<BeeswarmPoint> = {}): BeeswarmPoint => ({
  index: 0,
  oid: 'abcdef1234567890abcdef1234567890abcdef12',
  shortOid: 'abcdef1',
  author: 'octocat',
  date: new Date(Date.UTC(2024, 0, 8)),
  value: 1234,
  ...overrides,
})

const valuesOf = (values: number[]) => values.map((value, index) => point({ index, value }))

describe('beeswarm', () => {
  describe('computeBeeswarm', () => {
    it('computeBeeswarm_DenseValues_NoTwoDotsOverlap', () => {
      const values = logNormalValues(500)
      const x = d3.scaleLinear().domain([0, d3.max(values)!]).range([0, 752])

      const positions = computeBeeswarm(values, x, { radius: 4, padding: 1 })

      expect(positions).toHaveLength(500)
      noOverlap(positions, 9)
      positions.forEach((p, i) => {
        expect(p.index).toBe(i)
        expect(p.x).toBe(x(values[i]))
      })
    })

    it('computeBeeswarm_SameInput_ReturnsIdenticalOutput', () => {
      const values = logNormalValues(500)
      const x = d3.scaleLinear().domain([0, d3.max(values)!]).range([0, 752])

      expect(computeBeeswarm(values, x, { radius: 4, padding: 1 }))
        .toEqual(computeBeeswarm(values, x, { radius: 4, padding: 1 }))
    })

    it('computeBeeswarm_AllValuesEqual_StacksVerticallyAtOneX', () => {
      const x = d3.scaleLinear().domain([0, 10]).range([0, 752])

      const positions = computeBeeswarm([7, 7, 7, 7, 7], x, { radius: 4, padding: 1 })

      expect(new Set(positions.map((p) => p.x)).size).toBe(1)
      const expected = [0, 9, -9, 18, -18]
      positions.forEach((p, i) => expect(p.y).toBeCloseTo(expected[i]))
      noOverlap(positions, 9)
    })

    it('computeBeeswarm_SingleValue_ReturnsOneDotOnCentreLine', () => {
      const x = d3.scaleLinear().domain([0, 100]).range([0, 752])

      expect(computeBeeswarm([42], x, { radius: 4 })).toEqual([{ index: 0, x: x(42), y: 0 }])
    })

    it('computeBeeswarm_EmptyInput_ReturnsEmptyArray', () => {
      expect(computeBeeswarm([], d3.scaleLinear(), { radius: 4 })).toEqual([])
    })

    it('computeBeeswarm_LogScale_PositionsMatchSymlogScale', () => {
      const values = [0, 0, 1, 10, 100]
      const x = d3.scaleSymlog().constant(1).domain([0, 105]).range([0, 752])

      const positions = computeBeeswarm(values, x, { radius: 4, padding: 1 })

      positions.forEach((p, i) => expect(p.x).toBe(x(values[i])))
      expect(positions[0]).toMatchObject({ x: 0, y: 0 })
      expect(positions[1].x).toBe(0)
      expect(positions[1].y).toBeCloseTo(9)
      expect(positions[3].y).toBe(0)
      expect(positions[4].y).toBe(0)
      noOverlap(positions, 9)
    })

    it('computeBeeswarm_NonFiniteScaleOutput_SkipsWithoutThrowing', () => {
      const x = d3.scaleLinear().domain([0, 10]).range([0, 752])

      const positions = computeBeeswarm([1, Number.NaN, 3], x, { radius: 4 })

      expect(positions.map((p) => p.index)).toEqual([0, 2])
    })
  })

  describe('toBeeswarmPoints', () => {
    it('toBeeswarmPoints_LinesChanged_SumsAdditionsAndDeletions', () => {
      const { points, skippedCount } = toBeeswarmPoints([row({ additions: 10, deletions: 5 })], 'linesChanged')

      expect(points[0].value).toBe(15)
      expect(skippedCount).toBe(0)
    })

    it('toBeeswarmPoints_InvalidOtherMetric_KeepsRowForSelectedMetric', () => {
      const rows = [row({ additions: 3, changedFiles: Number.NaN })]

      expect(toBeeswarmPoints(rows, 'additions')).toMatchObject({ points: [{ value: 3 }], skippedCount: 0 })
      expect(toBeeswarmPoints(rows, 'changedFiles')).toEqual({ points: [], skippedCount: 1 })
    })

    it('toBeeswarmPoints_NonNumericValues_SkipsAndCountsRows', () => {
      const rows = [
        row({ additions: null as unknown as number }),
        row({ additions: '3' as unknown as number }),
        row({ additions: Number.POSITIVE_INFINITY }),
        row({ additions: -1 }),
        row({ additions: 8 }),
      ]

      const { points, skippedCount } = toBeeswarmPoints(rows, 'additions')

      expect(points).toHaveLength(1)
      expect(points[0]).toMatchObject({ index: 4, value: 8 })
      expect(skippedCount).toBe(4)
    })

    it('toBeeswarmPoints_NullAuthorAndBadDate_UsesUnknownAndNull', () => {
      const rows = [
        row({ author: null, date: null }),
        row({ author: '  ', date: 'nope' }),
      ]

      for (const p of toBeeswarmPoints(rows, 'additions').points) {
        expect(p.author).toBe('Unknown')
        expect(p.date).toBeNull()
      }
    })
  })

  describe('beeswarmTooltipContent', () => {
    it('beeswarmTooltipContent_FullPoint_FormatsAuthorDateAndMetricValue', () => {
      expect(beeswarmTooltipContent(point(), 'additions')).toEqual({
        title: 'Commit abcdef1',
        rows: [
          { label: 'Author', value: 'octocat' },
          { label: 'Date', value: 'Jan 8, 2024' },
          { label: 'Additions', value: '1,234 lines' },
        ],
      })
      expect(beeswarmTooltipContent(point({ value: 1 }), 'changedFiles').rows[2])
        .toEqual({ label: 'Changed files', value: '1 file' })
    })

    it('beeswarmTooltipContent_NullAuthorAndDate_ShowsUnknownAndNoDate', () => {
      const { rows } = beeswarmTooltipContent(point({ author: 'Unknown', date: null }), 'linesChanged')

      expect(rows[0]).toEqual({ label: 'Author', value: 'Unknown' })
      expect(rows[1]).toEqual({ label: 'Date', value: 'No date' })
    })
  })

  it('beeswarmAriaLabel_LargestLinked_IncludesLargestAndNewTabHint', () => {
    const full = beeswarmAriaLabel(point(), 'additions', { linked: true, largest: true })
    expect(full).toContain('Largest commit.')
    expect(full.endsWith('Opens on GitHub in a new tab.')).toBe(true)

    const plain = beeswarmAriaLabel(point(), 'additions', { linked: false, largest: false })
    expect(plain).not.toContain('Largest commit.')
    expect(plain).not.toContain('Opens on GitHub')
  })

  it('valueOrder_Points_SortsByValueThenIndex', () => {
    expect(valueOrder(valuesOf([5, 1, 5, 0]))).toEqual([3, 1, 0, 2])
  })

  it('largestPointIndex_TiedMax_ReturnsEarliest', () => {
    expect(largestPointIndex(valuesOf([3, 9, 9]))).toBe(1)
    expect(largestPointIndex([])).toBeNull()
  })
})
