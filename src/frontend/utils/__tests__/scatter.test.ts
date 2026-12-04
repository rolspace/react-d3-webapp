import { describe, expect, it } from 'vitest'
import { CommitRow } from '../../types/commit.types'
import {
  drawOrder, keyboardOrder, pointAriaLabel, ScatterPoint, scatterTooltipContent, sizeLegendValues, toScatterPoints,
} from '../scatter'

const OID = 'abcdef1234567890abcdef1234567890abcdef12'

const row = (overrides: Partial<CommitRow> = {}): CommitRow => ({
  oid: OID,
  date: '2024-01-08T10:00:00Z',
  additions: 1234,
  deletions: 56,
  changedFiles: 7,
  author: 'octocat',
  ...overrides,
})

const point = (overrides: Partial<CommitRow> = {}): ScatterPoint => toScatterPoints([row(overrides)]).points[0]

describe('scatter utils', () => {
  it('toScatterPoints_ValidRows_MapsFieldsAndKeepsIndex', () => {
    const rows = [row(), row({ oid: 'b'.repeat(40), additions: 2 })]
    const { points, skippedCount } = toScatterPoints(rows)

    expect(points).toHaveLength(2)
    expect(points.map((p) => p.index)).toEqual([0, 1])
    expect(points[0].shortOid).toBe('abcdef1')
    expect(points[0].date).toEqual(new Date('2024-01-08T10:00:00Z'))
    expect(skippedCount).toBe(0)
  })

  it('toScatterPoints_NonNumericValues_SkipsAndCountsRows', () => {
    const bad = [
      row({ additions: Number.NaN }),
      row({ deletions: null as unknown as number }),
      row({ changedFiles: '3' as unknown as number }),
      row({ additions: Number.POSITIVE_INFINITY }),
      row({ deletions: -1 }),
    ]
    const { points, skippedCount } = toScatterPoints([...bad, row({ additions: 9 })])

    expect(points).toHaveLength(1)
    expect(points[0].index).toBe(5)
    expect(skippedCount).toBe(5)
  })

  it('toScatterPoints_NullOrBlankAuthorAndBadDate_UsesUnknownAndNull', () => {
    const { points } = toScatterPoints([
      row({ author: null, date: null }),
      row({ author: '  ', date: 'not a date' }),
    ])

    expect(points[0].author).toBe('Unknown')
    expect(points[1].author).toBe('Unknown')
    expect(points[0].date).toBeNull()
    expect(points[1].date).toBeNull()
  })

  it('scatterTooltipContent_FullPoint_FormatsAllFields', () => {
    const { title, rows } = scatterTooltipContent(point())

    expect(title).toBe('Commit abcdef1')
    expect(rows).toEqual([
      { label: 'Author', value: 'octocat' },
      { label: 'Date', value: 'Jan 8, 2024' },
      { label: 'Additions', value: '1,234' },
      { label: 'Deletions', value: '56' },
      { label: 'Changed files', value: '7' },
    ])
  })

  it('scatterTooltipContent_NullAuthorAndDate_ShowsUnknownAndNoDate', () => {
    const { rows } = scatterTooltipContent(point({ author: null, date: null }))

    expect(rows[0]).toEqual({ label: 'Author', value: 'Unknown' })
    expect(rows[1]).toEqual({ label: 'Date', value: 'No date' })
  })

  it('pointAriaLabel_Linked_IncludesDetailsAndNewTabHint', () => {
    const p = point()

    expect(pointAriaLabel(p, true)).toContain('Additions: 1,234')
    expect(pointAriaLabel(p, true).endsWith('Opens on GitHub in a new tab.')).toBe(true)
    expect(pointAriaLabel(p, false).endsWith('Opens on GitHub in a new tab.')).toBe(false)
  })

  it('keyboardOrder_Points_SortsByAdditionsThenDeletionsThenIndex', () => {
    const { points } = toScatterPoints([
      row({ additions: 5, deletions: 1 }),
      row({ additions: 1, deletions: 9 }),
      row({ additions: 5, deletions: 0 }),
      row({ additions: 1, deletions: 9 }),
    ])

    expect(keyboardOrder(points)).toEqual([1, 3, 2, 0])
  })

  it('drawOrder_Points_LargestBubblesFirst', () => {
    const { points } = toScatterPoints([1, 10, 4, 10].map((changedFiles) => row({ changedFiles })))

    expect(drawOrder(points)).toEqual([1, 3, 2, 0])
  })

  it('sizeLegendValues_MaxTwelve_ReturnsOneSixTwelve', () => {
    expect(sizeLegendValues(12)).toEqual([1, 6, 12])
    expect(sizeLegendValues(1)).toEqual([1])
    expect(sizeLegendValues(2)).toEqual([1, 2])
    expect(sizeLegendValues(0)).toEqual([])
  })
})
