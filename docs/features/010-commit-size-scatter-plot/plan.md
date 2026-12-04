# Plan: Commit Size Scatter Plot

## Context

After features 005–009, `repoStore` holds the raw `commits: CommitRow[]` (`oid`, `date`, `additions`, `deletions`, `changedFiles`, `author`) and `hasNextPage`. `RepoCommits` passes `RepoGraphProps` (`commits`, `hasNextPage`, `status`) to whichever graph component a route gives it through `GraphPage(RepoCommits, Component)`. The histograms (`BarGraphAddsDeletes`, `BarGraphChangedFiles`), the ECDF (`EcdfCommitSize`) and the summary panel (`CommitSummaryStats`) all show additions, deletions and changed files one metric at a time, so they cannot show how the three relate within a commit.

This plan implements `docs/features/010-commit-size-scatter-plot/requirements.md`. It adds a route, `/graphs/repo-commit-scatter`, with a bubble chart: one point per commit at x = additions, y = deletions, with area sized by `changedFiles` on a square-root scale, a labelled additions = deletions diagonal, a linear/log toggle shared with the ECDF chart, hover and keyboard tooltips, and a link from each point to the commit on GitHub. Data shaping and scale/domain computation are pure functions; D3 draws the axes and diagonal; React draws the points so they can be real, focusable links. No backend change is needed.

`ARCHITECTURE.md` does not exist in this repository. The plan was checked against the architecture section of `AGENTS.md`: a frontend-only feature under the existing graph-page pattern, using Zustand, Material-UI and D3, with pure utilities under `utils/` and chart layout/rendering under `services/`.

---

## Options Considered

### Who draws the points

#### Option A: D3 draws every mark; React delegates events (the ECDF and weekly approach)

`renderScatterChart` appends one `<circle>` per point with `data-index`. React handles `pointerover`/`focusin`/`keydown` on the `<svg>` and looks up the point from `data-index`. Links are opened with `window.open(url, '_blank', 'noopener,noreferrer')` on Enter or click, and D3 manages `tabindex` imperatively for keyboard focus.

**Pros**: Matches the existing charts exactly. Redrawing 1,000 circles in D3 is cheap.
**Cons**: There is no real link element, so `rel="noopener noreferrer"` (Requirement 2.2) has to be emulated, middle-click/"open in new tab" do not work, and screen readers do not announce links. The roving `tabindex` has to be kept in sync between React state and D3-owned DOM.

#### Option B: D3 draws the axes and diagonal; React draws the points as SVG `<a>` elements

`renderScatterAxes` (D3) draws the frame, axes, labels and diagonal into a `<g ref>`, as the other charts do. A memoized React component renders one `<a href target="_blank" rel="noopener noreferrer">` per point wrapping a `<circle>`. Event handlers live on a wrapping `<g>` in the parent, so hover state changes never re-render the points.

**Pros**: Real links: native Enter activation, `rel` set literally, browser link affordances, and accessible names announced as links. Tooltip and labels are React text, so nothing is ever injected as HTML. The roving `tabindex` is plain React state.
**Cons**: Two renderers share one `<svg>`. React reconciles up to 1,000 elements when the scale, width or tab stop changes (not on hover).

**Chosen**: Option B. Requirement 2.2 and the keyboard usability NFR are about link semantics, which only a real anchor gives. Memoizing the points layer keeps hover interaction to a tooltip and a highlight circle, which meets the performance NFR.

### Axis domains

#### Option 1: One shared domain for both axes, `[0, max(additions ∪ deletions)]`

**Pros**: The additions = deletions diagonal runs corner to corner, so "above the line" always means "more deletions than additions". Both axes read the same numbers at the same ticks.
**Cons**: When one metric is much larger than the other, the smaller one uses less of its axis. The log toggle mitigates this.

#### Option 2: Independent domains per axis

**Pros**: Uses the full plot area for each metric.
**Cons**: The diagonal is clipped and its slope changes with the data, which makes it hard to read as a reference.

**Chosen**: Option 1. The diagonal is a stated requirement (1.3) and is only a useful reference when both axes share a scale.

---

## Files to Create

| File | Purpose |
|---|---|
| `src/frontend/utils/scatter.ts` | Pure data shaping with no DOM and no D3 scales: `toScatterPoints` (validates rows, skips non-numeric ones, normalizes author/date), `scatterTooltipContent`, `pointAriaLabel`, `keyboardOrder`, `drawOrder` and `sizeLegendValues`. |
| `src/frontend/utils/__tests__/scatter.test.ts` | Unit tests for every function above. |
| `src/frontend/services/scatterChart.ts` | Pure `createScatterLayout` (shared padded domain, symlog option, integer/decade ticks, square-root radius scale, responsive size) and `renderScatterAxes` (D3: frame, axes, axis labels, labelled diagonal). Exports the size/opacity/color constants. |
| `src/frontend/services/__tests__/scatterChart.test.ts` | Domain (all-equal, all-zero, log with zeros), tick, radius-bound, responsive and render tests, plus the 1,000-point time budget. |
| `src/frontend/components/CommitSizeScatter.tsx` | The route's graph component (`RepoGraphProps`). Renders the scale toggle, description, coverage and skipped notes, the chart (D3 axes + memoized React points), the highlight ring, the tooltip and the size legend. |
| `src/frontend/components/__tests__/CommitSizeScatter.test.tsx` | Component tests and an integration test through `RepoCommits` with MSW. |

---

## Files to Modify

| File | Change |
|---|---|
| `src/frontend/services/chartScaffold.ts` | Move `MIN_CHART_WIDTH`, `NARROW_BREAKPOINT`, `NARROW_CHART_HEIGHT` and `chartHeightFor` here from `weeklyChart.ts`, and `logTickValues` here from `ecdfChart.ts`, so the scatter chart reuses shared scaffolding instead of importing from a sibling chart. No behavior change. |
| `src/frontend/services/weeklyChart.ts` | Import the moved constants from `chartScaffold` and re-export them, so `weeklyChart.test.ts` and other imports keep working unchanged. |
| `src/frontend/services/ecdfChart.ts` | Import `logTickValues` from `chartScaffold` and re-export it, so `ecdfChart.test.ts` keeps working unchanged. |
| `src/frontend/components/AppRouter.tsx` | Add `CommitScatter = GraphPage(RepoCommits, CommitSizeScatter)` and a `/graphs/repo-commit-scatter` route wrapped in `RequireAuth`, as for the other graph routes. |
| `src/frontend/components/__tests__/AppRouter.test.tsx` | Add a test that `/graphs/repo-commit-scatter` renders the scatter plot for an authenticated user. |
| `src/frontend/pages/homeCards.ts` | Add a fifth card, `{ id: 'commit-scatter', title: 'Commit Size Scatter', to: '/graphs/repo-commit-scatter' }`. |
| `src/frontend/pages/__tests__/HomePage.test.tsx` | Update the card counts from four to five and add a test that the new card links to the scatter route. |

---

## Implementation

### 1. `services/chartScaffold.ts`: shared responsive sizing and log ticks

Move these definitions verbatim (they are currently in `weeklyChart.ts` and `ecdfChart.ts`):

```ts
export const MIN_CHART_WIDTH = 320
export const NARROW_BREAKPOINT = 600
export const NARROW_CHART_HEIGHT = 320

export const chartHeightFor = (width: number): number =>
  width < NARROW_BREAKPOINT ? NARROW_CHART_HEIGHT : CHART_HEIGHT

/** [0, 1, 10, 100, ...] clipped to the domain. Falls back to the domain ends if fewer than 2 remain. */
export function logTickValues([lo, hi]: [number, number]): number[] {
  const maxExp = hi > 0 ? Math.ceil(Math.log10(hi)) : 0
  const ticks = [0, ...d3.range(0, maxExp + 1).map((e) => 10 ** e)].filter((t) => t >= lo && t <= hi)
  return ticks.length >= 2 ? ticks : [lo, hi]
}
```

In `weeklyChart.ts`:

```ts
// before
export const MIN_CHART_WIDTH = 320
export const NARROW_BREAKPOINT = 600
export const NARROW_CHART_HEIGHT = 320
// ...
export const chartHeightFor = (width: number): number =>
  width < NARROW_BREAKPOINT ? NARROW_CHART_HEIGHT : CHART_HEIGHT

// after
import { CHART_MARGINS, ChartFrame, chartHeightFor, createChartFrame, drawXAxis, drawYAxis, MIN_CHART_WIDTH } from './chartScaffold'
export { chartHeightFor, MIN_CHART_WIDTH, NARROW_BREAKPOINT, NARROW_CHART_HEIGHT } from './chartScaffold'
```

In `ecdfChart.ts`, delete the local `logTickValues`, import it from `./chartScaffold`, and add `export { logTickValues } from './chartScaffold'`.

### 2. `utils/scatter.ts`: pure data shaping

```ts
import * as d3 from 'd3'
import { CommitRow } from '../types/commit.types'
import { isFiniteNumber } from './ecdf'
import { shortOid, UNKNOWN_AUTHOR } from './summaryStats'

export const NO_DATE = 'No date'

export interface ScatterPoint {
  /** Position of the row in `commits`. Stable key and tie-breaker. */
  index: number
  oid: string
  shortOid: string
  /** The author, or UNKNOWN_AUTHOR when null or blank. */
  author: string
  /** Null when missing or not a parseable date. */
  date: Date | null
  additions: number
  deletions: number
  changedFiles: number
}

export interface ScatterData {
  points: ScatterPoint[]
  /** Rows dropped because additions, deletions or changedFiles was not a finite, non-negative number. */
  skippedCount: number
}

const isCount = (v: unknown): v is number => isFiniteNumber(v) && v >= 0

const parseDate = (v: unknown): Date | null => {
  if (typeof v !== 'string') {
    return null
  }
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Never throws. Rows with a non-numeric metric are skipped and counted. */
export function toScatterPoints(commits: ReadonlyArray<CommitRow>): ScatterData {
  const points: ScatterPoint[] = []
  let skippedCount = 0
  commits.forEach((c, index) => {
    if (!isCount(c.additions) || !isCount(c.deletions) || !isCount(c.changedFiles)) {
      skippedCount += 1
      return
    }
    points.push({
      index,
      oid: typeof c.oid === 'string' ? c.oid : '',
      shortOid: shortOid(c.oid),
      author: typeof c.author === 'string' && c.author.trim() !== '' ? c.author : UNKNOWN_AUTHOR,
      date: parseDate(c.date),
      additions: c.additions,
      deletions: c.deletions,
      changedFiles: c.changedFiles,
    })
  })
  return { points, skippedCount }
}

const formatCount = d3.format(',')
const formatDate = d3.utcFormat('%b %-d, %Y') // UTC, matching CommitsPerWeek

export interface TooltipContent {
  title: string
  rows: { label: string; value: string }[]
}

export function scatterTooltipContent(p: ScatterPoint): TooltipContent {
  return {
    title: `Commit ${p.shortOid}`,
    rows: [
      { label: 'Author', value: p.author },
      { label: 'Date', value: p.date ? formatDate(p.date) : NO_DATE },
      { label: 'Additions', value: formatCount(p.additions) },
      { label: 'Deletions', value: formatCount(p.deletions) },
      { label: 'Changed files', value: formatCount(p.changedFiles) },
    ],
  }
}

/** Accessible name for a point. `linked` adds the new-tab hint. */
export function pointAriaLabel(p: ScatterPoint, linked: boolean): string {
  const { title, rows } = scatterTooltipContent(p)
  const details = rows.map((r) => `${r.label}: ${r.value}`).join(', ')
  return `${title}. ${details}.${linked ? ' Opens on GitHub in a new tab.' : ''}`
}

/** Point indices in keyboard order: additions, then deletions, then original order. Left-to-right reading. */
export function keyboardOrder(points: ReadonlyArray<ScatterPoint>): number[] {
  return d3.range(points.length).sort((a, b) =>
    points[a].additions - points[b].additions
    || points[a].deletions - points[b].deletions
    || points[a].index - points[b].index)
}

/** Point indices in paint order: largest bubbles first so small ones stay on top and hoverable. */
export function drawOrder(points: ReadonlyArray<ScatterPoint>): number[] {
  return d3.range(points.length).sort((a, b) =>
    points[b].changedFiles - points[a].changedFiles || points[a].index - points[b].index)
}

/** Up to three distinct changed-files values for the size legend: 1, about half the max, and the max. */
export function sizeLegendValues(maxFiles: number): number[] {
  if (!(maxFiles >= 1)) {
    return []
  }
  return Array.from(new Set([1, Math.round(maxFiles / 2), maxFiles])).filter((v) => v >= 1).sort((a, b) => a - b)
}
```

Note: `keyboardOrder`/`drawOrder` return indices into `points` (array positions), not `ScatterPoint.index` (the row position in `commits`). All component state uses array positions.

### 3. `services/scatterChart.ts`: layout and axes renderer

```ts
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
    width: w, height, innerWidth, innerHeight, margins,
    x, y, r, domain,
    xTicks: ticksFor(x, innerWidth),
    yTicks: ticksFor(y, innerHeight),
    maxFiles,
  }
}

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
```

Log mode uses the same `scaleSymlog().constant(LOG_OFFSET)` as the ECDF chart, where `LOG_OFFSET = 1` (`utils/binning.ts`) is the documented offset that maps 0 to the axis origin (Requirement 1.4).

### 4. `components/CommitSizeScatter.tsx`

Structure, top to bottom:

1. `ScaleToggle` (reused).
2. A one-line description: "Each point is a commit. Points above the dashed line deleted more lines than they added."
3. `ChartCoverageNote` with `subject="plot"` → "This plot covers the latest N commits only." when `hasNextPage` (Requirement 3.4).
4. A skipped note when `skippedCount > 0`: "N commit(s) with missing size values are not shown."
5. The chart: `<svg viewBox>` containing the D3 `<g ref>` for axes, an interaction `<g>` wrapping the memoized `ScatterPoints`, and a highlight ring.
6. `ChartTooltip` (reused) with the active point's content.
7. A size legend: three sample circles from `layout.r` and the text "Bubble area grows with files changed".

Key code:

```tsx
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import React, { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useContainerWidth } from '../hooks/useContainerWidth'
import { CHART_WIDTH } from '../services/chartScaffold'
import {
  createScatterLayout, POINT_COLOR, POINT_OPACITY, renderScatterAxes, ScatterLayout,
} from '../services/scatterChart'
import { useRepoStore } from '../stores/repoStore'
import { RepoGraphProps } from '../types/graph.types'
import { Status } from '../types/state.types'
import { BinScale } from '../utils/binning'
import {
  drawOrder, keyboardOrder, pointAriaLabel, ScatterPoint, scatterTooltipContent,
  sizeLegendValues, toScatterPoints,
} from '../utils/scatter'
import { buildCommitUrl } from '../utils/summaryStats'
import ChartCoverageNote from './ChartCoverageNote'
import ChartEmptyState from './ChartEmptyState'
import ChartTooltip from './ChartTooltip'
import ScaleToggle from './ScaleToggle'

const LABELS = { x: 'Lines added per commit', y: 'Lines deleted per commit' }

interface ScatterPointsProps {
  points: ScatterPoint[]
  order: number[] // paint order
  layout: ScatterLayout
  hrefs: (string | null)[]
  tabStop: number
}

/** Memoized: hover changes only the parent's `active` state, so this layer does not re-render. */
const ScatterPoints = memo(function ScatterPoints({ points, order, layout, hrefs, tabStop }: ScatterPointsProps) {
  const { x, y, r, margins } = layout
  return (
    <g className="scatter-points" transform={`translate(${margins.left}, ${margins.top})`}>
      {order.map((i) => {
        const p = points[i]
        const href = hrefs[i]
        const common = {
          'data-index': i,
          tabIndex: i === tabStop ? 0 : -1,
          'aria-label': pointAriaLabel(p, href !== null),
          className: 'scatter-point-target',
        }
        const circle = (
          <circle
            className="scatter-point"
            cx={x(p.additions)} cy={y(p.deletions)} r={r(p.changedFiles)}
            fill={POINT_COLOR} fillOpacity={POINT_OPACITY}
            stroke={POINT_COLOR} strokeOpacity={0.9} strokeWidth={1}
          />
        )
        return href
          ? <a key={`${p.oid}-${p.index}`} href={href} target="_blank" rel="noopener noreferrer" {...common}>{circle}</a>
          : <g key={`${p.oid}-${p.index}`} role="img" {...common}>{circle}</g>
      })}
    </g>
  )
})

const indexFrom = (target: EventTarget): number | null => {
  const el = (target as Element).closest?.('[data-index]')
  return el ? Number(el.getAttribute('data-index')) : null
}

const CommitSizeScatter: React.FC<RepoGraphProps> = ({ commits, hasNextPage, status }) => {
  const owner = useRepoStore((s) => s.owner)
  const repository = useRepoStore((s) => s.repository)
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [scale, setScale] = useState<BinScale>('linear')
  const [active, setActive] = useState<number | null>(null)   // shows the tooltip
  const [focused, setFocused] = useState<number | null>(null) // keeps the ring after Escape
  const [tabStop, setTabStop] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const axesRef = useRef<SVGGElement>(null)
  const tooltipId = useId()
  const width = useContainerWidth(container, CHART_WIDTH)

  const { points, skippedCount } = useMemo(() => toScatterPoints(commits), [commits])
  const kbOrder = useMemo(() => keyboardOrder(points), [points])
  const paintOrder = useMemo(() => drawOrder(points), [points])
  const hrefs = useMemo(
    () => points.map((p) => buildCommitUrl(owner, repository, p.oid)),
    [points, owner, repository],
  )
  const layout = useMemo(() => createScatterLayout(points, scale, width), [points, scale, width])

  useEffect(() => {
    if (axesRef.current && layout) {
      renderScatterAxes(axesRef.current, layout, LABELS)
    }
  }, [layout, status])

  useEffect(() => {
    setActive(null)
    setFocused(null)
    setTabStop(null)
  }, [points])

  if (status === Status.Pending) {
    return <CircularProgress sx={{ display: 'block', mx: 'auto', my: 8 }} />
  }
  if (commits.length === 0) {
    return <ChartEmptyState />
  }
  // ... skipped note element
  if (!layout) {
    return <Box><ChartEmptyState message="No commits with valid size values to display." />{skippedNote}</Box>
  }

  const effectiveTabStop = tabStop ?? kbOrder[0]

  const moveTo = (i: number) => {
    setTabStop(i)
    svgRef.current?.querySelector<SVGElement>(`[data-index="${i}"]`)?.focus() // onFocus sets active
  }

  const handleKeyDown = (e: React.KeyboardEvent<SVGGElement>) => {
    const current = indexFrom(e.target)
    if (current === null) {
      return
    }
    const pos = kbOrder.indexOf(current)
    const last = kbOrder.length - 1
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': moveTo(kbOrder[Math.min(last, pos + 1)]); break
      case 'ArrowLeft': case 'ArrowDown': moveTo(kbOrder[Math.max(0, pos - 1)]); break
      case 'Home': moveTo(kbOrder[0]); break
      case 'End': moveTo(kbOrder[last]); break
      case 'Escape': setActive(null); break
      default: return // Enter falls through to the native <a> activation
    }
    e.preventDefault()
  }

  const ring = focused ?? active
  const activePoint = active === null ? null : points[active]
  const tooltip = activePoint && scatterTooltipContent(activePoint)
  const px = (p: ScatterPoint) => layout.margins.left + layout.x(p.additions)
  const py = (p: ScatterPoint) => layout.margins.top + layout.y(p.deletions)

  return (
    // ... toggle, description, notes
    <Box ref={setContainer} sx={{ position: 'relative', width: '100%', minWidth: 0 }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ display: 'block', width: '100%', height: 'auto' }}
        role="group"
        aria-label={`Scatter plot of lines added versus lines deleted for ${points.length} commits. Bubble size shows files changed. Tab to the points, then use the arrow keys to move between commits and Enter to open one on GitHub.`}
        onPointerLeave={() => setActive(null)}
      >
        <g ref={axesRef} />
        <g
          onPointerOver={(e) => setActive(indexFrom(e.target))}
          onFocus={(e) => { const i = indexFrom(e.target); setActive(i); setFocused(i); if (i !== null) setTabStop(i) }}
          onBlur={() => { setActive(null); setFocused(null) }}
          onKeyDown={handleKeyDown}
        >
          <ScatterPoints points={points} order={paintOrder} layout={layout} hrefs={hrefs} tabStop={effectiveTabStop} />
        </g>
        {ring !== null && points[ring] && (
          <circle
            className="scatter-active"
            cx={px(points[ring])} cy={py(points[ring])} r={layout.r(points[ring].changedFiles) + 3}
            fill="none" stroke="#24292f" strokeWidth={2} pointerEvents="none"
          />
        )}
      </svg>
      <ChartTooltip
        id={tooltipId}
        open={tooltip !== null}
        leftPct={activePoint ? (px(activePoint) / layout.width) * 100 : 0}
        topPct={activePoint ? (py(activePoint) / layout.height) * 100 : 0}
      >
        {tooltip && (
          <>
            <strong>{tooltip.title}</strong>
            {tooltip.rows.map((row) => <div key={row.label}>{row.label}: {row.value}</div>)}
          </>
        )}
      </ChartTooltip>
    </Box>
    // ... size legend
  )
}

export default CommitSizeScatter
```

Size legend (after the chart box):

```tsx
const legendValues = sizeLegendValues(layout.maxFiles)
const legendR = legendValues.map((v) => layout.r(v))
const legendH = 2 * Math.max(0, ...legendR) + 2
// <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1 }}>
//   <svg aria-hidden="true" width={...} height={legendH}> one circle per value, same fill/opacity as points </svg>
//   <Typography variant="body2">Bubble area grows with files changed: {legendValues.join(', ')} files</Typography>
// </Stack>
```

Notes:
- The `<svg>` is `role="group"`, not `role="img"`, because it contains interactive children; `role="img"` would hide them from assistive technology.
- Only one point is in the Tab order (roving `tabindex`). Without it, a 1,000-commit plot would have 1,000 tab stops.
- Text in the tooltip, legend and `aria-label` is rendered by React as text nodes or attributes, never via `innerHTML` (Security NFR).
- Points whose `oid`, owner or repository fails `buildCommitUrl` validation render as a focusable `<g role="img">` with the same label but no link.

### 5. `components/AppRouter.tsx`: route

```tsx
import CommitSizeScatter from './CommitSizeScatter'
// ...
const CommitScatter = GraphPage(RepoCommits, CommitSizeScatter)
// ...
<Route
  path="/graphs/repo-commit-scatter"
  element={
    <RequireAuth>
      <CommitScatter />
    </RequireAuth>
  }
/>
```

### 6. `pages/homeCards.ts`: home-page card

```ts
export const homeCards: HomeCardConfig[] = [
  { id: 'adds-deletes', title: 'Adds / Deletes' },
  { id: 'changed-files', title: 'Changed Files' },
  { id: 'summary-stats', title: 'Summary Stats', to: '/graphs/repo-summary' },
  { id: 'commits-per-week', title: 'Commits per Week', to: '/graphs/repo-commits-per-week' },
  { id: 'commit-scatter', title: 'Commit Size Scatter', to: '/graphs/repo-commit-scatter' },
]
```

`HomePage` needs no change: it maps over `homeCards`, so the new card gets the same `DashboardCard` + `ChartErrorBoundary` + `PlaceholderChart` treatment as the others, with its title linking to the route. In the two-column grid at `md` and up, the fifth card sits alone in the left column of the third row; at `xs` all cards stack.

---

## Key Technical Decisions

- **Square-root radius with a non-zero minimum**: `d3.scaleSqrt().domain([0, max(1, maxFiles)]).range([MIN_RADIUS, maxRadius]).clamp(true)`. Square root makes area, not radius, grow with files changed. The 3 px floor keeps 0- and 1-file commits visible and hoverable, at the cost of area being only approximately proportional near zero; the legend shows actual sample sizes rather than claiming strict proportionality.
- **Domain starts at 0 and is padded by 5 % at the top**: this keeps (0, 0) at the origin (Requirement 3.3), guarantees a non-degenerate domain when all commits are identical (3.2), and falls back to `[0, 1]` when every value is zero.
- **Same log transform as the ECDF chart**: `scaleSymlog().constant(LOG_OFFSET)` with `LOG_OFFSET = 1` and decade ticks from the shared `logTickValues`, so zeros sit at the origin without NaN and both log charts read the same way (Requirement 1.4).
- **Paint order vs keyboard order**: large bubbles are painted first so small ones stay on top and reachable by pointer; keyboard order runs by additions then deletions so arrow keys move left to right.
- **Memoized points layer**: hover updates only `active`, which re-renders the tooltip and the highlight ring, not up to 1,000 `<a>` elements. Rerendering the points happens only on data, scale, width or tab-stop changes.
- **Responsive width via `useContainerWidth`**: as in `CommitsPerWeek`, the layout is computed at real pixel width (minimum 320, narrow height 320 below 600 px), with fewer ticks, `12k`-style labels and a 12 px maximum radius at narrow widths, so the chart stays legible at 360 px without horizontal scrolling.
- **Owner/repository from the store**: as decided in feature 009, the component reads `owner` and `repository` from `useRepoStore` rather than widening `RepoGraphProps`.
- **Home-page card**: a fifth `homeCards` entry links to the route, following the Summary Stats and Commits per Week cards. It uses the shared placeholder preview like the others rather than a live mini scatter, which would need repo data on the home page.

---

## Tests to Add

### `src/frontend/utils/__tests__/scatter.test.ts`

#### `toScatterPoints_ValidRows_MapsFieldsAndKeepsIndex`
- **Setup**: Two valid rows with 40-char oids, author `'octocat'`, date `'2024-01-08T10:00:00Z'`.
- **Assert**: Two points; `index` 0 and 1; `shortOid` is the first 7 characters; `date` is a `Date` equal to the input; `skippedCount` is 0.

#### `toScatterPoints_NonNumericValues_SkipsAndCountsRows`
- **Setup**: Rows cast via `as unknown as CommitRow` with `additions: NaN`, `deletions: null`, `changedFiles: '3'`, `additions: Infinity`, `deletions: -1`, plus one valid row.
- **Assert**: One point (the valid row, with its original `index`); `skippedCount` is 5; no throw.

#### `toScatterPoints_NullOrBlankAuthorAndBadDate_UsesUnknownAndNull`
- **Setup**: Rows with `author: null`, `author: '  '`, `date: null`, `date: 'not a date'`.
- **Assert**: `author` is `'Unknown'`; `date` is `null`.

#### `scatterTooltipContent_FullPoint_FormatsAllFields`
- **Setup**: Point with additions 1234, deletions 56, changedFiles 7, date 2024-01-08 UTC, author `'octocat'`.
- **Assert**: Title `'Commit abcdef1'`; rows exactly `Author: octocat`, `Date: Jan 8, 2024`, `Additions: 1,234`, `Deletions: 56`, `Changed files: 7`.

#### `scatterTooltipContent_NullAuthorAndDate_ShowsUnknownAndNoDate`
- **Setup**: Point built from a row with `author: null`, `date: null`.
- **Assert**: Author row `'Unknown'`; Date row `'No date'`.

#### `pointAriaLabel_Linked_IncludesDetailsAndNewTabHint`
- **Setup**: Same point, `linked` true then false.
- **Assert**: Contains `'Additions: 1,234'`; ends with `'Opens on GitHub in a new tab.'` only when linked.

#### `keyboardOrder_Points_SortsByAdditionsThenDeletionsThenIndex`
- **Setup**: Points (add, del) = (5, 1), (1, 9), (5, 0), (1, 9).
- **Assert**: `[1, 3, 2, 0]` (ties on both values keep original order).

#### `drawOrder_Points_LargestBubblesFirst`
- **Setup**: changedFiles `[1, 10, 4, 10]`.
- **Assert**: `[1, 3, 2, 0]`.

#### `sizeLegendValues_MaxTwelve_ReturnsOneSixTwelve`
- **Assert**: `sizeLegendValues(12)` is `[1, 6, 12]`; `sizeLegendValues(1)` is `[1]`; `sizeLegendValues(2)` is `[1, 2]`; `sizeLegendValues(0)` is `[]`.

### `src/frontend/services/__tests__/scatterChart.test.ts`

#### `createScatterLayout_NoPoints_ReturnsNull`
- **Assert**: `createScatterLayout([], 'linear', 800)` is `null`.

#### `createScatterLayout_Linear_SharesPaddedDomainFromZero`
- **Setup**: Points (add, del) = (10, 5), (300, 40).
- **Assert**: `x.domain()` equals `y.domain()`; domain starts at 0 and ends ≥ 315; `x(300)` < `innerWidth`; `xTicks` are all integers.

#### `createScatterLayout_AllValuesEqual_PadsDomainNonDegenerate`
- **Setup**: Three points at (7, 7) with changedFiles 2.
- **Assert**: `domain[1] > 7`; `x(7)` and `y(7)` are finite and strictly inside `(0, innerWidth)` / `(0, innerHeight)`.

#### `createScatterLayout_AllZero_UsesUnitDomainAndOrigin`
- **Setup**: Points at (0, 0).
- **Assert**: Domain `[0, 1]`; `x(0)` is 0; `y(0)` is `innerHeight`.

#### `createScatterLayout_LogScaleWithZeros_MapsZeroToOriginWithoutNaN`
- **Setup**: Points with additions/deletions in `{0, 1, 10, 300}`, scale `'log'`.
- **Assert**: `x(0)` is 0; `y(0)` is `innerHeight`; `x(10)` finite; `xTicks` and `yTicks` equal `[0, 1, 10, 100]`.

#### `createScatterLayout_RadiusScale_ClampsToMinAndMax`
- **Setup**: changedFiles `[0, 1, 4, 16]`, width 800.
- **Assert**: `r(0)` is `MIN_RADIUS`; `r(16)` is `MAX_RADIUS`; `r(1000)` is `MAX_RADIUS`; `r(1) < r(4) < r(16)`; and `r(4) - MIN_RADIUS` ≈ half of `r(16) - MIN_RADIUS` (square-root).

#### `createScatterLayout_NarrowWidth_UsesMinWidthNarrowHeightAndSmallerRadius`
- **Setup**: Width 200, then 360.
- **Assert**: Width 200 → `width` is `MIN_CHART_WIDTH`; both → `height` is `NARROW_CHART_HEIGHT`; `r(maxFiles)` is `NARROW_MAX_RADIUS`.

#### `formatCountTick_Values_UsesSeparatorsAndSiAbove1000`
- **Assert**: `0 → '0'`, `950 → '950'`, `12000 → '12k'`.

#### `renderScatterAxes_Layout_DrawsAxesLabelsAndLabelledDiagonal`
- **Setup**: Create `<svg><g/></svg>` and a layout from two points; call `renderScatterAxes`.
- **Assert**: `.axis--x` and `.axis--y` exist; axis label text contains the given labels; one `line.scatter-diagonal` from `(x(0), y(0))` to `(x(hi), y(hi))`; `text.scatter-diagonal-label` reads `'Additions = deletions'`.

#### `createScatterLayout_1000Points_LayoutAndAxesUnder50ms`
- **Setup**: 1,000 random rows → `toScatterPoints` → `createScatterLayout` → `renderScatterAxes`, timed with `performance.now()` (as `EcdfCommitSize_100Commits_ComputesAndDrawsUnder50ms` does).
- **Assert**: Elapsed < 50 ms.

### `src/frontend/components/__tests__/CommitSizeScatter.test.tsx`

`beforeEach` calls `resetStores()` (owner `facebook`, repository `react`) and sets `process.env.API_URL`. Rows use hex oids (`'a'.repeat(40)`, …) so links validate.

#### `CommitSizeScatter_Commits_RendersOnePointPerCommit`
- **Setup**: Four valid rows.
- **Assert**: Four `circle.scatter-point`; axis labels `'Lines added per commit'` and `'Lines deleted per commit'`; `'Additions = deletions'` is in the document.

#### `CommitSizeScatter_Rendered_PointsSizedByChangedFilesWithPartialOpacity`
- **Setup**: Rows with changedFiles 1 and 16.
- **Assert**: The 16-file circle's `r` > the 1-file circle's `r`; every circle has `fill-opacity` `POINT_OPACITY` (< 1); the legend text mentions `'Bubble area grows with files changed'`.

#### `CommitSizeScatter_PointFocused_ShowsTooltipWithCommitDetails`
- **Setup**: A row with `author: null`, `date: null`, additions 1234; focus its point via `act(() => el.focus())`.
- **Assert**: `role="tooltip"` contains `'Commit aaaaaaa'`, `'Author: Unknown'`, `'Date: No date'`, `'Additions: 1,234'`, `'Changed files: …'`; `circle.scatter-active` exists.

#### `CommitSizeScatter_PointHovered_ShowsTooltipAndHidesOnLeave`
- **Setup**: `fireEvent.pointerOver` on a point, then `fireEvent.pointerLeave` on the svg.
- **Assert**: Tooltip appears with that commit's short oid, then disappears.

#### `CommitSizeScatter_ValidRepo_PointLinksToCommitInNewTab`
- **Assert**: The point's `<a>` has `href` `https://github.com/facebook/react/commit/<oid>`, `target="_blank"` and `rel="noopener noreferrer"`.

#### `CommitSizeScatter_InvalidOid_RendersFocusablePointWithoutLink`
- **Setup**: A row with `oid: 'not-a-sha'`.
- **Assert**: The point is a `[data-index]` `<g>` with no `href`; focusing it still shows the tooltip.

#### `CommitSizeScatter_Keyboard_SingleTabStopAndArrowsMoveInAdditionsOrder`
- **Setup**: Rows with additions 30, 10, 20; `user.tab()`, then `{ArrowRight}`, `{End}`, `{Home}`, `{Escape}`.
- **Assert**: Exactly one `[data-index][tabindex="0"]`; Tab focuses the 10-addition point; ArrowRight moves focus to the 20-addition point and updates the tooltip; End/Home move to the 30/10 points; Escape removes the tooltip while focus and `circle.scatter-active` stay.

#### `CommitSizeScatter_LogScaleToggled_RedrawsWithDecadeTicks`
- **Setup**: Rows with additions up to 300; click `'Log'`.
- **Assert**: `.axis--x .tick text` includes `'1'`, `'10'`, `'100'`; point count unchanged; no `cx`/`cy` attribute contains `NaN`.

#### `CommitSizeScatter_ZeroAdditionsAndDeletions_DrawsPointAtOrigin`
- **Setup**: One row (0, 0, 1) plus one (10, 10, 1).
- **Assert**: The zero row's circle has `cx="0"` and `cy` equal to the layout's `innerHeight` (500 − 24 − 48 = 428 at the 800 px fallback width), in both linear and log scale.

#### `CommitSizeScatter_NoCommits_ShowsEmptyState`
- **Assert**: `role="status"` has `'No commits to display'`; no `.axis`; no `circle.scatter-point`.

#### `CommitSizeScatter_AllRowsInvalid_ShowsNoValidCommitsMessageAndSkippedNote`
- **Setup**: Two rows with `additions: NaN`.
- **Assert**: `'No commits with valid size values to display.'` and `'2 commits with missing size values are not shown.'`.

#### `CommitSizeScatter_HasNextPage_ShowsLatestNCommitsNote`
- **Assert**: With `hasNextPage` true: `'This plot covers the latest 4 commits only.'`; with false: no such text.

#### `CommitSizeScatter_Pending_ShowsSpinner`
- **Assert**: `role="progressbar"` is present and no empty state.

#### `CommitSizeScatter_HtmlInAuthor_RenderedAsText`
- **Setup**: A row with `author: '<img src=x onerror=alert(1)>'`; focus its point.
- **Assert**: Tooltip text contains the literal string; `container.querySelector('img')` is `null`.

#### `RepoCommits_ScatterRoute_FetchesAndRendersPoints`
- **Setup**: MSW handler for `/\/api\/repo\//` returning four rows and `hasNextPage: true`; render `<RepoCommits graphComponent={CommitSizeScatter} />` with `renderWithStores`.
- **Assert**: `'latest 4 commits'` appears and four `circle.scatter-point` are drawn.

### Changes to existing tests

#### `AppRouter_ScatterPathAuthenticated_RendersScatterPlot` (`components/__tests__/AppRouter.test.tsx`)
- **Setup**: `/api/user/me` returns a user; `/api/repo/` returns two rows; render at `/graphs/repo-commit-scatter`.
- **Assert**: `findByRole('group', { name: /scatter plot of lines added versus lines deleted/i })` resolves and two `circle.scatter-point` exist.

#### `HomePage_Renders_FiveCardsWithExpectedTitles` (renamed from `HomePage_Renders_FourCardsWithExpectedTitles`, `pages/__tests__/HomePage.test.tsx`)
- **Change**: Expect 5 `.MuiCard-root` instead of 4; the title loop over `homeCards` is unchanged.

#### `HomePage_OneChartThrows_OtherCardsStillRendered` (`pages/__tests__/HomePage.test.tsx`)
- **Change**: Expect 5 `.MuiCard-root` instead of 4 and 4 `img` instead of 3.

#### `HomePage_CommitScatterCard_LinksToScatterPage` (new, `pages/__tests__/HomePage.test.tsx`)
- **Setup**: `renderPage()`.
- **Assert**: The link named `'Commit Size Scatter'` has `href` `/graphs/repo-commit-scatter` and sits inside an `h2`.

`weeklyChart.test.ts` and `ecdfChart.test.ts` need no changes because the moved symbols are re-exported.

---

## Verification

```bash
# 1. Build passes
yarn build

# 2. Relevant test files pass
yarn test src/frontend/utils/__tests__/scatter.test.ts src/frontend/services/__tests__/scatterChart.test.ts src/frontend/components/__tests__/CommitSizeScatter.test.tsx src/frontend/components/__tests__/AppRouter.test.tsx src/frontend/pages/__tests__/HomePage.test.tsx src/frontend/services/__tests__/weeklyChart.test.ts src/frontend/services/__tests__/ecdfChart.test.ts

# 3. Full suite
yarn test

# 4. Lint
yarn lint
```

Manual checks with `yarn dev`, logged in:
- On the home page, a fifth "Commit Size Scatter" card appears; its title links to `/graphs/repo-commit-scatter`.

At `https://localhost:3000/graphs/repo-commit-scatter`:
- For `facebook/react`, about 100 bubbles appear with the dashed "Additions = deletions" diagonal and the note "This plot covers the latest 100 commits only."
- Toggling Log spreads small commits away from the origin; ticks read 0, 1, 10, 100, …
- Hovering a point shows the tooltip; clicking opens the commit on GitHub in a new tab. Tab focuses one point, arrow keys move through commits, Enter opens the focused commit.
- DevTools Performance panel while sweeping the pointer across the plot: frames stay under 16 ms (no long tasks from re-rendering points).
- In DevTools at 360 px width, axis labels and ticks are readable, bubbles are smaller, and the page has no horizontal scroll.
