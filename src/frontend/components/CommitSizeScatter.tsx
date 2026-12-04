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
const DESCRIPTION = 'Each point is a commit. Points above the dashed line deleted more lines than they added.'
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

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
        const { [i]: p } = points
        const { [i]: href } = hrefs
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

  // Points change: drop any stale active, focus or tab-stop indices.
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

  const skippedNote = skippedCount > 0 && (
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
      {plural(skippedCount, 'commit')} with missing size values {skippedCount === 1 ? 'is' : 'are'} not shown.
    </Typography>
  )

  if (!layout) {
    return (
      <Box>
        <ChartEmptyState message="No commits with valid size values to display." />
        {skippedNote}
      </Box>
    )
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

  // Size legend: one circle per sample value, laid out left to right.
  const legendValues = sizeLegendValues(layout.maxFiles)
  const legendDiameter = 2 * Math.max(0, ...legendValues.map((v) => layout.r(v))) + 2
  let legendCursor = 1
  const legendCircles = legendValues.map((v) => {
    const radius = layout.r(v)
    const cx = legendCursor + radius
    legendCursor += 2 * radius + 8
    return { v, radius, cx }
  })

  return (
    <Box>
      <Stack sx={{ mb: 2 }}>
        <ScaleToggle value={scale} onChange={setScale} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{DESCRIPTION}</Typography>
      <ChartCoverageNote hasNextPage={hasNextPage} count={commits.length} subject="plot" />
      {skippedNote}

      <Box ref={setContainer} sx={{ position: 'relative', width: '100%', minWidth: 0 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{ display: 'block', width: '100%', height: 'auto' }}
          role="group"
          aria-label={`Scatter plot of lines added versus lines deleted for ${points.length} commits. Bubble size shows files changed. Tab to the points, then use the arrow keys to move between commits and Enter to open one on GitHub.`}
          aria-describedby={active !== null ? tooltipId : undefined}
          onPointerLeave={() => setActive(null)}
        >
          <g ref={axesRef} />
          <g
            onPointerOver={(e) => setActive(indexFrom(e.target))}
            onFocus={(e) => {
              const i = indexFrom(e.target)
              setActive(i)
              setFocused(i)
              if (i !== null) {
                setTabStop(i)
              }
            }}
            onBlur={() => {
              setActive(null); setFocused(null)
            }}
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

      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1 }}>
        <svg aria-hidden="true" width={legendCursor} height={legendDiameter}>
          {legendCircles.map(({ v, radius, cx }) => (
            <circle
              key={v}
              cx={cx} cy={legendDiameter / 2} r={radius}
              fill={POINT_COLOR} fillOpacity={POINT_OPACITY}
              stroke={POINT_COLOR} strokeOpacity={0.9} strokeWidth={1}
            />
          ))}
        </svg>
        <Typography variant="body2">
          Bubble area grows with files changed: {legendValues.map((v) => plural(v, 'file')).join(', ')}.
        </Typography>
      </Stack>
    </Box>
  )
}

export default CommitSizeScatter
