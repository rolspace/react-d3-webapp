import * as d3 from 'd3'
import { afterEach, describe, expect, it } from 'vitest'
import { CommitRow } from '../../types/commit.types'
import { toScatterPoints } from '../../utils/scatter'
import {
  createScatterLayout, DIAGONAL_LABEL, formatCountTick, MAX_RADIUS, MIN_RADIUS,
  NARROW_MAX_RADIUS, renderScatterAxes, SCATTER_MARGINS,
} from '../scatterChart'
import { MIN_CHART_WIDTH, NARROW_CHART_HEIGHT } from '../chartScaffold'

const row = (additions: number, deletions: number, changedFiles = 1): CommitRow => ({
  oid: 'a'.repeat(40), date: null, additions, deletions, changedFiles, author: null,
})
const pointsOf = (rows: CommitRow[]) => toScatterPoints(rows).points

describe('scatterChart', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('createScatterLayout_NoPoints_ReturnsNull', () => {
    expect(createScatterLayout([], 'linear', 800)).toBeNull()
  })

  it('createScatterLayout_Linear_SharesPaddedDomainFromZero', () => {
    const layout = createScatterLayout(pointsOf([row(10, 5), row(300, 40)]), 'linear', 800)!

    expect(layout.x.domain()).toEqual(layout.y.domain())
    expect(layout.domain[0]).toBe(0)
    expect(layout.domain[1]).toBeGreaterThanOrEqual(315)
    expect(layout.x(300)).toBeLessThan(layout.innerWidth)
    expect(layout.xTicks.every(Number.isInteger)).toBe(true)
  })

  it('createScatterLayout_AllValuesEqual_PadsDomainNonDegenerate', () => {
    const layout = createScatterLayout(pointsOf([row(7, 7, 2), row(7, 7, 2), row(7, 7, 2)]), 'linear', 800)!

    expect(layout.domain[1]).toBeGreaterThan(7)
    expect(layout.x(7)).toBeGreaterThan(0)
    expect(layout.x(7)).toBeLessThan(layout.innerWidth)
    expect(layout.y(7)).toBeGreaterThan(0)
    expect(layout.y(7)).toBeLessThan(layout.innerHeight)
  })

  it('createScatterLayout_AllZero_UsesUnitDomainAndOrigin', () => {
    const layout = createScatterLayout(pointsOf([row(0, 0)]), 'linear', 800)!

    expect(layout.domain).toEqual([0, 1])
    expect(layout.x(0)).toBe(0)
    expect(layout.y(0)).toBe(layout.innerHeight)
  })

  it('createScatterLayout_LogScaleWithZeros_MapsZeroToOriginWithoutNaN', () => {
    const layout = createScatterLayout(pointsOf([row(0, 0), row(1, 10), row(10, 1), row(300, 0)]), 'log', 800)!

    expect(layout.x(0)).toBe(0)
    expect(layout.y(0)).toBe(layout.innerHeight)
    expect(Number.isFinite(layout.x(10))).toBe(true)
    expect(layout.xTicks).toEqual([0, 1, 10, 100])
    expect(layout.yTicks).toEqual([0, 1, 10, 100])
  })

  it('createScatterLayout_RadiusScale_ClampsToMinAndMax', () => {
    const layout = createScatterLayout(pointsOf([row(1, 1, 0), row(1, 1, 1), row(1, 1, 4), row(1, 1, 16)]), 'linear', 800)!

    expect(layout.r(0)).toBe(MIN_RADIUS)
    expect(layout.r(16)).toBe(MAX_RADIUS)
    expect(layout.r(1000)).toBe(MAX_RADIUS)
    expect(layout.r(1)).toBeLessThan(layout.r(4))
    expect(layout.r(4)).toBeLessThan(layout.r(16))
    // Square-root scale: 4 files is a quarter of the way along the area scale, so half the radius growth of 16.
    expect(layout.r(4) - MIN_RADIUS).toBeCloseTo((layout.r(16) - MIN_RADIUS) / 2, 6)
  })

  it('createScatterLayout_NarrowWidth_UsesMinWidthNarrowHeightAndSmallerRadius', () => {
    const points = pointsOf([row(1, 1, 3)])
    const tiny = createScatterLayout(points, 'linear', 200)!
    const phone = createScatterLayout(points, 'linear', 360)!

    expect(tiny.width).toBe(MIN_CHART_WIDTH)
    expect(tiny.height).toBe(NARROW_CHART_HEIGHT)
    expect(phone.height).toBe(NARROW_CHART_HEIGHT)
    expect(phone.r(phone.maxFiles)).toBe(NARROW_MAX_RADIUS)
    expect(SCATTER_MARGINS.left).toBeGreaterThan(0)
  })

  it('formatCountTick_Values_UsesSeparatorsAndSiAbove1000', () => {
    expect(formatCountTick(0)).toBe('0')
    expect(formatCountTick(950)).toBe('950')
    expect(formatCountTick(12000)).toBe('12k')
  })

  it('renderScatterAxes_Layout_DrawsAxesLabelsAndLabelledDiagonal', () => {
    const svg = d3.select(document.body).append('svg').node() as SVGSVGElement
    const g = d3.select(svg).append('g').node() as SVGGElement
    const layout = createScatterLayout(pointsOf([row(10, 5), row(300, 40)]), 'linear', 800)!

    renderScatterAxes(g, layout, { x: 'Added', y: 'Deleted' })

    expect(g.querySelector('.axis--x')).not.toBeNull()
    expect(g.querySelector('.axis--y')).not.toBeNull()
    expect(g.textContent).toContain('Added')
    expect(g.textContent).toContain('Deleted')
    const line = g.querySelector('line.scatter-diagonal')!
    expect(line.getAttribute('x1')).toBe(String(layout.x(0)))
    expect(line.getAttribute('y1')).toBe(String(layout.y(0)))
    expect(line.getAttribute('x2')).toBe(String(layout.x(layout.domain[1])))
    expect(g.querySelector('text.scatter-diagonal-label')?.textContent).toBe(DIAGONAL_LABEL)
  })

  it('createScatterLayout_1000Points_LayoutAndAxesUnder50ms', () => {
    const rows = Array.from({ length: 1000 }, (_, i) =>
      row(Math.floor(Math.random() * 5000), Math.floor(Math.random() * 2000), (i % 30) + 1))
    const svg = d3.select(document.body).append('svg').node() as SVGSVGElement
    const g = d3.select(svg).append('g').node() as SVGGElement

    const start = performance.now()
    const layout = createScatterLayout(pointsOf(rows), 'linear', 800)!
    renderScatterAxes(g, layout, { x: 'x', y: 'y' })
    expect(performance.now() - start).toBeLessThan(50)
  })
})
