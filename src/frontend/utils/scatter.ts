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

export const isCount = (v: unknown): v is number => isFiniteNumber(v) && v >= 0

export const parseDate = (v: unknown): Date | null => {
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
export const formatDate = d3.utcFormat('%b %-d, %Y') // UTC, matching CommitsPerWeek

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
    points[a].additions - points[b].additions ||
    points[a].deletions - points[b].deletions ||
    points[a].index - points[b].index)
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
