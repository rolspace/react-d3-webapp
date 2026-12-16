import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import FormLabel from '@mui/material/FormLabel'
import Stack from '@mui/material/Stack'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import React, { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useContainerWidth } from '../hooks/useContainerWidth'
import {
  anchorFor, BeeswarmLayout, createBeeswarmLayout, DOT_COLOR, renderBeeswarmAxes,
} from '../services/beeswarmChart'
import { CHART_WIDTH } from '../services/chartScaffold'
import { useRepoStore } from '../stores/repoStore'
import { RepoGraphProps } from '../types/graph.types'
import { Status } from '../types/state.types'
import {
  BEESWARM_METRIC_ORDER, BEESWARM_METRICS, beeswarmAriaLabel, BeeswarmMetric, BeeswarmPoint,
  beeswarmTooltipContent, toBeeswarmPoints, valueOrder,
} from '../utils/beeswarm'
import { BinScale } from '../utils/binning'
import { buildCommitUrl } from '../utils/summaryStats'
import ChartCoverageNote from './ChartCoverageNote'
import ChartEmptyState from './ChartEmptyState'
import ChartTooltip from './ChartTooltip'
import ScaleToggle from './ScaleToggle'

const LARGEST_LABEL_OFFSET = 4 // px above the largest dot
const RING_OFFSET = 3
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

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
        const { [i]: pos } = positions
        const { [i]: href } = hrefs
        const common = {
          'data-index': i,
          tabIndex: i === tabStop ? 0 : -1,
          'aria-label': beeswarmAriaLabel(p, metric, { linked: href !== null, largest: i === largestIndex }),
          className: 'beeswarm-dot-target',
        }
        const circle = (
          <circle className="beeswarm-dot" cx={pos.x} cy={pos.y} r={radius} fill={DOT_COLOR} fillOpacity={0.8} />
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

const CommitSizeBeeswarm: React.FC<RepoGraphProps> = ({ commits, hasNextPage, status }) => {
  const owner = useRepoStore((s) => s.owner)
  const repository = useRepoStore((s) => s.repository)
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [metric, setMetric] = useState<BeeswarmMetric>('linesChanged')
  const [scale, setScale] = useState<BinScale>('log')
  const [active, setActive] = useState<number | null>(null)   // shows the tooltip
  const [focused, setFocused] = useState<number | null>(null) // keeps the ring after Escape
  const [tabStop, setTabStop] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const axesRef = useRef<SVGGElement>(null)
  const tooltipId = useId()
  const metricLabelId = useId()
  const width = useContainerWidth(container, CHART_WIDTH)

  const { points, skippedCount } = useMemo(() => toBeeswarmPoints(commits, metric), [commits, metric])
  const order = useMemo(() => valueOrder(points), [points])
  const hrefs = useMemo(
    () => points.map((p) => buildCommitUrl(owner, repository, p.oid)),
    [points, owner, repository],
  )
  // Computed once per data, metric, scale or width change, never per frame.
  const layout = useMemo(() => createBeeswarmLayout(points, scale, width), [points, scale, width])
  const { [metric]: { axisLabel, valueLabel } } = BEESWARM_METRICS

  useEffect(() => {
    if (axesRef.current && layout) {
      renderBeeswarmAxes(axesRef.current, layout, axisLabel)
    }
  }, [layout, axisLabel, status])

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

  const controls = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={4} sx={{ alignItems: 'flex-start', mb: 2 }}>
      <Stack>
        <FormLabel id={metricLabelId}>Metric</FormLabel>
        <ToggleButtonGroup
          aria-labelledby={metricLabelId}
          exclusive
          size="small"
          value={metric}
          onChange={(_, next: BeeswarmMetric | null) => {
            if (next) {
              setMetric(next)
            }
          }}
        >
          {BEESWARM_METRIC_ORDER.map((m) => (
            <ToggleButton key={m} value={m}>{BEESWARM_METRICS[m].label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>
      <ScaleToggle value={scale} onChange={setScale} />
    </Stack>
  )

  const skippedNote = skippedCount > 0 && (
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
      {plural(skippedCount, 'commit')} without a valid {valueLabel.toLowerCase()} value
      {skippedCount === 1 ? ' is' : ' are'} not shown.
    </Typography>
  )

  if (!layout) {
    return (
      <Box>
        {controls}
        <ChartEmptyState message="No commits with a valid value for this metric." />
        {skippedNote}
      </Box>
    )
  }

  const effectiveTabStop = tabStop ?? order[0]

  const moveTo = (i: number) => {
    setTabStop(i)
    svgRef.current?.querySelector<SVGElement>(`[data-index="${i}"]`)?.focus() // onFocus sets active
  }

  const handleKeyDown = (e: React.KeyboardEvent<SVGGElement>) => {
    const current = indexFrom(e.target)
    if (current === null) {
      return
    }
    const pos = order.indexOf(current)
    const last = order.length - 1
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': moveTo(order[Math.min(last, pos + 1)]); break
      case 'ArrowLeft': case 'ArrowDown': moveTo(order[Math.max(0, pos - 1)]); break
      case 'Home': moveTo(order[0]); break
      case 'End': moveTo(order[last]); break
      case 'Escape': setActive(null); break
      default: return // Enter falls through to the native <a> activation
    }
    e.preventDefault()
  }

  const { margins, centreY, positions, radius } = layout
  const px = (i: number) => margins.left + positions[i].x
  const py = (i: number) => margins.top + centreY + positions[i].y
  const ring = focused ?? active
  const activePoint = active === null ? null : points[active]
  const tooltip = activePoint && beeswarmTooltipContent(activePoint, metric)
  const { largestIndex: largest } = layout

  return (
    <Box>
      {controls}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Each dot is a commit, placed by {axisLabel.toLowerCase()}. Dots are stacked so none overlap. Dashed lines
        mark the median and 90th percentile.
      </Typography>
      <ChartCoverageNote hasNextPage={hasNextPage} count={commits.length} subject="plot" />
      {skippedNote}
      {layout.crowded && scale === 'linear' && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Many commits have similar values. Switch to Log to spread them out.
        </Typography>
      )}

      <Box ref={setContainer} sx={{ position: 'relative', width: '100%', minWidth: 0 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{ display: 'block', width: '100%', height: 'auto' }}
          role="group"
          aria-label={`Beeswarm plot of ${valueLabel.toLowerCase()} for ${points.length} commits. Each dot is a commit. Tab to the dots, then use the arrow keys to move between commits and Enter to open one on GitHub.`}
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
              setActive(null)
              setFocused(null)
            }}
            onKeyDown={handleKeyDown}
          >
            <BeeswarmDots points={points} metric={metric} layout={layout} hrefs={hrefs} tabStop={effectiveTabStop} />
          </g>
          {largest !== null && (
            <text
              className="beeswarm-largest-label"
              aria-hidden="true"
              x={px(largest)}
              y={py(largest) - radius - LARGEST_LABEL_OFFSET}
              textAnchor={anchorFor(positions[largest].x, layout.innerWidth)}
              fontSize="0.75rem"
              fill="#24292f"
              stroke="#ffffff"
              strokeWidth={3}
              paintOrder="stroke"
              pointerEvents="none"
            >
              {points[largest].shortOid}
            </text>
          )}
          {ring !== null && points[ring] && (
            <circle
              className="beeswarm-active"
              cx={px(ring)} cy={py(ring)} r={radius + RING_OFFSET}
              fill="none" stroke="#24292f" strokeWidth={2} pointerEvents="none"
            />
          )}
        </svg>
        <ChartTooltip
          id={tooltipId}
          open={tooltip !== null}
          leftPct={active !== null ? (px(active) / layout.width) * 100 : 0}
          topPct={active !== null ? (py(active) / layout.height) * 100 : 0}
        >
          {tooltip && (
            <>
              <strong>{tooltip.title}</strong>
              {tooltip.rows.map((row) => <div key={row.label}>{row.label}: {row.value}</div>)}
            </>
          )}
        </ChartTooltip>
      </Box>
    </Box>
  )
}

export default CommitSizeBeeswarm
