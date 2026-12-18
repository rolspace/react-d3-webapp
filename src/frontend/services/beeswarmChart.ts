import * as d3 from 'd3'
import { BeeswarmPoint, BeeswarmPosition, computeBeeswarm, largestPointIndex } from '../utils/beeswarm'
import { BinScale, LOG_OFFSET } from '../utils/binning'
import { computeQuantiles } from '../utils/summaryStats'
import {
  ChartFrame, ChartMargins, createChartFrame, drawXAxis, formatCountTick,
  logTickValues, MIN_CHART_WIDTH, NARROW_BREAKPOINT,
} from './chartScaffold'

// The top margin holds two rows of reference labels.
export const BEESWARM_MARGINS: ChartMargins = { top: 44, right: 24, bottom: 48, left: 24 }
export const DOT_RADII = [4, 3, 2]
export const NARROW_DOT_RADII = [3, 2, 1.5]
export const DOT_PADDING = 1
export const MIN_INNER_HEIGHT = 80
export const MAX_INNER_HEIGHT = 360
export const NARROW_MAX_INNER_HEIGHT = 240
export const DOT_COLOR = '#0969da' // same as the scatter points; 5.2:1 against white
export const REF_COLOR = '#57606a'
/** Head-room above the largest value so its dot is not drawn on the frame. */
export const DOMAIN_PADDING = 1.05
const MIN_TICK_SPACING = 60 // px
const EDGE_ANCHOR_ZONE = 40 // px
const formatValue = d3.format(',.1~f') // quantiles can be fractional: 9.1, 1,234.5

export interface BeeswarmLayout {
  width: number
  height: number
  innerWidth: number
  innerHeight: number
  margins: ChartMargins
  x: d3.ScaleContinuousNumeric<number, number>
  domain: [number, number]
  ticks: number[]
  radius: number
  /** Aligned with `points`. y is relative to `centreY`. */
  positions: BeeswarmPosition[]
  /** y of the centre line within the inner plot area. */
  centreY: number
  /** True when the swarm did not fit the maximum inner height even at the smallest radius. */
  crowded: boolean
  median: number | null
  p90: number | null
  largestIndex: number | null
}

/** Pure. Returns null when there are no points. */
export function createBeeswarmLayout(
  points: ReadonlyArray<BeeswarmPoint>,
  scale: BinScale,
  width: number,
): BeeswarmLayout | null {
  if (points.length === 0) {
    return null
  }
  const w = Math.max(MIN_CHART_WIDTH, width)
  const narrow = w < NARROW_BREAKPOINT
  const margins = BEESWARM_MARGINS
  const innerWidth = w - margins.left - margins.right
  const values = points.map((p) => p.value)

  // Same domain rules as the scatter plot: start at 0, 5% head-room, [0, 1] when all zero.
  const maxValue = d3.max(values) ?? 0
  const hi = maxValue === 0 ? 1 : maxValue * DOMAIN_PADDING
  // prettier-ignore
  const x: d3.ScaleContinuousNumeric<number, number> = scale === 'log'
    ? d3.scaleSymlog().constant(LOG_OFFSET).domain([0, hi]).range([0, innerWidth])
    : d3.scaleLinear().domain([0, hi]).range([0, innerWidth]).nice()
  const domain = x.domain() as [number, number]
  // prettier-ignore
  const ticks = scale === 'log'
    ? logTickValues(domain)
    : x.ticks(Math.max(2, Math.floor(innerWidth / MIN_TICK_SPACING))).filter(Number.isInteger)

  // Largest radius whose swarm fits; otherwise the smallest radius, and the chart grows.
  const maxInner = narrow ? NARROW_MAX_INNER_HEIGHT : MAX_INNER_HEIGHT
  let fit: { radius: number; positions: BeeswarmPosition[]; extent: number } | null = null
  for (const radius of narrow ? NARROW_DOT_RADII : DOT_RADII) {
    const positions = computeBeeswarm(values, x, { radius, padding: DOT_PADDING })
    const extent = 2 * ((d3.max(positions, (p) => Math.abs(p.y)) ?? 0) + radius + DOT_PADDING)
    fit = { radius, positions, extent }
    if (extent <= maxInner) {
      break
    }
  }
  // The radii lists are non-empty, so `fit` is always set.
  const { radius, positions, extent } = fit!
  const innerHeight = Math.max(MIN_INNER_HEIGHT, Math.ceil(extent))
  const { median, p90 } = computeQuantiles(values)

  return {
    width: w,
    height: margins.top + innerHeight + margins.bottom,
    innerWidth,
    innerHeight,
    margins,
    x,
    domain,
    ticks,
    radius,
    positions,
    centreY: innerHeight / 2,
    crowded: extent > maxInner,
    median,
    p90,
    largestIndex: largestPointIndex(points),
  }
}

/** 'start' near the left edge, 'end' near the right, otherwise 'middle', so labels stay inside at 360 px. */
export const anchorFor = (px: number, innerWidth: number): 'start' | 'middle' | 'end' => {
  if (px < EDGE_ANCHOR_ZONE) {
    return 'start'
  }
  return px > innerWidth - EDGE_ANCHOR_ZONE ? 'end' : 'middle'
}

/** Draws the frame, the x axis and its label, and the labelled median and p90 lines. */
export function renderBeeswarmAxes(container: SVGGElement, layout: BeeswarmLayout, xLabel: string): ChartFrame {
  const frame = createChartFrame(container, { width: layout.width, height: layout.height, margins: layout.margins })
  drawXAxis(frame, d3.axisBottom<number>(layout.x).tickValues(layout.ticks).tickFormat(formatCountTick), xLabel)

  const refs = frame.root.append('g').attr('class', 'beeswarm-refs')
  const quantiles = [
    { key: 'median', label: 'Median', value: layout.median, labelY: -24 },
    { key: 'p90', label: '90th percentile', value: layout.p90, labelY: -8 },
  ]
  quantiles.forEach(({ key, label, value, labelY }) => {
    if (value === null) {
      return
    }
    const px = layout.x(value)
    refs.append('line')
      .attr('class', 'beeswarm-ref')
      .attr('data-quantile', key)
      .attr('x1', px).attr('x2', px)
      .attr('y1', 0).attr('y2', layout.innerHeight)
      .attr('stroke', REF_COLOR)
      .attr('stroke-dasharray', '2 3')
    refs.append('text')
      .attr('class', 'beeswarm-ref-label')
      .attr('data-quantile', key)
      .attr('x', px)
      .attr('y', labelY)
      .attr('text-anchor', anchorFor(px, layout.innerWidth))
      .style('font-size', '0.75rem')
      .attr('fill', REF_COLOR)
      .text(`${label}: ${formatValue(value)}`)
  })
  return frame
}
