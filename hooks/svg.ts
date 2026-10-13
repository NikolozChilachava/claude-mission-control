import type { AgentState, Tokens } from '../types'
import { approxUsd, clip, escapeXml, fmtDuration, fmtTokens, fmtUsd, runMs, shortModel, totalTokens } from './core'
import type { TreeRow } from './core'

/**
 * The SVG panels the pane draws where the surface has an `Svg` element (the
 * desktop app, VS Code, mobile). Each is a static picture built from recorded
 * state: no script, no animation, no external reference. `alt` says in words
 * everything the picture shows, for a reader or a surface that cannot draw it.
 */
export type Picture = { source: string; alt: string; width: number; height: number }

/** The web dashboard's palette, so the two interfaces read as one product. */
export const PALETTE = {
  panelTop: '#121c27',
  panelBottom: '#0d1620',
  border: '#26313f',
  rule: '#202d3a',
  text: '#e6ebf2',
  muted: '#8290a1',
  faint: '#5f7384',
  track: '#273442',
  mint: '#6df3c2',
  blue: '#8dc4fa',
  violet: '#aea1ff',
  orange: '#fbc48e',
  indigo: '#7d83ee',
  red: '#f08a8a',
  amber: '#e5b06b',
} as const

const WIDTH = 560
const FONT = `font-family="ui-sans-serif,system-ui,-apple-system,'Segoe UI',Arial,sans-serif"`
const MONO = `font-family="ui-monospace,SFMono-Regular,Consolas,monospace"`

const STATE_COLOR: Record<AgentState, string> = {
  running: PALETTE.mint,
  done: PALETTE.indigo,
  stopped: PALETTE.amber,
  failed: PALETTE.red,
}

const STATE_WORD: Record<AgentState, string> = {
  running: 'running',
  done: 'done',
  stopped: 'stopped',
  failed: 'failed',
}

function frame(height: number, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">` +
    `<defs><linearGradient id="mc-panel" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${PALETTE.panelTop}"/><stop offset="1" stop-color="${PALETTE.panelBottom}"/>` +
    `</linearGradient></defs>` +
    `<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${height - 1}" rx="12" fill="url(#mc-panel)" stroke="${PALETTE.border}"/>` +
    body +
    `</svg>`
  )
}

function text(x: number, y: number, value: string, attrs: string): string {
  return `<text x="${x}" y="${y}" ${attrs}>${escapeXml(value)}</text>`
}

function num(n: number): string {
  return String(Math.round(n * 10) / 10)
}

export type Stat = { label: string; value: string; note: string; color: string }

/** The headline tiles: one figure each, with what it counts underneath. */
export function statsSvg(stats: Stat[], isLive: boolean): Picture {
  const height = 96
  const shown = stats.slice(0, 4)
  const tile = (WIDTH - 24) / Math.max(1, shown.length)
  const tiles = shown
    .map((stat, i) => {
      const x = 12 + i * tile
      const rule = i === 0 ? '' : `<line x1="${num(x)}" y1="22" x2="${num(x)}" y2="${height - 18}" stroke="${PALETTE.rule}"/>`
      return (
        rule +
        `<rect x="${num(x + 14)}" y="20" width="18" height="3" rx="1.5" fill="${stat.color}"/>` +
        text(x + 14, 40, stat.label.toUpperCase(), `${FONT} font-size="9" font-weight="700" letter-spacing="1.3" fill="${PALETTE.muted}"`) +
        text(x + 14, 66, stat.value, `${FONT} font-size="22" font-weight="700" fill="${PALETTE.text}"`) +
        text(x + 14, 82, stat.note, `${FONT} font-size="9" fill="${PALETTE.faint}"`)
      )
    })
    .join('')
  const led = `<circle cx="${WIDTH - 20}" cy="18" r="3.5" fill="${isLive ? PALETTE.mint : PALETTE.faint}"/>`
  return {
    source: frame(height, tiles + led),
    alt: `${isLive ? 'Live' : 'Idle'}. ` + shown.map(stat => `${stat.label}: ${stat.value} (${stat.note})`).join('. '),
    width: WIDTH,
    height,
  }
}

/**
 * The fleet: the main session and every agent under it, indented by who
 * spawned whom, each with its state, model, run time and its span on one
 * shared time axis from the first agent's start to now.
 */
export function fleetSvg(rows: TreeRow[], now: number, mainModel: string): Picture {
  const max = 12
  const shown = rows.slice(0, max)
  const hidden = rows.length - shown.length
  const rowH = 34
  const top = 44
  const height = top + shown.length * rowH + (hidden > 0 ? 26 : 10)

  const starts = shown.map(row => row.card.startedAt)
  const axisStart = starts.length > 0 ? Math.min(...starts) : now
  const span = Math.max(1, now - axisStart)
  const axisX = 300
  const axisW = WIDTH - axisX - 74

  const head =
    `<rect x="14" y="13" width="9" height="9" rx="2" fill="none" stroke="${PALETTE.mint}" stroke-width="1.4" transform="rotate(45 18.5 17.5)"/>` +
    text(32, 22, 'MAIN SESSION', `${FONT} font-size="10" font-weight="700" letter-spacing="1.4" fill="${PALETTE.text}"`) +
    text(128, 22, shortModel(mainModel), `${FONT} font-size="10" fill="${PALETTE.muted}"`) +
    text(axisX, 22, 'TIMELINE', `${FONT} font-size="9" font-weight="700" letter-spacing="1.3" fill="${PALETTE.faint}"`) +
    text(axisX + axisW, 22, fmtDuration(span), `${MONO} font-size="9" text-anchor="end" fill="${PALETTE.faint}"`) +
    `<line x1="14" y1="32" x2="${WIDTH - 14}" y2="32" stroke="${PALETTE.rule}"/>`

  const body = shown
    .map((row, i) => {
      const card = row.card
      const depth = Math.min(row.depth, 5)
      const y = top + i * rowH
      const x = 22 + depth * 16
      const color = STATE_COLOR[card.status]
      const elbow = `<path d="M${x - 9} ${y - 6} V${y + 11} H${x - 3}" fill="none" stroke="${PALETTE.border}" stroke-width="1.2"/>`
      const room = Math.max(8, 30 - depth * 2)
      const from = axisX + ((card.startedAt - axisStart) / span) * axisW
      const until = axisX + (((card.endedAt ?? now) - axisStart) / span) * axisW
      const barW = Math.max(3, until - from)
      const detail =
        card.status === 'running' && card.current !== '' ? card.current : `${STATE_WORD[card.status]} · ${shortModel(card.model)}`
      return (
        elbow +
        `<circle cx="${x + 3}" cy="${y + 11}" r="4" fill="${color}"/>` +
        text(x + 13, y + 15, clip(card.name, room), `${FONT} font-size="12" font-weight="600" fill="${PALETTE.text}"`) +
        text(x + 13, y + 28, clip(detail, room + 8), `${FONT} font-size="9" fill="${PALETTE.muted}"`) +
        `<rect x="${axisX}" y="${y + 8}" width="${axisW}" height="6" rx="3" fill="${PALETTE.track}"/>` +
        `<rect x="${num(from)}" y="${y + 8}" width="${num(Math.min(barW, axisX + axisW - from))}" height="6" rx="3" fill="${color}"/>` +
        text(WIDTH - 16, y + 15, fmtDuration(runMs(card, now)), `${MONO} font-size="10" text-anchor="end" fill="${PALETTE.text}"`)
      )
    })
    .join('')

  const more =
    hidden > 0
      ? text(22, top + shown.length * rowH + 12, `+${hidden} more in the list below`, `${FONT} font-size="10" fill="${PALETTE.faint}"`)
      : ''

  return {
    source: frame(height, head + body + more),
    alt:
      `Main session on ${shortModel(mainModel)} with ${rows.length} agent${rows.length === 1 ? '' : 's'}. ` +
      shown
        .map(
          row =>
            `${'Nested '.repeat(Math.min(row.depth, 5))}${row.card.name}: ${STATE_WORD[row.card.status]}, ${shortModel(row.card.model)}, ${fmtDuration(runMs(row.card, now))}`,
        )
        .join('. '),
    width: WIDTH,
    height,
  }
}

/** Task progress as recorded: completed over total. Never drawn without tasks. */
export function progressSvg(done: number, total: number, percent: number): Picture {
  const height = 62
  const trackW = WIDTH - 36
  const fillW = total > 0 ? Math.max(0, Math.min(1, done / total)) * trackW : 0
  const body =
    `<defs><linearGradient id="mc-fill" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0" stop-color="#50bdaf"/><stop offset="1" stop-color="#8aefd0"/></linearGradient></defs>` +
    text(18, 27, `${percent}%`, `${FONT} font-size="20" font-weight="700" fill="${PALETTE.text}"`) +
    text(WIDTH - 18, 26, `${done} of ${total} tasks completed`, `${FONT} font-size="11" text-anchor="end" fill="${PALETTE.muted}"`) +
    `<rect x="18" y="40" width="${trackW}" height="8" rx="4" fill="${PALETTE.track}"/>` +
    (fillW > 0 ? `<rect x="18" y="40" width="${num(Math.max(8, fillW))}" height="8" rx="4" fill="url(#mc-fill)"/>` : '')
  return {
    source: frame(height, body),
    alt: `${done} of ${total} recorded tasks completed, ${percent}%.`,
    width: WIDTH,
    height,
  }
}

export type TokenRow = { label: string; tokens: Tokens; cost: number | null }

const KINDS: { key: keyof Tokens; label: string; color: string }[] = [
  { key: 'input', label: 'Input', color: PALETTE.mint },
  { key: 'output', label: 'Output', color: PALETTE.blue },
  { key: 'cacheRead', label: 'Cache read', color: PALETTE.violet },
  { key: 'cacheWrite', label: 'Cache write', color: PALETTE.orange },
]

/** Tokens per loop as stacked bars on one scale, with the estimated cost beside each. */
export function tokensSvg(rows: TokenRow[]): Picture {
  const max = 10
  const shown = rows.slice(0, max)
  const rowH = 30
  const top = 40
  const height = top + shown.length * rowH + 8
  const barX = 150
  const barW = WIDTH - barX - 132
  const peak = Math.max(1, ...shown.map(row => totalTokens(row.tokens)))

  let legendX = 18
  const legend = KINDS.map(kind => {
    const at = legendX
    legendX += 26 + kind.label.length * 6
    return (
      `<rect x="${at}" y="14" width="8" height="8" rx="2" fill="${kind.color}"/>` +
      text(at + 13, 22, kind.label, `${FONT} font-size="10" fill="${PALETTE.muted}"`)
    )
  }).join('')

  const body = shown
    .map((row, i) => {
      const y = top + i * rowH
      const total = totalTokens(row.tokens)
      let x = barX
      const parts = KINDS.map(kind => {
        const w = (row.tokens[kind.key] / peak) * barW
        const part = w > 0 ? `<rect x="${num(x)}" y="${y + 3}" width="${num(Math.max(1, w))}" height="10" fill="${kind.color}"/>` : ''
        x += w
        return part
      }).join('')
      return (
        text(18, y + 13, clip(row.label, 20), `${FONT} font-size="11" font-weight="600" fill="${PALETTE.text}"`) +
        `<rect x="${barX}" y="${y + 3}" width="${barW}" height="10" rx="2" fill="${PALETTE.track}"/>` +
        parts +
        text(WIDTH - 74, y + 13, fmtTokens(total), `${MONO} font-size="10" text-anchor="end" fill="${PALETTE.text}"`) +
        text(WIDTH - 16, y + 13, approxUsd(row.cost), `${MONO} font-size="10" text-anchor="end" fill="${PALETTE.muted}"`)
      )
    })
    .join('')

  return {
    source: frame(height, legend + body),
    alt:
      'Tokens per loop. ' +
      shown
        .map(row => {
          const t = row.tokens
          const cost = row.cost === null ? 'no list price' : `about ${fmtUsd(row.cost)}`
          return `${row.label}: ${fmtTokens(totalTokens(t))} tokens (input ${fmtTokens(t.input)}, output ${fmtTokens(t.output)}, cache read ${fmtTokens(t.cacheRead)}, cache write ${fmtTokens(t.cacheWrite)}), ${cost}`
        })
        .join('. '),
    width: WIDTH,
    height,
  }
}
