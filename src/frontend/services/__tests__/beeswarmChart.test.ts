import * as d3 from 'd3'
import { afterEach, describe, expect, it } from 'vitest'
import { BeeswarmPoint } from '../../utils/beeswarm'
import {
  anchorFor, createBeeswarmLayout, DOT_RADII, MAX_INNER_HEIGHT, MIN_INNER_HEIGHT, NARROW_DOT_RADII,
  renderBeeswarmAxes,
} from '../beeswarmChart'
import { MIN_CHART_WIDTH } from '../chartScaffold'

const pointsOf = (values: number[]): BeeswarmPoint[] =>
  values.map((value, index) => ({
    index, oid: 'a'.repeat(40), shortOid: 'aaaaaaa', author: 'Unknown', date: null, value,
  }))

const logNormal = (n: number) => {
  const random = d3.randomLogNormal.source(d3.randomLcg(1))(3, 1.5)
  return d3.range(n).map(() => Math.round(random()))
}

describe('beeswarmChart', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('createBeeswarmLayout_NoPoints_ReturnsNull', () => {
    expect(createBeeswarmLayout([], 'linear', 800)).toBeNull()
  })

  it('createBeeswarmLayout_Linear_DomainFromZeroWithIntegerTicks', () => {
    const layout = createBeeswarmLayout(pointsOf([10, 300]), 'linear', 800)!

    expect(layout.domain[0]).toBe(0)
    expect(layout.domain[1]).toBeGreaterThanOrEqual(315)
    expect(layout.x(300)).toBeLessThan(layout.innerWidth)
    expect(layout.ticks.every(Number.isInteger)).toBe(true)
    expect(layout.positions).toHaveLength(2)
  })

  it('createBeeswarmLayout_AllZero_UsesUnitDomainAndOrigin', () => {
    const layout = createBeeswarmLayout(pointsOf([0, 0, 0]), 'linear', 800)!

    expect(layout.domain).toEqual([0, 1])
    expect(layout.positions.every((p) => p.x === 0)).toBe(true)
  })

  it('createBeeswarmLayout_LogScaleWithZeros_MapsZeroToOriginWithDecadeTicks', () => {
    const layout = createBeeswarmLayout(pointsOf([0, 1, 10, 300]), 'log', 800)!

    expect(layout.x(0)).toBe(0)
    expect(layout.positions.some((p) => Number.isNaN(p.x) || Number.isNaN(p.y))).toBe(false)
    expect(layout.ticks).toEqual([0, 1, 10, 100])
  })

  it('createBeeswarmLayout_FewPoints_UsesLargestRadiusAndMinHeight', () => {
    const layout = createBeeswarmLayout(pointsOf([1, 50, 100]), 'linear', 800)!

    expect(layout.radius).toBe(DOT_RADII[0])
    expect(layout.innerHeight).toBe(MIN_INNER_HEIGHT)
    expect(layout.crowded).toBe(false)
  })

  it('createBeeswarmLayout_DenseLinear_ShrinksRadiusThenGrowsAndFlagsCrowded', () => {
    const layout = createBeeswarmLayout(pointsOf(logNormal(1000)), 'linear', 800)!

    expect(layout.radius).toBe(DOT_RADII[DOT_RADII.length - 1])
    expect(layout.crowded).toBe(true)
    expect(layout.innerHeight).toBeGreaterThan(MAX_INNER_HEIGHT)
    for (const p of layout.positions) {
      expect(Math.abs(p.y) + layout.radius).toBeLessThanOrEqual(layout.innerHeight / 2)
    }
  })

  it('createBeeswarmLayout_NarrowWidth_UsesMinWidthAndNarrowRadii', () => {
    const at200 = createBeeswarmLayout(pointsOf([1, 2, 3]), 'log', 200)!
    const at360 = createBeeswarmLayout(pointsOf([1, 2, 3]), 'log', 360)!

    expect(at200.width).toBe(MIN_CHART_WIDTH)
    expect(NARROW_DOT_RADII).toContain(at200.radius)
    expect(NARROW_DOT_RADII).toContain(at360.radius)
  })

  it('createBeeswarmLayout_Values_ComputesMedianP90AndLargest', () => {
    const layout = createBeeswarmLayout(pointsOf(d3.range(1, 11)), 'linear', 800)!

    expect(layout.median).toBe(5.5)
    expect(layout.p90).toBeCloseTo(9.1)
    expect(layout.largestIndex).toBe(9)
  })

  it('renderBeeswarmAxes_Layout_DrawsAxisLabelAndReferenceLines', () => {
    document.body.innerHTML = '<svg><g></g></svg>'
    const g = document.querySelector('g')!
    const layout = createBeeswarmLayout(pointsOf(d3.range(1, 11)), 'linear', 800)!

    renderBeeswarmAxes(g, layout, 'Lines added per commit')

    expect(g.querySelector('.axis--x')).not.toBeNull()
    expect(g.querySelector('.axis-label--x')!.textContent).toBe('Lines added per commit')
    const lines = Array.from(g.querySelectorAll('line.beeswarm-ref'))
    expect(lines.map((l) => l.getAttribute('data-quantile'))).toEqual(['median', 'p90'])
    expect(Number(lines[0].getAttribute('x1'))).toBeCloseTo(layout.x(5.5))
    expect(Number(lines[1].getAttribute('x1'))).toBeCloseTo(layout.x(9.1))
    const labels = Array.from(g.querySelectorAll('text.beeswarm-ref-label')).map((t) => t.textContent)
    expect(labels).toEqual(['Median: 5.5', '90th percentile: 9.1'])
    expect(g.querySelector('.axis--y')).toBeNull()
  })

  it('anchorFor_Positions_StartMiddleEnd', () => {
    expect(anchorFor(10, 752)).toBe('start')
    expect(anchorFor(376, 752)).toBe('middle')
    expect(anchorFor(740, 752)).toBe('end')
  })

  it('createBeeswarmLayout_100Points_Under100ms', () => {
    const points = pointsOf(logNormal(100))
    for (const scale of ['linear', 'log'] as const) {
      const start = performance.now()
      createBeeswarmLayout(points, scale, 800)
      expect(performance.now() - start).toBeLessThan(100)
    }
  })

  it('createBeeswarmLayout_1000Points_Under500ms', () => {
    for (const values of [logNormal(1000), Array(1000).fill(7)]) {
      const points = pointsOf(values)
      const start = performance.now()
      createBeeswarmLayout(points, 'linear', 800)
      expect(performance.now() - start).toBeLessThan(500)
    }
  })
})
