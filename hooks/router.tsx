import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { InfoRow, Segmented, SettingGroup, SettingRow, Slider, Switch } from './claude-ui.tsx'

import type { Override, Route, RouterSettings } from '../types'

const P = 'model-router'
const PANE = 'model-router'
const DEFAULTS: RouterSettings = { isOn: false, level: 3, override: 'auto', escalate: true }

const settings = atom({ plugin: 'mods', key: 'router-prefs' } as const, DEFAULTS)
const current = atom({ plugin: 'mods', key: 'router-current' } as const, null as Route | null)
const last = atom({ plugin: 'mods', key: 'router-last' } as const, null as Route | null)
const expanded = atom({ plugin: 'mods', key: 'router-menu' } as const, false)
const ACCENT = '#257de0' // Claude's accent blue (design system)
const toggleSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18" viewBox="0 0 36 20">` +
  `<rect x="0" y="0" width="36" height="20" rx="10" fill="${on ? ACCENT : 'rgba(127,127,127,0.32)'}"/>` +
  `<circle cx="${on ? 26 : 10}" cy="10" r="8" fill="#fff"/></svg>`
// Outline "route" icon: two nodes joined by a forked path.
const ICON =
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" ` +
  `stroke="#8A8A8A" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
  `<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="18" cy="18" r="2.2"/>` +
  `<path d="M6 15.8V12a4 4 0 0 1 4-4h5.8"/><path d="M8.2 18h7.6"/></svg>`
const failures = atom({ plugin: 'mods', key: 'router-failures' } as const, 0)

type Effort = Route['effort']
type Size = Route['size']

// Cheapest to strongest. Escalation climbs one rung.
const LADDER: [string, Effort][] = [
  ['haiku', 'low'],
  ['sonnet', 'low'],
  ['sonnet', 'medium'],
  ['sonnet', 'high'],
  ['opus', 'high'],
  ['opus', 'xhigh'],
]
// Efficiency 1 (Low) … 5 (High): rung for [small, medium, large] tasks.
const TABLE: Record<number, [number, number, number]> = {
  1: [4, 5, 5],
  2: [3, 4, 5],
  3: [2, 3, 4],
  4: [0, 2, 3],
  5: [0, 1, 1],
}
const LEVEL_NAMES = ['', 'Max quality', 'Quality', 'Balanced', 'Efficient', 'Max efficiency']
const SIZES: Size[] = ['small', 'medium', 'large']

const BIG = /\b(implement|build|refactor|architect\w*|design|migrat\w*|rewrite|debug\w*|investigat\w*|optimi[sz]\w*|integrat\w*|end[- ]to[- ]end|across|multiple files|codebase|entire|whole (app|project|repo)|feature|plan|security|performance|test suite)\b/i
const SMALL = /\b(typo|rename|what is|what's|quick(ly)?|small|one[- ]liner?|simple|explain|how do i|where is|list|show me|format|summari[sz]e|thanks?)\b/i
const RETRY = /\b(still (fail\w*|broken|not working|wrong)|didn'?t work|doesn'?t work|not fixed|try again|same error|that's wrong|wrong again)\b/i

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const label = (r: Pick<Route, 'model' | 'effort'>) => `${cap(r.model)} · ${r.effort}`

function sizeOf(text: string): Size {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  let score = 0
  const big = new Set((text.match(new RegExp(BIG.source, 'gi')) ?? []).map(w => w.toLowerCase())).size
  score += big >= 2 ? 3 : big * 2
  if (SMALL.test(text)) score -= 1
  if (words > 120) score += 2
  else if (words > 40) score += 1
  if (/```|Traceback|Error:|at .+:\d+:\d+/.test(text)) score += 1
  return score <= 0 ? 'small' : score >= 3 ? 'large' : 'medium'
}

function routeFor(s: RouterSettings, text: string): Route {
  const size = sizeOf(text)
  let rung = TABLE[s.level]![SIZES.indexOf(size)]!
  const isEscalated = s.escalate && RETRY.test(text)
  if (isEscalated) rung = Math.min(LADDER.length - 1, rung + 1)
  const [model, effort] = LADDER[rung]!
  if (s.override !== 'auto') return { model: s.override, effort, size, isEscalated, isManual: true }
  return { model, effort, size, isEscalated, isManual: false }
}

function bump(r: Route): Route {
  const at = LADDER.findIndex(([m, f]) => m === r.model && f === r.effort)
  if (r.isManual || at < 0 || at === LADDER.length - 1) return r
  const [model, effort] = LADDER[at + 1]!
  return { ...r, model, effort, isEscalated: true }
}

async function save($: EngineInterface, fn: (s: RouterSettings) => RouterSettings) {
  await update($, settings, fn)
  await $.store.set('router-settings', await read($, settings))
}

// Per-turn badges: TurnDuration rows bind to the route that finished before them.
const badges = new Map<string, Route>()

export const register: Register = on => {

  on('command.run', { command: 'router' }, async ($, e) => {
    const arg = String((e as { args?: string }).args ?? '').trim().toLowerCase()
    if (arg === 'on' || arg === 'off') await save($, s => ({ ...s, isOn: arg === 'on' }))
    else if (/^[1-5]$/.test(arg)) await save($, s => ({ ...s, level: Number(arg), isOn: true }))
    else if (['auto', 'haiku', 'sonnet', 'opus'].includes(arg)) await save($, s => ({ ...s, override: arg as Override }))
    else if (arg === 'escalate') await save($, s => ({ ...s, escalate: !s.escalate }))
    const s = await read($, settings)
    return {
      text: s.isOn
        ? `Auto routing on · Efficiency ${s.level}/5 (${LEVEL_NAMES[s.level]}) · model ${s.override === 'auto' ? 'auto' : cap(s.override)} · escalate ${s.escalate ? 'on' : 'off'}`
        : 'Auto routing off',
    }
  })

  // Pick the route once per main-thread turn.

  // Apply it to every model request of that turn.
  on('turn.step', async function* ($, e, next) {
    const r = e.agentId ? null : await read($, current)
    return yield* next(r ? { ...e, model: r.model, effort: r.effort } : e)
  })

  // Escalate on failure: two failed tool calls in a turn climb one rung.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || !('isError' in result) || !result.isError) return result
    const s = await read($, settings)
    const r = await read($, current)
    if (!s.isOn || !s.escalate || !r) return result
    const n = (await read($, failures)) + 1
    await update($, failures, () => n)
    if (n === 2) {
      const up = bump(r)
      if (up !== r) {
        await update($, current, () => up)
        $.ui.toast(`Escalated to ${label(up)} after repeated failures`)
      }
    }
    return result
  }).catch(($, e, next) => next(e))


  // Per-turn badge beside "Worked for …".
  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const row = await next(e)
    let r = badges.get(e.requestId)
    if (!r) {
      const l = await read($, last)
      if (!l) return row
      r = l
      badges.set(e.requestId, l)
    }
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        {row}
        <Text dimColor size="caption">
          {`${r.isManual ? '◆' : '✦'} ${label(r)}${r.isEscalated ? ' ↑' : ''}`}
        </Text>
      </Box>
    )
  })


  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const s = await read($, settings)
    if (!s.isOn) return next(e)
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, 'auto routing'] } })
  })

  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    if (e.props.row?.requestId !== PANE) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const s = await read($, settings)
    return (
      <Box flexDirection="column">
        {menuRows(s).map(r => (
          <Button key={r.key} label={r.label} onPress={() => void save($, r.apply)} />
        ))}
      </Box>
    )
  })

  // One slim rail row like "Remote Control", in Caffeinator's "Mods" section.
}

type Row = { key: string; label: string; apply: (s: RouterSettings) => RouterSettings }
function menuRows(s: RouterSettings): Row[] {
  const tick = (b: boolean) => (b ? '✓ ' : '   ')
  return [
    { key: 'power', label: s.isOn ? 'Turn off' : 'Turn on', apply: x => ({ ...x, isOn: !x.isOn }) },
    ...[1, 2, 3, 4, 5].map(n => ({ key: `lvl-${n}`, label: `${tick(s.level === n)}Efficiency: ${LEVEL_NAMES[n]}`, apply: (x: RouterSettings) => ({ ...x, level: n, isOn: true }) })),
    ...(['auto', 'haiku', 'sonnet', 'opus'] as Override[]).map(m => ({ key: `m-${m}`, label: `${tick(s.override === m)}Model: ${m === 'auto' ? 'Auto' : cap(m)}`, apply: (x: RouterSettings) => ({ ...x, override: m }) })),
    { key: 'esc', label: `${tick(s.escalate)}Escalate on failure`, apply: x => ({ ...x, escalate: !x.escalate }) },
  ]
}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
const SLIDER_LABELS = ['Max quality', '', 'Balanced', '', 'Max efficiency']
const rung = (i: number) => label({ model: LADDER[i]![0], effort: LADDER[i]![1] })
function levelText(level: number) {
  const [a, , c] = TABLE[level]!
  return a === c ? `${LEVEL_NAMES[level]} · ${rung(a)}` : `${LEVEL_NAMES[level]} · ${rung(a)} to ${rung(c)} by task size`
}

async function routerStatus($: any) {
  const s = await read($, settings)
  return !s.isOn ? 'Off · uses the model you pick'
    : s.override !== 'auto' ? `On · pinned to ${cap(s.override)}`
    : `On · ${LEVEL_NAMES[s.level]}`
}

export async function overview($: any, els: any) {
  const s = await read($, settings)
  return { status: await routerStatus($), control: Switch(els, 'router-o-s', s.isOn, 'Model router', () => save($, x => ({ ...x, isOn: !x.isOn }))) }
}

export async function page($: any, els: any) {
  const s = await read($, settings)
  const r = (await read($, current)) ?? (await read($, last))
  const pinned = s.override !== 'auto'
  const off = !s.isOn
  return [
    SettingGroup(els, 'router-g1', null, [
      SettingRow(els, 'router-on', 'Auto routing', await routerStatus($),
        Switch(els, 'router-switch', s.isOn, 'Auto routing', () => save($, x => ({ ...x, isOn: !x.isOn })))),
    ]),
    SettingGroup(els, 'router-g2', 'Routing', [
      SettingRow(els, 'router-lvl', 'Efficiency',
        pinned ? `Pinned to ${cap(s.override)} · choose Auto to use the slider` : 'Moves between stronger and cheaper models for each message',
        Slider(els, 'router-level', 5, s.level - 1, null, i => save($, x => ({ ...x, level: i + 1, override: 'auto', isOn: true })),
          { labels: SLIDER_LABELS, value: levelText(s.level), disabled: off || pinned }),
        { stacked: true, disabled: off || pinned }),
      SettingRow(els, 'router-model', 'Model', 'Auto follows the slider; pick one to always use it',
        Segmented(els, 'router-m', [
          { value: 'auto', label: 'Auto' }, { value: 'haiku', label: 'Haiku' },
          { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' },
        ], s.override, v => save($, x => ({ ...x, override: v as Override })), off),
        { stacked: true, disabled: off }),
      SettingRow(els, 'router-esc', 'Step up after failures', 'Retries a failed turn on a stronger model',
        Switch(els, 'router-e', s.escalate, 'Step up after failures', () => save($, x => ({ ...x, escalate: !x.escalate })), off),
        { disabled: off }),
    ]),
    SettingGroup(els, 'router-g3', 'Activity', [
      InfoRow(els, 'router-last-turn', 'Last turn', r ? label(r) : 'No turns yet'),
    ]),
  ]
}

// Run by the hub's single `session.start` hook (one module per plugin).
export async function sessionStart($: any, e: any, next: any) {
    const stored = (await $.store.get('router-settings')) as Partial<RouterSettings> | undefined
    if (stored) await update($, settings, s => ({ ...s, ...stored }))
    await $.command.register({
      name: 'router',
      description: 'Model router: on | off | 1-5 | auto | haiku | sonnet | opus | escalate',
    })
    const result = await next(e)
    // Open after the other rail widgets (Remote Control, Caffeinator) have taken their seats.
    return result
}

// Run by the hub's single `turn.start` hook (one module per plugin).
export async function turnStart($: any, e: any, next: any) {
    if (!e.agentId) {
      const s = await read($, settings)
      await update($, failures, () => 0)
      await update($, current, () => (s.isOn ? routeFor(s, e.text) : null))
    }
    return next(e)
}

// Run by the hub's single `turn.complete` hook (one module per plugin).
export async function turnComplete($: any, e: any, next: any) {
    if (!e.agentId) {
      const r = await read($, current)
      await update($, last, () => r)
      $.ui.status(r ? `Routed: ${label(r)}` : undefined)
    }
    return next(e)
}

// A few words for the Mods bar above the prompt.
export async function glance($: any): Promise<string> {
  const s = await read($, settings)
  if (!s.isOn) return ''
  const r = (await read($, current)) ?? (await read($, last))
  return s.override !== 'auto' ? cap(s.override) : r ? `Auto · ${cap(r.model)}` : 'Auto routing'
}
