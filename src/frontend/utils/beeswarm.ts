import * as d3 from 'd3'
import { CommitRow } from '../types/commit.types'
import { formatDate, isCount, NO_DATE, parseDate, TooltipContent } from './scatter'
import { shortOid, UNKNOWN_AUTHOR } from './summaryStats'

export type BeeswarmMetric = 'linesChanged' | 'additions' | 'deletions' | 'changedFiles'

interface MetricConfig {
  /** Toggle button text (matches EcdfCommitSize). */
  label: string
  /** Tooltip and reference-label name. */
  valueLabel: string
  /** Axis label, with units. */
  axisLabel: string
  unit: 'line' | 'file'
  /** Null when the row has no valid value for this metric. */
  value: (c: CommitRow) => number | null
}

const count = (v: unknown): number | null => (isCount(v) ? v : null)

export const BEESWARM_METRICS: Record<BeeswarmMetric, MetricConfig> = {
  linesChanged: {
    label: 'Adds + Deletes',
    valueLabel: 'Additions + deletions',
    axisLabel: 'Lines changed per commit (additions + deletions)',
    unit: 'line',
    value: (c) => {
      const a = count(c.additions)
      const d = count(c.deletions)
      return a === null || d === null ? null : a + d
    },
  },
  additions: {
    label: 'Additions',
    valueLabel: 'Additions',
    axisLabel: 'Lines added per commit',
    unit: 'line',
    value: (c) => count(c.additions),
  },
  deletions: {
    label: 'Deletions',
    valueLabel: 'Deletions',
    axisLabel: 'Lines deleted per commit',
    unit: 'line',
    value: (c) => count(c.deletions),
  },
  changedFiles: {
    label: 'Changed files',
    valueLabel: 'Changed files',
    axisLabel: 'Files changed per commit',
    unit: 'file',
    value: (c) => count(c.changedFiles),
  },
}

export const BEESWARM_METRIC_ORDER: BeeswarmMetric[] = ['linesChanged', 'additions', 'deletions', 'changedFiles']

export interface BeeswarmPoint {
  /** Position of the row in `commits`. Stable key and tie-breaker. */
  index: number
  oid: string
  shortOid: string
  /** UNKNOWN_AUTHOR when null or blank. */
  author: string
  date: Date | null
  /** The selected metric. Always a finite, non-negative number. */
  value: number
}

export interface BeeswarmData {
  points: BeeswarmPoint[]
  /** Rows with no valid value for the selected metric. */
  skippedCount: number
}

/** Never throws. A row is skipped only when the selected metric is invalid. */
export function toBeeswarmPoints(commits: ReadonlyArray<CommitRow>, metric: BeeswarmMetric): BeeswarmData {
  const { [metric]: { value } } = BEESWARM_METRICS
  const points: BeeswarmPoint[] = []
  let skippedCount = 0
  commits.forEach((c, index) => {
    const v = value(c)
    if (v === null) {
      skippedCount += 1
      return
    }
    points.push({
      index,
      oid: typeof c.oid === 'string' ? c.oid : '',
      shortOid: shortOid(c.oid),
      author: typeof c.author === 'string' && c.author.trim() !== '' ? c.author : UNKNOWN_AUTHOR,
      date: parseDate(c.date),
      value: v,
    })
  })
  return { points, skippedCount }
}

export interface BeeswarmPosition {
  /** Index into the input `values`. */
  index: number
  /** Exactly `x(values[index])`. */
  x: number
  /** Offset from the centre line, in px. Positive is down. */
  y: number
}

export interface BeeswarmOptions {
  radius: number
  /** Minimum gap between dot edges. Default 0. */
  padding?: number
}

/**
 * Pure, deterministic beeswarm layout. Dots keep their exact x and take the free y nearest the
 * centre line, so no two dots overlap (centre distance >= 2 * radius + padding).
 * Dots are placed in x order, with input index breaking ties. Values whose x is not finite are
 * left out, so the function never throws. Returns positions in input order.
 */
export function computeBeeswarm(
  values: ReadonlyArray<number>,
  x: (v: number) => number,
  { radius, padding = 0 }: BeeswarmOptions,
): BeeswarmPosition[] {
  const d = 2 * radius + padding
  const nodes: BeeswarmPosition[] = values
    .map((v, index) => ({ index, x: x(v), y: 0 }))
    .filter((n) => Number.isFinite(n.x))
    .sort((a, b) => a.x - b.x || a.index - b.index)

  const placed: BeeswarmPosition[] = [] // stays sorted by x, because nodes are visited in x order
  let start = 0 // first placed dot within `d` horizontally of the current one
  for (const n of nodes) {
    while (start < placed.length && n.x - placed[start].x >= d) {
      start += 1
    }
    const blocked: [number, number][] = []
    for (let j = start; j < placed.length; j += 1) {
      const { [j]: p } = placed
      const h = Math.sqrt(d * d - (n.x - p.x) ** 2)
      blocked.push([p.y - h, p.y + h])
    }
    n.y = nearestFreeY(blocked)
    placed.push(n)
  }
  return nodes.sort((a, b) => a.index - b.index)
}

/** The y nearest 0 outside every open interval. Ties go to the positive (lower) side. */
function nearestFreeY(blocked: [number, number][]): number {
  blocked.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [lo, hi] of blocked) {
    const { [merged.length - 1]: last } = merged
    if (last && lo <= last[1]) {
      last[1] = Math.max(last[1], hi)
    } else {
      merged.push([lo, hi])
    }
  }
  const hit = merged.find(([lo, hi]) => lo < 0 && hi > 0)
  if (!hit) {
    return 0
  }
  return hit[1] <= -hit[0] ? hit[1] : hit[0]
}

const formatCount = d3.format(',')
const plural = (n: number, unit: string) => `${formatCount(n)} ${unit}${n === 1 ? '' : 's'}`

export function beeswarmTooltipContent(p: BeeswarmPoint, metric: BeeswarmMetric): TooltipContent {
  const { [metric]: { valueLabel, unit } } = BEESWARM_METRICS
  return {
    title: `Commit ${p.shortOid}`,
    rows: [
      { label: 'Author', value: p.author },
      { label: 'Date', value: p.date ? formatDate(p.date) : NO_DATE },
      { label: valueLabel, value: plural(p.value, unit) },
    ],
  }
}

/** Accessible name for a dot. */
export function beeswarmAriaLabel(
  p: BeeswarmPoint,
  metric: BeeswarmMetric,
  opts: { linked: boolean; largest: boolean },
): string {
  const { title, rows } = beeswarmTooltipContent(p, metric)
  const details = rows.map((r) => `${r.label}: ${r.value}`).join(', ')
  const largest = opts.largest ? ' Largest commit.' : ''
  const linked = opts.linked ? ' Opens on GitHub in a new tab.' : ''
  return `${title}.${largest} ${details}.${linked}`
}

/** Point indices by value, then by original order. Keyboard order, left to right. */
export function valueOrder(points: ReadonlyArray<BeeswarmPoint>): number[] {
  return d3.range(points.length).sort((a, b) => points[a].value - points[b].value || points[a].index - points[b].index)
}

/** Index of the largest value (the earliest row wins ties), or null for no points. */
export function largestPointIndex(points: ReadonlyArray<BeeswarmPoint>): number | null {
  if (points.length === 0) {
    return null
  }
  return points.reduce((best, p, i) => (p.value > points[best].value ? i : best), 0)
}
