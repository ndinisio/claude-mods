import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { InfoRow, RangeSlider, SettingGroup, SettingRow, Slider, Switch } from './claude-ui.tsx'

import type { Pressure, Route, RouterSettings } from '../types'
import { isUserPrompt } from './origin.tsx'

const DEFAULTS: RouterSettings = { isOn: false, level: 3, override: 'auto', escalate: true, judge: true, floor: 0, ceil: 5 }

const settings = atom({ plugin: 'mods', key: 'router-prefs' } as const, DEFAULTS)
const current = atom({ plugin: 'mods', key: 'router-current' } as const, null as Route | null)
const last = atom({ plugin: 'mods', key: 'router-last' } as const, null as Route | null)
const failures = atom({ plugin: 'mods', key: 'router-failures' } as const, 0)
// Published by Usage target: while spending runs ahead of a target, lean one level more efficient.
const pressure = atom({ plugin: 'mods', key: 'usage-pressure' } as const, { status: 'off', prefersEfficiency: false } as Pressure, { shape: 'pressure-1' })
const SUBMIT_WAIT_MS = 3000 // how long a send waits for Haiku's pick before falling back to the quick estimate
const FIRST_STEP_WAIT_MS = 2000 // a pick still pending at the first request gets this much longer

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
// The window: the router only ever picks rungs from `floor` to `ceil` of the ladder (inclusive).
const LEGACY: Record<string, [number, number]> = { haiku: [0, 0], sonnet: [1, 3], opus: [4, 5] }
const clampRung = (n: number) => Math.max(0, Math.min(LADDER.length - 1, Math.round(Number.isFinite(n) ? n : 0)))
function windowOf(s: Pick<RouterSettings, 'override' | 'floor' | 'ceil'>): [number, number] {
  const old = s.override && s.override !== 'auto' ? LEGACY[s.override] : undefined // a model pinned before windows existed
  const lo = clampRung(old ? old[0] : s.floor ?? 0), hi = clampRung(old ? old[1] : s.ceil ?? LADDER.length - 1)
  return lo <= hi ? [lo, hi] : [hi, lo]
}
const WINDOW_LABELS: [string, string][] = LADDER.map(([m, f]) => [m.charAt(0).toUpperCase() + m.slice(1), f])
const windowText = (lo: number, hi: number) => lo === hi ? `Always ${WINDOW_LABELS[lo]!.join(' · ')}` : `${WINDOW_LABELS[lo]!.join(' · ')} to ${WINDOW_LABELS[hi]!.join(' · ')}`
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
    const [lo, hi] = windowOf(s)
    const allowed = LABELS.slice(lo, hi + 1) // the user's window: nothing outside it is offered
    const pick = allowed.length === 1 ? allowed[0] : await $.model.classify(`${text}\nOnly these options are allowed: ${allowed.join(', ')}.`, allowed, { model: 'haiku' })
    const at = pick ? LABELS.indexOf(pick) : -1
    if (at < lo || at > hi) return null
    const [model, effort] = LADDER[at]!
    return { model, effort, size: sizeOf(turn.task), isEscalated: false, isManual: lo === hi, phase: phase ?? undefined, isJudged: true }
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
  const s = await effective($)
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
  const [lo, hi] = windowOf(s)
  rung = Math.max(lo, Math.min(hi, rung))
  const [model, effort] = LADDER[rung]!
  return { model, effort, size, isEscalated, isManual: lo === hi }
}

function bump(r: Route, hi: number): Route {
  const at = LADDER.findIndex(([m, f]) => m === r.model && f === r.effort)
  if (at < 0 || at >= hi) return r // the top of the window is as high as it goes
  const [model, effort] = LADDER[at + 1]!
  return { ...r, model, effort, isEscalated: true }
}

// The settings as routing uses them: one level leaner while Usage target reports overspending.
async function effective($: EngineInterface): Promise<RouterSettings & { leaner: boolean }> {
  const s = await read($, settings)
  const p = await read($, pressure)
  const leaner = Boolean(s.isOn && s.override === 'auto' && p?.prefersEfficiency && s.level < 5)
  return { ...s, level: leaner ? s.level + 1 : s.level, leaner }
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
    else if (arg === 'auto') await save($, s => ({ ...s, override: 'auto', floor: 0, ceil: LADDER.length - 1 }))
    else if (['haiku', 'sonnet', 'opus'].includes(arg)) await save($, s => ({ ...s, override: 'auto', floor: LEGACY[arg]![0], ceil: LEGACY[arg]![1] }))
    else if (/^(\d)-(\d)$/.test(arg)) { // /router 2-5: the window, by rung number
      const [a, b] = arg.split('-').map(n => clampRung(Number(n) - 1)) as [number, number]
      await save($, s => ({ ...s, override: 'auto', floor: Math.min(a, b), ceil: Math.max(a, b), isOn: true }))
    }
    else if (arg === 'escalate') await save($, s => ({ ...s, escalate: !s.escalate }))
    const s = await read($, settings)
    return {
      text: s.isOn
        ? `Auto routing on · ${windowText(...windowOf(s))} · leaning ${LEVEL_NAMES[s.level]} · escalate ${s.escalate ? 'on' : 'off'}`
        : 'Auto routing off',
    }
  })

  // Pick the route once per main-thread turn.

  // Apply it to every model request of that turn.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) await takeJudgement($, e.index === 0 ? FIRST_STEP_WAIT_MS : 0) // the first request waits for the task's judgement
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
      const up = bump(r, windowOf(s)[1])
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
      if (badges.size > 200) badges.delete(badges.keys().next().value!)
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

}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
const SLIDER_LABELS = ['Max quality', '', 'Balanced', '', 'Max efficiency']
const rung = (i: number) => label({ model: LADDER[i]![0], effort: LADDER[i]![1] })
function levelText(level: number) {
  const [a, , c] = TABLE[level]!
  return a === c ? `${LEVEL_NAMES[level]} · ${rung(a)}` : `${LEVEL_NAMES[level]} · ${rung(a)} to ${rung(c)} by task size`
}

async function routerStatus($: any) {
  const s = await effective($)
  return !s.isOn ? 'Off · uses the model you pick'
    : `On · ${windowText(...windowOf(s))}${s.leaner ? ' (usage target)' : ''}`
}

export async function overview($: any, els: any) {
  const s = await read($, settings)
  return { status: await routerStatus($), control: Switch(els, 'router-o-s', s.isOn, 'Model router', () => save($, x => ({ ...x, isOn: !x.isOn }))) }
}

export async function page($: any, els: any) {
  const s = await read($, settings)
  const r = (await read($, current)) ?? (await read($, last))
  const [lo, hi] = windowOf(s)
  const off = !s.isOn
  return [
    SettingGroup(els, 'router-g1', null, [
      SettingRow(els, 'router-on', 'Auto routing', await routerStatus($),
        Switch(els, 'router-switch', s.isOn, 'Auto routing', () => save($, x => ({ ...x, isOn: !x.isOn })))),
    ]),
    SettingGroup(els, 'router-g2', 'Routing', [
      SettingRow(els, 'router-win', 'Model window',
        'Every option the router can use, cheapest to strongest. Press a stop to move the nearer end: it only ever picks inside the window, and never steps up past its top',
        RangeSlider(els, 'router-window', LADDER.length, lo, hi, (a, b) => save($, x => ({ ...x, override: 'auto', floor: a, ceil: b, isOn: true })),
          { labels: WINDOW_LABELS, value: windowText(lo, hi), disabled: off, w: 400 }),
        { stacked: true, disabled: off }),
      SettingRow(els, 'router-lvl', 'Leaning',
        lo === hi ? 'The window is one option, so there is nothing to lean between' : s.judge !== false ? 'How the judge leans inside the window when a task could go either way' : 'Where in the window each message lands, by its size',
        Slider(els, 'router-level', 5, s.level - 1, null, i => save($, x => ({ ...x, level: i + 1, isOn: true })),
          { labels: SLIDER_LABELS, value: levelText(s.level), disabled: off || lo === hi }),
        { stacked: true, disabled: off || lo === hi }),
      SettingRow(els, 'router-judge', 'Judge each task and phase', 'Haiku picks the model and effort when you send a message, and again as the work moves from reading to editing to testing (a small Haiku call each time). Off: picks by message length',
        Switch(els, 'router-j', s.judge !== false, 'Judge each task and phase', () => save($, x => ({ ...x, judge: x.judge === false })), off),
        { disabled: off }),
      SettingRow(els, 'router-esc', 'Step up after failures', 'Moves up one step after two failed tool calls, or when you say it still doesn’t work',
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
      description: 'Model router: on | off | 1-5 (leaning) | 1-6 window, e.g. 2-5 | auto | haiku | sonnet | opus | escalate',
    })
    const result = await next(e)
    // Open after the other rail widgets (Remote Control, Caffeinator) have taken their seats.
    return result
}

// Run by the hub's single `turn.start` hook (one module per plugin).
export async function turnStart($: any, e: any, next: any) {
    if (!e.agentId) {
      const s = await effective($)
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
  const s = await effective($)
  const text = String(e.text ?? '')
  if (!s.isOn || !text.trim()) return next(e)
  let route = routeFor(s, text)
  let pending: Promise<Route | null> | null = null
  if (s.judge !== false) {
    turn.task = text; turn.recent = []
    const p = judge($, s, null, null)
    const r = await Promise.race([p, $.clock.sleep(SUBMIT_WAIT_MS).then(() => undefined)]).catch(() => null)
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
