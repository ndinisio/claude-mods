import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { InfoRow, Segmented, SettingGroup, SettingRow, Slider, Switch } from './claude-ui.tsx'

import type { Override, Route, RouterSettings } from '../types'
import { isUserPrompt } from './origin.tsx'

const P = 'model-router'
const PANE = 'model-router'
const DEFAULTS: RouterSettings = { isOn: false, level: 3, override: 'auto', escalate: true, judge: true }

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

// ─── Judging: Haiku picks the cheapest model and effort that still does the work well, for the
// task when a message arrives and again whenever the work moves into a new phase. ───
const LABELS = LADDER.map(([m, f]) => `${m}-${f}`)
const GUIDE = `haiku-low: trivial lookups, formatting, one-line answers. sonnet-low: simple, fully specified edits or commands. sonnet-medium: routine coding, single-file changes, running tests and reading results. sonnet-high: multi-step debugging, non-trivial changes across files. opus-high: hard reasoning, architecture, subtle or security-sensitive bugs. opus-xhigh: the hardest: novel design, deep investigations, work that already failed.`
const BIAS = ['', 'Quality comes first: when unsure, pick the stronger option.', 'Lean to quality: when unsure, pick the stronger option.',
  'Balance quality and usage.', 'Lean to saving usage, but never pick an option that would get the work wrong.',
  'Save as much usage as possible, but never pick an option that would get the work wrong.']
type Phase = 'explore' | 'edit' | 'verify' | 'run' | 'plan'
const PHASE_NAMES: Record<Phase, string> = { explore: 'reading and searching', edit: 'editing code', verify: 'testing and checking', run: 'running commands', plan: 'planning' }
const MIN_STEPS = 4    // calls between judgements, so short bursts don't cause switching
const MAX_JUDGES = 6   // judgements per turn, the first included

const turn = { task: '', phase: null as Phase | null, streak: [] as Phase[], recent: [] as string[], steps: 0, judges: 0, pending: null as Promise<Route | null> | null }

function phaseOf(e: any): Phase {
  const t = String(e.tool ?? '')
  const cmd = String(e.command ?? '')
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t)) return 'edit'
  if (/update_plan|TodoWrite|mark_chapter|ExitPlanMode|EnterPlanMode/.test(t)) return 'plan'
  if (/^(Read|Grep|Glob|LS|WebFetch|WebSearch|ToolSearch)$/.test(t) || /^Agent$/.test(t)) return 'explore'
  if (t === 'Bash') {
    if (/\b(test|pytest|jest|vitest|tsc|lint|validate|build|check|cargo (test|check)|go (test|vet))\b/.test(cmd)) return 'verify'
    if (/^\s*(cat|head|tail|sed -n|grep|rg|ls|find|git (log|status|diff|show)|wc)\b/.test(cmd)) return 'explore'
    return 'run'
  }
  return 'run'
}

function brief(e: any): string {
  const t = String(e.tool ?? '')
  const arg = e.file_path ?? e.path ?? e.pattern ?? e.command ?? e.query ?? e.url ?? ''
  return `${t}${arg ? ` ${String(arg).slice(0, 80)}` : ''}`
}

async function judge($: EngineInterface, s: RouterSettings, cur: Route | null, phase: Phase | null): Promise<Route | null> {
  const where = phase ? `The work just moved into a new phase: ${PHASE_NAMES[phase]}. Recent steps: ${turn.recent.slice(-6).join('; ')}.` : 'The work is about to start.'
  const text = `Pick the cheapest Claude model and effort that will still do the next stretch of this work as well as the strongest would. ${GUIDE}
${BIAS[s.level]}
${cur ? `Now on ${cur.model}-${cur.effort}. Changing model makes the new one re-read the whole conversation at full price, so keep the current model unless this phase clearly needs another; changing only effort is cheap.` : ''}
${where}
The task, as the user wrote it: ${turn.task.slice(0, 1500)}`
  try {
    const pick = await $.model.classify(text, LABELS, { model: 'haiku' })
    const at = pick ? LABELS.indexOf(pick) : -1
    if (at < 0) return null
    const [model, effort] = LADDER[at]!
    const size = sizeOf(turn.task)
    if (s.override !== 'auto') return { model: s.override, effort, size, isEscalated: false, isManual: true, phase: phase ?? undefined, isJudged: true }
    return { model, effort, size, isEscalated: false, isManual: false, phase: phase ?? undefined, isJudged: true }
  } catch { return null }
}

// The API answered with another model than the one asked for: stop routing and hand the switch to the user.
async function switchFailed($: EngineInterface, r: Route, got: string) {
  await update($, settings, x => ({ ...x, isOn: false }))
  await $.store.set('router-settings', await read($, settings))
  await update($, current, () => null)
  turn.pending = null; turn.task = ''
  $.ui.toast(`Router couldn't switch to ${cap(r.model)}: the API answered with ${got}. Routing is off. Run /model ${r.model} to switch yourself.`)
  $.ui.status(`Router off · /model ${r.model}`)
}

// After each tool call: note the phase; two calls in a row in a new one start a re-judgement.
async function notePhase($: EngineInterface, e: any) {
  const s = await read($, settings)
  if (!s.isOn || !s.judge || !turn.task) return
  const ph = phaseOf(e)
  turn.recent.push(brief(e)); if (turn.recent.length > 12) turn.recent.shift()
  turn.steps++
  turn.streak = turn.streak[turn.streak.length - 1] === ph ? [...turn.streak, ph] : [ph]
  const moved = ph !== turn.phase && (ph === 'plan' || turn.streak.length >= 2)
  if (!moved) return
  if (ph === 'plan') return // a plan update marks a boundary: judge on the next real phase
  turn.phase = ph
  if (turn.pending || turn.steps < MIN_STEPS || turn.judges >= MAX_JUDGES) return
  turn.steps = 0; turn.judges++
  turn.pending = judge($, s, await read($, current), ph)
}

// Before each model request: take a finished judgement, saying so when the model changes.
async function takeJudgement($: EngineInterface, waitMs: number) {
  if (!turn.pending) return
  const p = turn.pending
  const r = await Promise.race([p, $.clock.sleep(waitMs).then(() => undefined)]).catch(() => null)
  if (r === undefined) return // still thinking: keep the current route for this request
  turn.pending = null
  if (!r) return
  const cur = await read($, current)
  if (cur && cur.model === r.model && cur.effort === r.effort) return
  await update($, current, () => r)
  if (cur) $.ui.toast(`Router: ${label(r)}${r.phase ? ` for ${PHASE_NAMES[r.phase as Phase]}` : ''}`)
}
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
    if (!e.agentId) await takeJudgement($, e.index === 0 ? 8000 : 0) // the first request waits for the task's judgement
    const r = e.agentId ? null : await read($, current)
    const res = yield* next(r ? { ...e, model: r.model, effort: r.effort } : e)
    const got = String((res as any)?.usage?.model ?? '')
    if (r && got && !got.toLowerCase().includes(r.model)) await switchFailed($, r, got)
    return res
  })

  // Escalate on failure: two failed tool calls in a turn climb one rung.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) await notePhase($, e).catch(() => {})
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
        pinned ? `Pinned to ${cap(s.override)} · choose Auto to use the slider` : s.judge !== false ? 'How the judge leans when a task could go either way' : 'Moves between stronger and cheaper models for each message',
        Slider(els, 'router-level', 5, s.level - 1, null, i => save($, x => ({ ...x, level: i + 1, override: 'auto', isOn: true })),
          { labels: SLIDER_LABELS, value: levelText(s.level), disabled: off || pinned }),
        { stacked: true, disabled: off || pinned }),
      SettingRow(els, 'router-model', 'Model', 'Auto follows the slider; pick one to always use it',
        Segmented(els, 'router-m', [
          { value: 'auto', label: 'Auto' }, { value: 'haiku', label: 'Haiku' },
          { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' },
        ], s.override, v => save($, x => ({ ...x, override: v as Override })), off),
        { stacked: true, disabled: off }),
      SettingRow(els, 'router-judge', 'Judge each task and phase', 'Haiku picks the model and effort when you send a message, and again as the work moves from reading to editing to testing (a small Haiku call each time). Off: picks by message length',
        Switch(els, 'router-j', s.judge !== false, 'Judge each task and phase', () => save($, x => ({ ...x, judge: x.judge === false })), off),
        { disabled: off }),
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
      const plan = planned && planned.text === String(e.text ?? '') ? planned : null
      planned = null
      await update($, current, () => (s.isOn ? plan?.route ?? routeFor(s, e.text) : null))
      Object.assign(turn, { task: s.isOn ? String(e.text ?? '') : '', phase: null, streak: [], recent: [], steps: 0, judges: 0, pending: null })
      if (s.isOn && plan) { turn.judges = 1; turn.pending = plan.pending }
      else if (s.isOn && s.judge !== false && turn.task.trim()) { turn.judges = 1; turn.pending = judge($, s, null, null) }
    }
    return next(e)
}

// Before a message is sent: choose its route now, and tell Claude which model it will run on,
// because its built-in instructions only know the model picked in the picker.
let planned: { text: string; route: Route; pending: Promise<Route | null> | null } | null = null

export async function promptSubmit($: any, e: any, next: any) {
  planned = null
  if (!isUserPrompt(e)) return next(e)
  const s = await read($, settings)
  const text = String(e.text ?? '')
  if (!s.isOn || !text.trim()) return next(e)
  let route = routeFor(s, text)
  let pending: Promise<Route | null> | null = null
  if (s.judge !== false) {
    turn.task = text; turn.recent = []
    const p = judge($, s, null, null)
    const r = await Promise.race([p, $.clock.sleep(8000).then(() => undefined)]).catch(() => null)
    if (r) route = r
    else if (r === undefined) pending = p
  }
  planned = { text, route, pending }
  const note = `Model router: this reply runs on ${cap(route.model)} at ${route.effort} effort, whatever your built-in instructions say about your model. The router may move later steps to another model as the work changes, so don't claim a model name or effort from memory; the status line shows what is current.`
  return next({ ...e, context: [...(e.context ?? []), note] })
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
