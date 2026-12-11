import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'
import { InfoRow, SettingGroup, SettingRow, Slider, Switch } from './claude-ui.tsx'

import type { Pressure, UsageStatus as Status, Targets, Window } from '../types'
import { isUserPrompt } from './origin.tsx'

const P = 'usage-target'
const PANE = 'usage-target'
const STORE_KEY = 'targets'
const DEFAULTS: Targets = { five: null, week: null, router: true }

const targets = atom({ plugin: 'mods', key: 'usage-targets' } as const, DEFAULTS, { shape: 'targets-1' })
const windows = atom({ plugin: 'mods', key: 'usage-windows' } as const, [] as Window[], { shape: 'windows-1' })
const warned = atom({ plugin: 'mods', key: 'usage-warned' } as const, [] as string[], { shape: 'warned-1' })
const pressure = atom({ plugin: 'mods', key: 'usage-pressure' } as const, { status: 'off', prefersEfficiency: false } as Pressure, {
  shape: 'pressure-1',
})

const WIN = {
  five: { kind: 'five_hour', label: '5-hour', ms: 5 * 3600e3 },
  week: { kind: 'seven_day', label: 'Weekly', ms: 7 * 86400e3 },
} as const
type Which = keyof typeof WIN

const LEVELS = [50, 60, 70, 80, 90] as const
const expanded = atom({ plugin: 'mods', key: 'usage-expanded' } as const, false, { shape: 'expanded-1' })
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/><circle cx="12" cy="16" r="1.2"/></svg>'
const meter = (frac: number, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 4"><rect width="28" height="4" rx="2" fill="currentColor" opacity=".18"/><rect width="${Math.max(0, Math.min(28, 28 * frac)).toFixed(1)}" height="4" rx="2" fill="${color}"/></svg>`
const HUE: Record<Status, string> = { off: 'text-muted', under: 'text-success', 'on-pace': 'text-success', ahead: 'text-warning', near: 'text-warning', over: 'text-danger' }
const SHORT = { five: '5h', week: 'wk' } as const

async function setTarget($: Api, which: Which, value: number | null) {
  const next = { ...(await read($, targets)), [which]: value }
  await update($, targets, () => next)
  await $.store.set(STORE_KEY, next)
  await refresh($)
}

const RANK: Record<Status, number> = { off: 0, under: 1, 'on-pace': 2, ahead: 3, near: 4, over: 5 }

type Reading = {
  which: Which
  target: number
  used: number
  pace: number | null
  left: string | null
  status: Exclude<Status, 'off'>
}

function fmtLeft(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60e3))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

function reading(which: Which, target: number | null, list: Window[], now: number): Reading | null {
  if (target == null) return null
  const w = list.find(x => x.kind === WIN[which].kind)
  const used = w?.percentUsed ?? 0
  let pace: number | null = null
  let left: string | null = null
  const reset = w?.resetsAt ? Date.parse(w.resetsAt) : NaN
  if (Number.isFinite(reset)) {
    const remain = reset - now
    const elapsed = Math.min(1, Math.max(0, 1 - remain / WIN[which].ms))
    pace = Math.round(target * elapsed)
    left = fmtLeft(remain)
  }
  let status: Reading['status'] = 'on-pace'
  if (used >= target) status = 'over'
  else if (used >= target * 0.9) status = 'near'
  else if (pace != null && used > pace + Math.max(5, target * 0.1)) status = 'ahead'
  else if (pace != null && used < pace - Math.max(10, target * 0.2)) status = 'under'
  return { which, target, used, pace, left, status }
}

function readings(t: Targets, list: Window[]): Reading[] {
  const now = Date.now()
  return (['five', 'week'] as Which[]).map(k => reading(k, t[k], list, now)).filter((r): r is Reading => r != null)
}

const ADVICE: Record<Reading['status'], string> = {
  over: 'Target reached: stop non-essential work, finish only what the user asked with the fewest tokens, and say the target was reached.',
  near: 'Close to the target: be terse, avoid exploratory reads, subagents and long outputs; prefer the smallest complete step.',
  ahead: 'Spending faster than pace: tighten up, batch tool calls, skip optional verification passes and broad searches.',
  'on-pace': 'On pace: work normally and efficiently.',
  under: 'Under pace: budget is available, so do thorough work (full verification, tests, careful review) rather than cutting corners.',
}

function budgetText(t: Targets, list: Window[]): string | null {
  const rs = readings(t, list)
  if (rs.length === 0) return null
  const lines = rs.map(r => {
    const room = Math.max(0, r.target - r.used)
    const pace = r.pace != null ? `, on-pace mark now ≈${r.pace}%` : ''
    const left = r.left ? `, resets in ${r.left}` : ''
    return `- ${WIN[r.which].label} limit: ${r.used}% used of a ${r.target}% target (${room.toFixed(0)}% of the limit left to spend${pace}${left}). Status: ${r.status}. ${ADVICE[r.status]}`
  })
  const worst = rs.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a))
  const router =
    t.router && RANK[worst.status] >= RANK.ahead
      ? '\nPrefer the most efficient model/effort for subtasks (ModelRouter efficiency) until back on pace.'
      : ''
  return `<usage-budget source="UsageTarget mod">\nThe user set a usage target. Pace yourself so you neither overspend nor leave budget unused.\n${lines.join('\n')}${router}\n</usage-budget>`
}

type Api = Parameters<Hook<'session.measure'>>[0]
async function refresh($: Api, list?: Window[]) {
  if (list) await update($, windows, () => list.map(w => ({ kind: w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt })))
  const t = await read($, targets)
  const rs = readings(t, await read($, windows))
  const worst = rs.reduce<Status>((a, r) => (RANK[r.status] > RANK[a] ? r.status : a), 'off')
  await update($, pressure, () => ({ status: worst, prefersEfficiency: t.router && RANK[worst] >= RANK.ahead }))
  // Toast once per window period when nearing, and again when reaching, the target.
  const seen = await read($, warned)
  const fresh: string[] = []
  for (const r of rs) {
    if (r.status !== 'near' && r.status !== 'over') continue
    const w = (await read($, windows)).find(x => x.kind === WIN[r.which].kind)
    const tag = `${r.which}:${r.target}:${r.status}:${w?.resetsAt ?? ''}`
    if (seen.includes(tag)) continue
    fresh.push(tag)
    $.ui.toast(
      r.status === 'over'
        ? `Usage target reached: ${WIN[r.which].label} at ${r.used}% (target ${r.target}%)`
        : `Nearing usage target: ${WIN[r.which].label} at ${r.used}% of ${r.target}%`,
    )
  }
  if (fresh.length) await update($, warned, s => [...s, ...fresh].slice(-40))
}

export const register: Register = on => {

  on('command.run', { command: 'usage-target' }, async $ => {
    await update($, expanded, () => true)
    return { text: 'Usage target options shown in the Mods section.' }
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await refresh($, e.rateLimits)
    return next(e)
  })



  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    if (e.props.row?.requestId !== PANE) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const t = await read($, targets)
    const item = (which: Which, v: number | null) => (
      <Button key={`menu-${which}-${v ?? 'off'}`} onPress={() => void setTarget($, which, v)}>
        {WIN[which].label}: {v == null ? 'No target' : `${v}%`}
        {t[which] === v ? <Text dimColor> ✓</Text> : null}
      </Button>
    )
    return (
      <Box flexDirection="column">
        {(['five', 'week'] as Which[]).flatMap(w => [...LEVELS.map(v => item(w, v)), item(w, null)])}
      </Box>
    )
  })
}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
const STOPS = ['Off', ...LEVELS.map(l => `${l}%`)]
const TONE = (st: Status) => (st === 'over' ? 'danger' : st === 'near' || st === 'ahead' ? 'warning' : 'accent') as 'danger' | 'warning' | 'accent'

async function usageState($: any) {
  const t = await read($, targets)
  const list = await read($, windows)
  const isOn = t.five != null || t.week != null
  const status = !isOn ? 'Off · no limit set' : 'On · ' + readings(t, list).map(r => `${WIN[r.which].label} ${r.used}% of ${r.target}%`).join(' · ')
  return { t, list, isOn, status }
}

async function usageToggle($: any) {
  const { isOn } = await usageState($)
  if (isOn) { await setTarget($, 'five', null); await setTarget($, 'week', null) } else await setTarget($, 'five', 70)
}

export async function overview($: any, els: any) {
  const { isOn, status } = await usageState($)
  return { status, control: Switch(els, 'usage-o-s', isOn, 'Usage target', () => usageToggle($)) }
}

export async function page($: any, els: any) {
  const { t, list, isOn, status } = await usageState($)
  const now = Date.now()
  const block = (which: Which, desc: string) => {
    const target = t[which]
    const r = reading(which, target, list, now)
    const used = r?.used ?? list.find(x => x.kind === WIN[which].kind)?.percentUsed ?? null
    return [
      SettingRow(els, `usage-${which}-s`, 'Target', desc,
        Slider(els, `usage-${which}`, STOPS.length, target == null ? 0 : LEVELS.indexOf(target as any) + 1, null,
          i => setTarget($, which, i === 0 ? null : LEVELS[i - 1]!),
          { labels: STOPS, value: target == null ? 'Off · no warning' : `Warn at ${target}%` }),
        { stacked: true }),
      InfoRow(els, `usage-${which}-m`, 'Used',
        used == null ? 'No reading yet' : `${used}%${target != null ? ` of ${target}%` : ''}${r?.left ? ` · resets in ${r.left}` : ''}`,
        used == null ? undefined : { frac: used / 100, mark: target != null ? target / 100 : undefined, tone: r ? TONE(r.status) : 'accent' }),
    ]
  }
  return [
    SettingGroup(els, 'usage-g1', null, [
      SettingRow(els, 'usage-on', 'Usage target', status, Switch(els, 'usage-switch', isOn, 'Usage target', () => usageToggle($))),
    ]),
    SettingGroup(els, 'usage-g2', '5-hour window', block('five', 'Warns you as you near this share of your 5-hour limit')),
    SettingGroup(els, 'usage-g3', 'Weekly', block('week', 'Warns you as you near this share of your weekly limit')),
  ]
}

// Run by the hub's single `session.start` hook (one module per plugin).
export async function sessionStart($: any, e: any, next: any) {
    const saved = (await $.store.get(STORE_KEY)) as Partial<Targets> | undefined
    if (saved) await update($, targets, () => ({ ...DEFAULTS, ...saved }))
    await $.command.register({ name: 'usage-target', description: 'Show the usage target options' })
    const result = await next(e)
    try {
      await refresh($, (await $.session.usage()).rateLimits)
    } catch {
      /* no reading yet */
    }
    // Open after the other right-column widgets (Caffeinator, ModelRouter) so it sits below them.
    return result
}

// Run by the hub's single `prompt.submit` hook (one module per plugin).
export async function promptSubmit($: any, e: any, next: any) {
    if (!isUserPrompt(e)) return next(e)
    const text = budgetText(await read($, targets), await read($, windows))
    return next(text ? { ...e, context: [...(e.context ?? []), text] } : e)
}

// A few words for the Mods bar above the prompt.
export async function glance($: any): Promise<string> {
  const rs = readings(await read($, targets), await read($, windows))
  return rs.map(r => `${SHORT[r.which]} ${r.used}/${r.target}%`).join(' · ')
}
