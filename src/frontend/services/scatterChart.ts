import * as d3 from 'd3'
import { BinScale, LOG_OFFSET } from '../utils/binning'
import { ScatterPoint } from '../utils/scatter'
import {
  chartHeightFor, ChartFrame, ChartMargins, createChartFrame, drawXAxis, drawYAxis,
  logTickValues, MIN_CHART_WIDTH, NARROW_BREAKPOINT,
} from './chartScaffold'

// Wider left margin than CHART_MARGINS so labels such as "12,000" fit.
export const SCATTER_MARGINS: ChartMargins = { top: 24, right: 24, bottom: 48, left: 64 }
export const MIN_RADIUS = 3
export const MAX_RADIUS = 18
export const NARROW_MAX_RADIUS = 12
export const POINT_COLOR = '#0969da' // 5.2:1 against white, same as the weekly bars
export const POINT_OPACITY = 0.55
export const DIAGONAL_LABEL = 'Additions = deletions'
/** Head-room above the largest value so its bubble is not drawn on the frame. */
export const DOMAIN_PADDING = 1.05
const MIN_TICK_SPACING = 60 // px

export interface ScatterLayout {
  width: number
  height: number
  innerWidth: number
  innerHeight: number
  margins: ChartMargins
  x: d3.ScaleContinuousNumeric<number, number>
  y: d3.ScaleContinuousNumeric<number, number>
  /** Square-root radius scale over changedFiles, clamped to [MIN_RADIUS, maxRadius]. */
  r: d3.ScalePower<number, number>
  /** Shared by both axes. Always starts at 0. */
  domain: [number, number]
  xTicks: number[]
  yTicks: number[]
  maxFiles: number
}

/** Integers below 1,000 with separators; SI suffix above ("12k") so labels fit at 360 px. */
export const formatCountTick = (v: number): string =>
  v >= 1000 ? d3.format('~s')(v) : d3.format(',')(v)

/** Pure. Returns null when there are no points. */
export function createScatterLayout(
  points: ReadonlyArray<ScatterPoint>,
  scale: BinScale,
  width: number,
): ScatterLayout | null {
  if (points.length === 0) {
    return null
  }
  const w = Math.max(MIN_CHART_WIDTH, width)
  const height = chartHeightFor(w)
  const margins = SCATTER_MARGINS
  const innerWidth = w - margins.left - margins.right
  const innerHeight = height - margins.top - margins.bottom

  const maxValue = d3.max(points, (p) => Math.max(p.additions, p.deletions)) ?? 0
  // All-zero data gets [0, 1]; anything else gets head-room. Starting at 0 keeps (0, 0) at the origin
  // and makes an all-equal dataset non-degenerate (Requirement 3.2, 3.3).
  const hi = maxValue === 0 ? 1 : maxValue * DOMAIN_PADDING

  const make = (range: [number, number]): d3.ScaleContinuousNumeric<number, number> =>
    scale === 'log'
      ? d3.scaleSymlog().constant(LOG_OFFSET).domain([0, hi]).range(range)
      : d3.scaleLinear().domain([0, hi]).range(range).nice()
  const x = make([0, innerWidth])
  const y = make([innerHeight, 0])
  const domain = x.domain() as [number, number]

  const ticksFor = (scaleFn: d3.ScaleContinuousNumeric<number, number>, length: number) =>
    scale === 'log'
      ? logTickValues(domain)
      : scaleFn.ticks(Math.max(2, Math.floor(length / MIN_TICK_SPACING))).filter(Number.isInteger)

  const maxFiles = d3.max(points, (p) => p.changedFiles) ?? 0
  const maxRadius = w < NARROW_BREAKPOINT ? NARROW_MAX_RADIUS : MAX_RADIUS
  const r = d3.scaleSqrt().domain([0, Math.max(1, maxFiles)]).range([MIN_RADIUS, maxRadius]).clamp(true)

  return {
    width: w,
    height,
    innerWidth,
    innerHeight,
    margins,
    x,
    y,
    r,
    domain,
    xTicks: ticksFor(x, innerWidth),
    yTicks: ticksFor(y, innerHeight),
    maxFiles,
  }
}

/** Draws the frame, axes, axis labels and the labelled additions = deletions diagonal. */
export function renderScatterAxes(
  container: SVGGElement,
  layout: ScatterLayout,
  labels: { x: string; y: string },
): ChartFrame {
  const frame = createChartFrame(container, { width: layout.width, height: layout.height, margins: layout.margins })
  const { x, y, domain: [lo, hi] } = layout

  drawXAxis(frame, d3.axisBottom<number>(x).tickValues(layout.xTicks).tickFormat(formatCountTick), labels.x)
  drawYAxis(frame, d3.axisLeft<number>(y).tickValues(layout.yTicks).tickFormat(formatCountTick), labels.y)

  // Shared domain, so the diagonal runs from the origin to the top-right corner.
  const diagonal = frame.root.append('g').attr('class', 'scatter-diagonal-group')
  diagonal.append('line').attr('class', 'scatter-diagonal')
    .attr('x1', x(lo)).attr('y1', y(lo)).attr('x2', x(hi)).attr('y2', y(hi))
    .attr('stroke', '#57606a').attr('stroke-dasharray', '4 4')
  diagonal.append('text').attr('class', 'scatter-diagonal-label')
    .attr('x', x(hi) - 4).attr('y', y(hi) + 14)
    .attr('text-anchor', 'end').style('font-size', '0.75rem').attr('fill', '#57606a')
    .text(DIAGONAL_LABEL)

  return frame
}
