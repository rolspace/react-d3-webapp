# Plan: Commit Size Beeswarm Plot

## Context

After features 005–010, `repoStore` holds the raw `commits: CommitRow[]` (`oid`, `date`, `additions`, `deletions`, `changedFiles`, `author`) and `hasNextPage`, and each graph route renders `GraphPage(RepoCommits, Component)` with `RepoGraphProps` (`commits`, `hasNextPage`, `status`). The histograms, the ECDF (`EcdfCommitSize`) and the summary panel (`CommitSummaryStats`) all aggregate commit sizes, so the few very large commits are hidden inside a bin or a curve. The scatter plot (`CommitSizeScatter`) shows individual commits, but in two dimensions and with overlapping bubbles.

This plan implements `docs/features/011-commit-size-beeswarm-plot/requirements.md`. It adds a route, `/graphs/repo-commit-beeswarm`, and a home-page card for a one-dimensional beeswarm plot: one dot per commit, placed on a horizontal axis by the selected metric (additions, deletions, changed files or additions + deletions) and moved up or down so that no dots overlap. The plot has a linear/log toggle, median and 90th-percentile reference lines, a direct label on the largest commit, tooltips on hover and focus, and a link from every dot to the commit on GitHub. The dot layout is a pure, deterministic function in `utils/`. D3 draws the axis and reference lines, and React draws the dots as real links, following the pattern `CommitSizeScatter` already uses. No backend change is needed.

`ARCHITECTURE.md` does not exist in this repository. The plan was checked against the architecture section of `AGENTS.md`. The feature is frontend-only, follows the existing graph-page pattern, and uses Zustand, Material-UI and D3, with pure utilities under `utils/` and chart layout and rendering under `services/`.

---

## Options Considered

### Collision layout

Each option was measured in Node with `d3@7.9` on log-normal commit sizes (μ = 3, σ = 1.5), using 4 px dots, 1 px padding and a 752 px plot width.

#### Option A: `d3.forceSimulation` + `forceCollide` on its own (the technique originally named in Requirement 1.2)

`forceX(value).strength(1)`, `forceY(0)`, `forceCollide(r + padding/2)`, with the seed set by `randomSource(d3.randomLcg(seed))`. The simulation is stopped and ticked to completion.

**Pros**: Uses the technique the requirements name. The swarm looks organic.
**Cons**: It does not guarantee that no dots overlap. After 120–300 ticks there were 81 overlapping pairs at 100 commits and 2,100–4,700 at 1,000 commits, with up to 9 px of overlap. The dots also drift sideways from their true value (by up to 47 px), so x no longer encodes the value exactly. Equal values form a round blob instead of a vertical stack, which fails Requirement 3.2. Pinning x with `fx` fixes the drift but stops collisions from converging, because pushes along x are discarded. The simulation took 15–27 ms for 100 dots and 440–870 ms for 1,000 dots.

#### Option B: Force simulation followed by a deterministic overlap-removal pass

This runs Option A and then a sweep that puts every dot back at its exact x and moves it to the nearest free y.

**Pros**: Still uses `forceSimulation` and `forceCollide`, and the result is guaranteed to have no overlaps.
**Cons**: The second pass is a complete beeswarm algorithm by itself, so the simulation only supplies starting y values. It costs the simulation time plus the pass: 1–1.5 s for 1,000 dense commits, and 2.4 s for 1,000 equal values.

#### Option C: A deterministic sweep with no force simulation

Dots are sorted by x. For each dot, every already-placed dot within one diameter horizontally blocks an interval of y values. The dot takes the free y nearest the centre line, and the gap edge below wins a tie.

**Pros**: No two dots overlap, by construction (every unit test checks this). x is exactly `scale(value)`. Equal values stack vertically, giving 0, +d, −d, +2d, −2d, …, which meets Requirement 3.2. The result is deterministic without a seed. It took 0.1–0.4 ms for 100 dots, 2–6 ms for 1,000 dots on a log scale, and 40–75 ms in the worst case (1,000 dense or equal values on a linear scale).
**Cons**: It does not use `d3.forceSimulation`, which the original Requirement 1.2 named, and the swarm is a little less organic.

**Chosen**: Option C. The original Requirement 1.2 named a technique, but the outcomes it asked for ("no two dots overlap", Requirement 3.2's vertical stack, and the performance NFR) are only met reliably by C. The requirements owner approved this on 2026-12-16, and Requirement 1.2 now names a deterministic collision-avoiding layout. A follow-up benchmark checked whether a log scale alone would make Option A viable. On a log scale, 100 commits had no overlaps in 24 ms, but 1,000 commits still had 600–1,600 overlapping pairs and took 0.7–2.7 s. Tied values, such as changed files, still drifted up to 46 px. Option C is therefore used with the log scale as the default.

### Dense data on a linear scale

On a linear scale, skewed data puts most commits within a few pixels of zero. At 1,000 commits and 4 px dots, the swarm needs about 5,700 px of height. The layout tries a short list of dot radii (4 → 3 → 2 px, or 3 → 2 → 1.5 px on narrow screens) and keeps the largest radius whose swarm fits in a maximum plot height. If even the smallest radius does not fit, the chart grows taller rather than letting dots overlap, and the component suggests switching to Log. Overlaps are never allowed, because no overlap is a hard requirement. Each attempt costs at most about 75 ms.

---

## Files to Create

| File | Purpose |
|---|---|
| `src/frontend/utils/beeswarm.ts` | Pure, DOM-free code. Metric definitions (`BeeswarmMetric`, `BEESWARM_METRICS`); `toBeeswarmPoints` (validates each row for the selected metric, normalizes author and date, and counts skipped rows); `computeBeeswarm`, the collision layout that takes values and a scale and returns dot coordinates; `beeswarmTooltipContent`; `beeswarmAriaLabel`; `valueOrder`; `largestPointIndex`. |
| `src/frontend/utils/__tests__/beeswarm.test.ts` | Unit tests for the layout (no overlap, deterministic, all-equal, single value, empty, log scale, non-finite) and the data-shaping functions. |
| `src/frontend/services/beeswarmChart.ts` | `createBeeswarmLayout`, which is pure: x scale (linear or symlog), ticks, radius fitting, positions, height, quantiles and the largest commit. `renderBeeswarmAxes` uses D3 to draw the frame, the x axis with its label, and the labelled median and 90th-percentile lines. Exports the dot size, color and limit constants. |
| `src/frontend/services/__tests__/beeswarmChart.test.ts` | Tests for the domain, ticks, radius fitting, height, quantiles and renderer, plus the 100-dot and 1,000-dot time budgets. |
| `src/frontend/components/CommitSizeBeeswarm.tsx` | The route's graph component (`RepoGraphProps`). It renders the metric toggle, the scale toggle, a description, the coverage, skipped and crowded notes, the chart (D3 axis with React dots as links), the largest-commit label, the focus ring and the tooltip. |
| `src/frontend/components/__tests__/CommitSizeBeeswarm.test.tsx` | Component tests and an integration test through `RepoCommits` with MSW. |

---

## Files to Modify

| File | Change |
|---|---|
| `src/frontend/services/chartScaffold.ts` | Move `formatCountTick` here from `scatterChart.ts`, so the beeswarm chart does not import from a sibling chart. This follows the precedent set in feature 010 for `logTickValues`. No behavior change. |
| `src/frontend/services/scatterChart.ts` | Import `formatCountTick` from `./chartScaffold` and re-export it, so existing imports and `scatterChart.test.ts` keep working unchanged. |
| `src/frontend/utils/scatter.ts` | Export the existing private helpers `isCount`, `parseDate` and `formatDate` so `beeswarm.ts` reuses the same validation and date formatting. No behavior change. |
| `src/frontend/components/AppRouter.tsx` | Add `CommitBeeswarm = GraphPage(RepoCommits, CommitSizeBeeswarm)` and a `/graphs/repo-commit-beeswarm` route wrapped in `RequireAuth`. |
| `src/frontend/components/__tests__/AppRouter.test.tsx` | Add a test that the new route renders the plot for an authenticated user. |
| `src/frontend/pages/homeCards.ts` | Add a sixth card: `{ id: 'commit-beeswarm', title: 'Commit Size Beeswarm', to: '/graphs/repo-commit-beeswarm' }`. |
| `src/frontend/pages/__tests__/HomePage.test.tsx` | Change the card counts from 5 to 6 and the image count from 4 to 5. Add a test for the new card's link. |

---

## Implementation

### 1. `services/chartScaffold.ts` and `services/scatterChart.ts`: share `formatCountTick`

Move the function unchanged:

```ts
// chartScaffold.ts
/** Integers below 1,000 with separators; SI suffix above ("12k") so labels fit at 360 px. */
export const formatCountTick = (v: number): string =>
  v >= 1000 ? d3.format('~s')(v) : d3.format(',')(v)
```

```ts
// scatterChart.ts — before
export const formatCountTick = (v: number): string => ...

// after
import { ..., formatCountTick, ... } from './chartScaffold'
export { formatCountTick } from './chartScaffold'
```

### 2. `utils/scatter.ts`: export the shared helpers

```ts
// before
const isCount = (v: unknown): v is number => ...
const parseDate = (v: unknown): Date | null => { ... }
const formatDate = d3.utcFormat('%b %-d, %Y')

// after
export const isCount = (v: unknown): v is number => ...
export const parseDate = (v: unknown): Date | null => { ... }
export const formatDate = d3.utcFormat('%b %-d, %Y') // UTC, matching CommitsPerWeek
```

### 3. `utils/beeswarm.ts`: metrics, data shaping and the collision layout

```ts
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
    label: 'Adds + Deletes', valueLabel: 'Additions + deletions',
    axisLabel: 'Lines changed per commit (additions + deletions)', unit: 'line',
    value: (c) => {
      const a = count(c.additions)
      const d = count(c.deletions)
      return a === null || d === null ? null : a + d
    },
  },
  additions: { label: 'Additions', valueLabel: 'Additions', axisLabel: 'Lines added per commit', unit: 'line', value: (c) => count(c.additions) },
  deletions: { label: 'Deletions', valueLabel: 'Deletions', axisLabel: 'Lines deleted per commit', unit: 'line', value: (c) => count(c.deletions) },
  changedFiles: { label: 'Changed files', valueLabel: 'Changed files', axisLabel: 'Files changed per commit', unit: 'file', value: (c) => count(c.changedFiles) },
}

export const BEESWARM_METRIC_ORDER: BeeswarmMetric[] = ['linesChanged', 'additions', 'deletions', 'changedFiles']

export interface BeeswarmPoint {
  /** Position of the row in `commits`. Stable key and tie-breaker. */
  index: number
  oid: string
  shortOid: string
  author: string // UNKNOWN_AUTHOR when null or blank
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
  const { value } = BEESWARM_METRICS[metric]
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
      const p = placed[j]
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
    const last = merged[merged.length - 1]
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
  const { valueLabel, unit } = BEESWARM_METRICS[metric]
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
export function beeswarmAriaLabel(p: BeeswarmPoint, metric: BeeswarmMetric, opts: { linked: boolean; largest: boolean }): string {
  const { title, rows } = beeswarmTooltipContent(p, metric)
  const details = rows.map((r) => `${r.label}: ${r.value}`).join(', ')
  return `${title}.${opts.largest ? ' Largest commit.' : ''} ${details}.${opts.linked ? ' Opens on GitHub in a new tab.' : ''}`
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
```

Notes:
- Intervals are open: a dot exactly `d` away (touching) is allowed. Touching intervals are merged (`lo <= last[1]`) so no zero-width gap is chosen.
- The sweep visits only placed dots within `d` horizontally, using the moving `start` pointer. The cost is O(n · k log k), where k is the number of neighbours.

### 4. `services/beeswarmChart.ts`: layout and axis renderer

```ts
import * as d3 from 'd3'
import { BinScale, LOG_OFFSET } from '../utils/binning'
import { BeeswarmPoint, BeeswarmPosition, computeBeeswarm, largestPointIndex } from '../utils/beeswarm'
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
export const DOMAIN_PADDING = 1.05
const MIN_TICK_SPACING = 60 // px
const formatValue = d3.format(',')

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
  /** True when the swarm did not fit MAX inner height even at the smallest radius. */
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
  const x: d3.ScaleContinuousNumeric<number, number> = scale === 'log'
    ? d3.scaleSymlog().constant(LOG_OFFSET).domain([0, hi]).range([0, innerWidth])
    : d3.scaleLinear().domain([0, hi]).range([0, innerWidth]).nice()
  const domain = x.domain() as [number, number]
  const ticks = scale === 'log'
    ? logTickValues(domain)
    : x.ticks(Math.max(2, Math.floor(innerWidth / MIN_TICK_SPACING))).filter(Number.isInteger)

  // Largest radius whose swarm fits; otherwise the smallest radius, and the chart grows.
  const maxInner = narrow ? NARROW_MAX_INNER_HEIGHT : MAX_INNER_HEIGHT
  let fit!: { radius: number; positions: BeeswarmPosition[]; extent: number }
  for (const radius of narrow ? NARROW_DOT_RADII : DOT_RADII) {
    const positions = computeBeeswarm(values, x, { radius, padding: DOT_PADDING })
    const extent = 2 * ((d3.max(positions, (p) => Math.abs(p.y)) ?? 0) + radius + DOT_PADDING)
    fit = { radius, positions, extent }
    if (extent <= maxInner) {
      break
    }
  }
  const innerHeight = Math.max(MIN_INNER_HEIGHT, Math.ceil(fit.extent))
  const { median, p90 } = computeQuantiles(values)

  return {
    width: w,
    height: margins.top + innerHeight + margins.bottom,
    innerWidth, innerHeight, margins, x, domain, ticks,
    radius: fit.radius,
    positions: fit.positions,
    centreY: innerHeight / 2,
    crowded: fit.extent > maxInner,
    median, p90,
    largestIndex: largestPointIndex(points),
  }
}

/** 'start' near the left edge, 'end' near the right, otherwise 'middle', so labels stay inside at 360 px. */
export const anchorFor = (px: number, innerWidth: number): 'start' | 'middle' | 'end' =>
  px < 40 ? 'start' : px > innerWidth - 40 ? 'end' : 'middle'

/** Draws the frame, the x axis and its label, and the labelled median and p90 lines. */
export function renderBeeswarmAxes(container: SVGGElement, layout: BeeswarmLayout, xLabel: string): ChartFrame {
  const frame = createChartFrame(container, { width: layout.width, height: layout.height, margins: layout.margins })
  drawXAxis(frame, d3.axisBottom<number>(layout.x).tickValues(layout.ticks).tickFormat(formatCountTick), xLabel)

  const refs = frame.root.append('g').attr('class', 'beeswarm-refs')
  ;([
    ['median', 'Median', layout.median, -24],
    ['p90', '90th percentile', layout.p90, -8],
  ] as const).forEach(([key, label, q, labelY]) => {
    if (q === null) {
      return
    }
    const px = layout.x(q)
    refs.append('line').attr('class', 'beeswarm-ref').attr('data-quantile', key)
      .attr('x1', px).attr('x2', px).attr('y1', 0).attr('y2', layout.innerHeight)
      .attr('stroke', REF_COLOR).attr('stroke-dasharray', '2 3')
    refs.append('text').attr('class', 'beeswarm-ref-label').attr('data-quantile', key)
      .attr('x', px).attr('y', labelY)
      .attr('text-anchor', anchorFor(px, layout.innerWidth))
      .style('font-size', '0.75rem').attr('fill', REF_COLOR)
      .text(`${label}: ${formatValue(q)}`)
  })
  return frame
}
```

The two labels sit on separate rows (y = −24 and −8 in the top margin), so they stay readable when the median and p90 are close or equal. The y axis is left out on purpose, because vertical position carries no value in a beeswarm.

### 5. `components/CommitSizeBeeswarm.tsx`

The structure mirrors `CommitSizeScatter.tsx`. Reuse its roving-tabindex, hover, focus, Escape and ring logic, adapted to the names below. Top to bottom:

1. Controls row (`Stack direction={{ xs: 'column', sm: 'row' }} spacing={4}`): a "Metric" `ToggleButtonGroup` over `BEESWARM_METRIC_ORDER`, written inline as in `EcdfCommitSize`, and `ScaleToggle`. The default metric is `linesChanged` and the default scale is `log` (Requirement 1.4), because commit sizes are heavily skewed and a linear axis crowds most commits near zero.
2. Description: "Each dot is a commit, placed by {axisLabel in lower case}. Dots are stacked so none overlap. Dashed lines mark the median and 90th percentile."
3. `ChartCoverageNote` with `subject="plot"` and `count={commits.length}` (Requirement 3.4).
4. Skipped note when `skippedCount > 0`: "N commit(s) without a valid {valueLabel in lower case} value are not shown."
5. Crowded note when `layout.crowded && scale === 'linear'`: "Many commits have similar values. Switch to Log to spread them out."
6. The chart, then `ChartTooltip`.

```tsx
const AXES_LABEL_OFFSET = 4

interface BeeswarmDotsProps {
  points: BeeswarmPoint[]
  metric: BeeswarmMetric
  layout: BeeswarmLayout
  hrefs: (string | null)[]
  tabStop: number
}

/** Memoized: hover changes only the parent's `active` state, so up to 1,000 dots do not re-render. */
const BeeswarmDots = memo(function BeeswarmDots({ points, metric, layout, hrefs, tabStop }: BeeswarmDotsProps) {
  const { positions, radius, centreY, margins, largestIndex } = layout
  return (
    <g className="beeswarm-dots" transform={`translate(${margins.left}, ${margins.top + centreY})`}>
      {points.map((p, i) => {
        const { x, y } = positions[i]
        const href = hrefs[i]
        const common = {
          'data-index': i,
          tabIndex: i === tabStop ? 0 : -1,
          'aria-label': beeswarmAriaLabel(p, metric, { linked: href !== null, largest: i === largestIndex }),
          className: 'beeswarm-dot-target',
        }
        const circle = <circle className="beeswarm-dot" cx={x} cy={y} r={radius} fill={DOT_COLOR} fillOpacity={0.8} />
        return href
          ? <a key={`${p.oid}-${p.index}`} href={href} target="_blank" rel="noopener noreferrer" {...common}>{circle}</a>
          : <g key={`${p.oid}-${p.index}`} role="img" {...common}>{circle}</g>
      })}
    </g>
  )
})
```

Component body (main differences from the scatter):

```tsx
const [metric, setMetric] = useState<BeeswarmMetric>('linesChanged')
const [scale, setScale] = useState<BinScale>('log')
// active, focused, tabStop, container, svgRef, axesRef, tooltipId, width: as in CommitSizeScatter

const { points, skippedCount } = useMemo(() => toBeeswarmPoints(commits, metric), [commits, metric])
const order = useMemo(() => valueOrder(points), [points])
const hrefs = useMemo(() => points.map((p) => buildCommitUrl(owner, repository, p.oid)), [points, owner, repository])
// Computed once per data/metric/scale/width change, never per frame.
const layout = useMemo(() => createBeeswarmLayout(points, scale, width), [points, scale, width])
const { axisLabel } = BEESWARM_METRICS[metric]

useEffect(() => {
  if (axesRef.current && layout) {
    renderBeeswarmAxes(axesRef.current, layout, axisLabel)
  }
}, [layout, axisLabel, status])

useEffect(() => { setActive(null); setFocused(null); setTabStop(null) }, [points])
```

- Pending → `CircularProgress`. `commits.length === 0` → `<ChartEmptyState />` (Requirement 3.1). `!layout` (all rows invalid for this metric) → `ChartEmptyState message="No commits with a valid value for this metric."` plus the skipped note.
- Keyboard handling is the same as the scatter, with `order` in place of `kbOrder`: ArrowRight/ArrowUp go to the next value, ArrowLeft/ArrowDown to the previous one, Home and End jump to the ends, Escape hides the tooltip, and Enter falls through to the native `<a>`.
- Dot position in SVG coordinates: `px = margins.left + positions[i].x` and `py = margins.top + centreY + positions[i].y`. These are used for the ring (`circle.beeswarm-active`, `r = radius + 3`) and for the tooltip anchor (`leftPct = px / width * 100`, `topPct = py / height * 100`).
- Tooltip body: `<strong>{title}</strong>` plus one `<div>` per row, from `beeswarmTooltipContent(point, metric)`. Text only (Security NFR).
- Largest-commit label (Requirement 2.4), drawn after the dots so it is on top:

```tsx
{layout.largestIndex !== null && (() => {
  const i = layout.largestIndex
  const { x, y } = layout.positions[i]
  return (
    <text
      className="beeswarm-largest-label" aria-hidden="true"
      x={layout.margins.left + x} y={layout.margins.top + layout.centreY + y - layout.radius - AXES_LABEL_OFFSET}
      textAnchor={anchorFor(x, layout.innerWidth)}
      fontSize="0.75rem" fill="#24292f" stroke="#ffffff" strokeWidth={3} paintOrder="stroke"
    >
      {points[i].shortOid}
    </text>
  )
})()}
```

  It is `aria-hidden` because the dot's accessible name already says "Largest commit."
- SVG: `viewBox={`0 0 ${layout.width} ${layout.height}`}`, `style={{ display: 'block', width: '100%', height: 'auto' }}`, `role="group"`, and `aria-label={`Beeswarm plot of ${valueLabel.toLowerCase()} for ${points.length} commits. Each dot is a commit. Tab to the dots, then use the arrow keys to move between commits and Enter to open one on GitHub.`}`.
- Metric `onChange`: `next && setMetric(next)`. Points change, so the reset effect clears the tooltip and tab stop.

### 6. `components/AppRouter.tsx`: route

```tsx
import CommitSizeBeeswarm from './CommitSizeBeeswarm'
// ...
const CommitBeeswarm = GraphPage(RepoCommits, CommitSizeBeeswarm)
// ...
<Route
  path="/graphs/repo-commit-beeswarm"
  element={
    <RequireAuth>
      <CommitBeeswarm />
    </RequireAuth>
  }
/>
```

### 7. `pages/homeCards.ts`: card

```ts
  { id: 'commit-scatter', title: 'Commit Size Scatter', to: '/graphs/repo-commit-scatter' },
  { id: 'commit-beeswarm', title: 'Commit Size Beeswarm', to: '/graphs/repo-commit-beeswarm' },
]
```

`HomePage` maps over `homeCards`, so it needs no change.

---

## Key Technical Decisions

- **Deterministic sweep instead of a force simulation**: see Options Considered. The sweep meets every outcome in Requirements 1.2 and 3.2 and the performance NFR, and the reliability NFR explicitly allows a deterministic algorithm. The requirements owner approved it, and Requirement 1.2 was updated to match.
- **Log scale by default**: commit sizes are heavily skewed. On a log axis, 100 log-normal commits need a swarm about 55 px tall instead of about 135 px on a linear axis, and the crowded fallback rarely triggers. Linear stays one click away through `ScaleToggle` (Requirement 1.4).
- **Exact x positions**: dots never move horizontally, so a dot's x, the median and p90 lines, and the tick labels can be compared directly. Only y is adjusted.
- **Radius fitting instead of allowing overlap**: dense linear-scale data shrinks the dots (down to 2 px, or 1.5 px on narrow screens) before the chart grows taller. When even that does not fit, the chart grows and a note suggests the log scale. No overlap is never traded away.
- **Same log transform and zero handling as the scatter and ECDF charts**: `scaleSymlog().constant(LOG_OFFSET)` with domain `[0, hi]` and the shared `logTickValues`, so zero values sit at the axis origin without NaN (Requirement 1.4).
- **Quantiles from `computeQuantiles`** (d3.quantile, R-7): the beeswarm's median and p90 match the numbers in the Summary Stats panel for the same metric.
- **Per-metric validation**: a row with an invalid `changedFiles` still appears in the additions view. The scatter plot skips a row when any metric is invalid, because it plots all three. Here only the selected metric matters.
- **React draws the dots as real `<a>` links** (the approach chosen in feature 010): `rel="noopener noreferrer"` is set directly, Enter activation is native, there is a single tab stop with a roving `tabindex`, and the memoized dots layer keeps hover cheap.
- **Owner and repository from `useRepoStore`**, as in features 009 and 010. `buildCommitUrl` validates both and the `oid`. Dots whose link fails validation render as a focusable `<g role="img">` without a link.

---

## Tests to Add

### `src/frontend/utils/__tests__/beeswarm.test.ts`

Helper: `noOverlap(positions, d)` checks every pair, asserting `Math.hypot(dx, dy) >= d - 1e-6`.

#### `computeBeeswarm_DenseValues_NoTwoDotsOverlap`
- **Setup**: 500 values from `d3.randomLogNormal.source(d3.randomLcg(1))(3, 1.5)`, rounded; `x = d3.scaleLinear().domain([0, max]).range([0, 752])`; `radius: 4, padding: 1`.
- **Assert**: 500 positions; `noOverlap(positions, 9)`; every `positions[i].x === x(values[i])`.

#### `computeBeeswarm_SameInput_ReturnsIdenticalOutput`
- **Setup**: The same 500 values, computed twice.
- **Assert**: The results are `toEqual`.

#### `computeBeeswarm_AllValuesEqual_StacksVerticallyAtOneX`
- **Setup**: `[7, 7, 7, 7, 7]`, `radius: 4, padding: 1`.
- **Assert**: All `x` are equal; the y values are `[0, 9, -9, 18, -18]` within `toBeCloseTo`; `noOverlap`.

#### `computeBeeswarm_SingleValue_ReturnsOneDotOnCentreLine`
- **Assert**: `[{ index: 0, x: x(42), y: 0 }]`.

#### `computeBeeswarm_EmptyInput_ReturnsEmptyArray`
- **Assert**: `[]`.

#### `computeBeeswarm_LogScale_PositionsMatchSymlogScale`
- **Setup**: Values `[0, 0, 1, 10, 100]`; `x = d3.scaleSymlog().constant(1).domain([0, 105]).range([0, 752])`.
- **Assert**: Each `x` equals `x(value)`; the two zeros have `x === 0` and y values `0` and `9`; the dots at 10 and 100 have `y === 0`; `noOverlap`.

#### `computeBeeswarm_NonFiniteScaleOutput_SkipsWithoutThrowing`
- **Setup**: Values `[1, NaN, 3]` with a linear scale.
- **Assert**: No throw; two positions with indices `[0, 2]`.

#### `toBeeswarmPoints_LinesChanged_SumsAdditionsAndDeletions`
- **Setup**: A row with additions 10 and deletions 5.
- **Assert**: `value` is 15; `skippedCount` is 0.

#### `toBeeswarmPoints_InvalidOtherMetric_KeepsRowForSelectedMetric`
- **Setup**: A row with additions 3 and `changedFiles: NaN` (cast).
- **Assert**: For `'additions'` there is 1 point and 0 skipped. For `'changedFiles'` there are 0 points and 1 skipped.

#### `toBeeswarmPoints_NonNumericValues_SkipsAndCountsRows`
- **Setup**: Rows with additions `null`, `'3'`, `Infinity` and `-1`, plus one valid row; metric `'additions'`.
- **Assert**: One point, which keeps its original `index`; `skippedCount` is 4; no throw.

#### `toBeeswarmPoints_NullAuthorAndBadDate_UsesUnknownAndNull`
- **Assert**: `author` is `'Unknown'` and `date` is `null`, for `author: null`, `author: '  '`, `date: null` and `date: 'nope'`.

#### `beeswarmTooltipContent_FullPoint_FormatsAuthorDateAndMetricValue`
- **Setup**: A point with value 1234, date 2024-01-08 UTC and author `'octocat'`; metric `'additions'`.
- **Assert**: The title is `'Commit abcdef1'` and the rows are `Author: octocat`, `Date: Jan 8, 2024` and `Additions: 1,234 lines`. With value 1 and `'changedFiles'`: `Changed files: 1 file`.

#### `beeswarmTooltipContent_NullAuthorAndDate_ShowsUnknownAndNoDate`
- **Assert**: `Author: Unknown` and `Date: No date`.

#### `beeswarmAriaLabel_LargestLinked_IncludesLargestAndNewTabHint`
- **Assert**: With `{ linked: true, largest: true }`, the label contains `'Largest commit.'` and ends with `'Opens on GitHub in a new tab.'`. With both false, neither phrase appears.

#### `valueOrder_Points_SortsByValueThenIndex`
- **Setup**: Values `[5, 1, 5, 0]`.
- **Assert**: `[3, 1, 0, 2]`.

#### `largestPointIndex_TiedMax_ReturnsEarliest`
- **Assert**: `[3, 9, 9]` → 1; `[]` → `null`.

### `src/frontend/services/__tests__/beeswarmChart.test.ts`

#### `createBeeswarmLayout_NoPoints_ReturnsNull`
- **Assert**: `createBeeswarmLayout([], 'linear', 800)` is `null`.

#### `createBeeswarmLayout_Linear_DomainFromZeroWithIntegerTicks`
- **Setup**: Values 10 and 300, width 800.
- **Assert**: `domain[0]` is 0; `domain[1] >= 315`; `x(300) < innerWidth`; every tick is an integer; `positions` has length 2.

#### `createBeeswarmLayout_AllZero_UsesUnitDomainAndOrigin`
- **Assert**: `domain` is `[0, 1]`; every `positions[i].x` is 0.

#### `createBeeswarmLayout_LogScaleWithZeros_MapsZeroToOriginWithDecadeTicks`
- **Setup**: Values `{0, 1, 10, 300}`, scale `'log'`.
- **Assert**: `x(0)` is 0; no position is NaN; `ticks` is `[0, 1, 10, 100]`.

#### `createBeeswarmLayout_FewPoints_UsesLargestRadiusAndMinHeight`
- **Setup**: Three distinct values, width 800.
- **Assert**: `radius` is `DOT_RADII[0]`; `innerHeight` is `MIN_INNER_HEIGHT`; `crowded` is false.

#### `createBeeswarmLayout_DenseLinear_ShrinksRadiusThenGrowsAndFlagsCrowded`
- **Setup**: 1,000 log-normal values (seeded), linear, width 800.
- **Assert**: `radius` is the smallest of `DOT_RADII`; `crowded` is true; `innerHeight > MAX_INNER_HEIGHT`; every position satisfies `|y| + radius <= innerHeight / 2`.

#### `createBeeswarmLayout_NarrowWidth_UsesMinWidthAndNarrowRadii`
- **Setup**: Width 200, then 360.
- **Assert**: At 200 the width is `MIN_CHART_WIDTH`; in both cases `radius` is in `NARROW_DOT_RADII`.

#### `createBeeswarmLayout_Values_ComputesMedianP90AndLargest`
- **Setup**: Values 1 to 10.
- **Assert**: `median` is 5.5; `p90` is 9.1 (`toBeCloseTo`); `largestIndex` is 9.

#### `renderBeeswarmAxes_Layout_DrawsAxisLabelAndReferenceLines`
- **Setup**: `<svg><g/></svg>` and a layout over the values 1 to 10.
- **Assert**: `.axis--x` exists; the axis label text is the given label; there are two `line.beeswarm-ref` with `data-quantile` `median` and `p90` at `x1 = x(5.5)` and `x(9.1)`; the label texts are `'Median: 5.5'` and `'90th percentile: 9.1'`; there is no `.axis--y`.

#### `anchorFor_Positions_StartMiddleEnd`
- **Assert**: `anchorFor(10, 752)` is `'start'`, `anchorFor(376, 752)` is `'middle'` and `anchorFor(740, 752)` is `'end'`.

#### `createBeeswarmLayout_100Points_Under100ms`
- **Setup**: 100 seeded log-normal points, linear and log, timed with `performance.now()` around `createBeeswarmLayout` (as in the scatter test).
- **Assert**: Each run takes under 100 ms.

#### `createBeeswarmLayout_1000Points_Under500ms`
- **Setup**: 1,000 seeded log-normal points on a linear scale (the worst case, which tries all three radii), plus 1,000 equal values.
- **Assert**: Each run takes under 500 ms. About 200 ms was measured in Node, which leaves room for CI.

### `src/frontend/components/__tests__/CommitSizeBeeswarm.test.tsx`

Same setup as `CommitSizeScatter.test.tsx`: an MSW `setupServer`, `resetStores()` (owner `facebook`, repository `react`), `process.env.API_URL`, the `row`, `hex` and `renderChart` helpers, and `dotFor(container, oid)`, which finds the `[data-index]` whose `aria-label` starts with `Commit <short>.`.

#### `CommitSizeBeeswarm_Commits_RendersOneDotPerCommit`
- **Setup**: Four valid rows.
- **Assert**: Four `circle.beeswarm-dot`; the axis label `'Lines changed per commit (additions + deletions)'` is present.

#### `CommitSizeBeeswarm_MetricSwitched_RedrawsForMetric`
- **Setup**: Rows (additions, deletions, changedFiles) of (10, 0, 1), (0, 50, 2) and (5, 5, NaN). Click `'Changed files'`, then `'Deletions'`.
- **Assert**: After the first click, the axis label is `'Files changed per commit'`, there are two dots, and the note says one commit is not shown. After the second click, the label is `'Lines deleted per commit'`, there are three dots, and the dot for row b is the largest (it carries `beeswarm-largest-label` text `'bbbbbbb'`).

#### `CommitSizeBeeswarm_DotFocused_ShowsTooltipWithCommitDetails`
- **Setup**: A row with `author: null`, `date: null`, additions 1234 and deletions 0; focus its dot with `act(() => el.focus())`.
- **Assert**: The tooltip contains `'Commit aaaaaaa'`, `'Author: Unknown'`, `'Date: No date'` and `'Additions + deletions: 1,234 lines'`; `circle.beeswarm-active` exists.

#### `CommitSizeBeeswarm_DotHovered_ShowsTooltipAndHidesOnLeave`
- **Assert**: After `pointerOver`, the tooltip shows the short oid. After `pointerLeave` on the SVG, it is gone.

#### `CommitSizeBeeswarm_ValidRepo_DotLinksToCommitInNewTab`
- **Assert**: `a.beeswarm-dot-target` has `href` `https://github.com/facebook/react/commit/<oid>`, `target="_blank"` and `rel="noopener noreferrer"`.

#### `CommitSizeBeeswarm_InvalidOid_RendersFocusableDotWithoutLink`
- **Setup**: `oid: 'not-a-sha'`.
- **Assert**: The `[data-index]` element is a `<g>` with no `href`, and focusing it shows the tooltip.

#### `CommitSizeBeeswarm_Keyboard_SingleTabStopAndArrowsMoveInValueOrder`
- **Setup**: Rows with additions 30, 10 and 20 (deletions 0). Use `user.tab()`, then `{ArrowRight}`, `{End}`, `{Home}` and `{Escape}`.
- **Assert**: Exactly one `[tabindex="0"]`. Tab focuses the 10 dot; ArrowRight moves to 20; End goes to 30 and Home back to 10; Escape removes the tooltip while the ring stays.

#### `CommitSizeBeeswarm_Rendered_DrawsMedianAndP90AndLabelsLargest`
- **Setup**: Rows with additions 1 to 10 and deletions 0.
- **Assert**: The text contains `'Median: 5.5'` and `'90th percentile: 9.1'`; `text.beeswarm-largest-label` reads the short oid of the additions-10 row; that dot's `aria-label` contains `'Largest commit.'`.

#### `CommitSizeBeeswarm_DefaultScale_IsLogWithDecadeTicksAndNoNaN`
- **Setup**: Rows with values 0, 3 and 300; no clicks.
- **Assert**: The `'Log'` toggle has `aria-pressed="true"`; `.axis--x .tick text` includes `'1'`, `'10'` and `'100'`; there are three dots; no `cx` or `cy` contains `NaN`; the zero dot's `cx` is `'0'`.

#### `CommitSizeBeeswarm_LinearScaleToggled_RedrawsWithLinearAxis`
- **Setup**: Rows with values 0, 3 and 300; click `'Linear'`.
- **Assert**: The `'Linear'` toggle has `aria-pressed="true"`; the tick labels are evenly spaced integers starting at `'0'` (no `'1'` and `'10'` decade pair); there are still three dots, with no `NaN`; the dot for 3 has a smaller `cx` than it had on the log scale.

#### `CommitSizeBeeswarm_AllValuesEqual_StacksDotsAtOneX`
- **Setup**: Four rows with additions 7 and deletions 0.
- **Assert**: Four dots with the same `cx` and four distinct `cy` values.

#### `CommitSizeBeeswarm_SingleCommit_RendersOneDot`
- **Assert**: One `circle.beeswarm-dot` and one largest label.

#### `CommitSizeBeeswarm_NoCommits_ShowsEmptyState`
- **Assert**: `role="status"` contains `'No commits to display'`; there is no `.axis` and no dot.

#### `CommitSizeBeeswarm_HasNextPage_ShowsLatestNCommitsNote`
- **Assert**: With `hasNextPage` true, the text `'This plot covers the latest 4 commits only.'` appears. With false, it does not.

#### `CommitSizeBeeswarm_Pending_ShowsSpinner`
- **Assert**: `role="progressbar"` is present and the empty state is not.

#### `CommitSizeBeeswarm_HtmlInAuthor_RenderedAsText`
- **Setup**: `author: '<img src=x onerror=alert(1)>'`; focus the dot.
- **Assert**: The tooltip contains the literal string; `container.querySelector('img')` is `null`.

#### `RepoCommits_BeeswarmRoute_FetchesAndRendersDots`
- **Setup**: An MSW handler for `/\/api\/repo\//` that returns four rows and `hasNextPage: true`; `renderWithStores(<RepoCommits graphComponent={CommitSizeBeeswarm} />)`.
- **Assert**: `'This plot covers the latest 4 commits only.'` appears and four `circle.beeswarm-dot` are drawn.

### Changes to existing tests

#### `AppRouter_BeeswarmPathAuthenticated_RendersBeeswarmPlot` (new, `components/__tests__/AppRouter.test.tsx`)
- **Setup**: `/api/user/me` returns a user and `/api/repo/` returns two rows; render at `/graphs/repo-commit-beeswarm`.
- **Assert**: `findByRole('group', { name: /beeswarm plot of additions \+ deletions/i })` resolves, and there are two `circle.beeswarm-dot`.

#### `HomePage_Renders_SixCardsWithExpectedTitles` (renamed from `HomePage_Renders_FiveCardsWithExpectedTitles`)
- **Change**: Expect 6 `.MuiCard-root`.

#### `HomePage_OneChartThrows_OtherCardsStillRendered`
- **Change**: Expect 6 `.MuiCard-root` and 5 `img`.

#### `HomePage_CommitBeeswarmCard_LinksToBeeswarmPage` (new)
- **Assert**: The link named `'Commit Size Beeswarm'` has `href` `/graphs/repo-commit-beeswarm` and is inside an `h2`.

`scatterChart.test.ts` and `scatter.test.ts` need no changes, because the moved and newly exported symbols keep their names and behavior.

---

## Verification

```bash
# 1. Build passes
yarn build

# 2. Relevant test files pass
yarn test src/frontend/utils/__tests__/beeswarm.test.ts src/frontend/services/__tests__/beeswarmChart.test.ts src/frontend/components/__tests__/CommitSizeBeeswarm.test.tsx src/frontend/components/__tests__/AppRouter.test.tsx src/frontend/pages/__tests__/HomePage.test.tsx src/frontend/services/__tests__/scatterChart.test.ts src/frontend/utils/__tests__/scatter.test.ts

# 3. Full suite
yarn test

# 4. Lint
yarn lint
```

Manual checks with `yarn dev`, logged in:
- On the home page, a sixth card, "Commit Size Beeswarm", links to `/graphs/repo-commit-beeswarm`.
- For `facebook/react`: about 100 dots, none overlapping; dashed Median and 90th percentile lines with readable labels; the largest commit labelled with its short oid; and the note "This plot covers the latest 100 commits only."
- The plot opens on the Log scale, with ticks 0, 1, 10, 100, … Switching metrics redraws the plot and changes the axis label. Switching to Linear crowds the small commits near zero; with many commits the dots shrink and the "Switch to Log" note appears.
- Hovering shows the tooltip, and clicking opens the commit on GitHub in a new tab. Tab focuses one dot, the arrow keys move through commits in value order, and Enter opens the focused commit.
- In DevTools at 360 px width, the ticks, reference labels and the largest label are readable, and the page has no horizontal scroll.
- DevTools Performance panel: switching metric or scale shows no long task over 100 ms for about 100 commits.
