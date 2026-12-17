import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'
import { InfoRow, SettingGroup, SettingRow, Slider, Switch } from './claude-ui.tsx'

import type { Pressure, UsageStatus as Status, Targets, Window } from '../types'
import { isUserPrompt } from './origin.tsx'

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
async function setTarget($: Api, which: Which, value: number | null) {
  const next = { ...(await read($, targets)), [which]: value }
  await update($, targets, () => next)
  await $.store.set(STORE_KEY, next)
  await refresh($)
}

async function setRouter($: Api, router: boolean) {
  const next = { ...(await read($, targets)), router }
  await update($, targets, () => next)
  await $.store.set(STORE_KEY, next)
  await refresh($)
}

const RANK: Record<Status, number> = { off: 0, under: 1, 'on-pace': 2, ahead: 3, near: 4, over: 5 }

type Reading = {
  which: Which
  target: number
  used: number
  known: boolean // false until the engine has reported this window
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
  const known = w != null && Number.isFinite(w.percentUsed)
  const used = known ? Math.round(w!.percentUsed) : 0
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
  if (!known) status = 'on-pace'
  else if (used >= target) status = 'over'
  else if (used >= target * 0.9) status = 'near'
  else if (pace != null && used > pace + Math.max(5, target * 0.1)) status = 'ahead'
  else if (pace != null && used < pace - Math.max(10, target * 0.2)) status = 'under'
  return { which, target, used, known, pace, left, status }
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
  const rs = readings(t, list).filter(r => r.known)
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
  const rs = readings(t, await read($, windows)).filter(r => r.known)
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

  // /usage-target [5h|week] [50|60|70|80|90|off]: set a target, or show where usage stands.
  on('command.run', { command: 'usage-target' }, async ($, e) => {
    const words = String(e.args ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length) {
      const which: Which | null = words.length === 1 ? 'five' : /^(5h|5-hour|five)$/.test(words[0]!) ? 'five' : /^(week|weekly|wk|7d)$/.test(words[0]!) ? 'week' : null
      const raw = words[words.length - 1]!.replace(/%$/, '')
      const value = raw === 'off' ? null : LEVELS.includes(Number(raw) as any) ? Number(raw) : undefined
      if (!which || value === undefined) return { text: `Usage: /usage-target [5h|week] [${LEVELS.join('|')}|off]` }
      await setTarget($, which, value)
    }
    return { text: `Usage target · ${(await usageState($)).status}. Open /mods usage for the sliders.` }
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await refresh($, e.rateLimits)
    return next(e)
  })
}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
const STOPS = ['Off', ...LEVELS.map(l => `${l}%`)]
const TONE = (st: Status) => (st === 'over' ? 'danger' : st === 'near' || st === 'ahead' ? 'warning' : 'accent') as 'danger' | 'warning' | 'accent'

async function usageState($: any) {
  const t = await read($, targets)
  const list = await read($, windows)
  const isOn = t.five != null || t.week != null
  const status = !isOn ? 'Off · no limit set' : 'On · ' + readings(t, list).map(r => `${WIN[r.which].label} ${r.known ? `${r.used}%` : '—'} of ${r.target}%`).join(' · ')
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
    const w = list.find(x => x.kind === WIN[which].kind)
    const used = w && Number.isFinite(w.percentUsed) ? Math.round(w.percentUsed) : null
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
    SettingGroup(els, 'usage-g4', 'When ahead of pace', [
      SettingRow(els, 'usage-router', 'Lean on Model router', 'While spending runs ahead of a target, the router picks one level more efficient',
        Switch(els, 'usage-router-s', t.router, 'Lean on Model router', () => setRouter($, !t.router), !isOn), { disabled: !isOn }),
    ]),
  ]
}

// Run by the hub's single `session.start` hook (one module per plugin).
export async function sessionStart($: any, e: any, next: any) {
    lastSent = 'none'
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

let lastSent = 'none' // the statuses Claude was last told, so an unchanged on-pace reading isn't repeated

// Run by the hub's single `prompt.submit` hook (one module per plugin).
export async function promptSubmit($: any, e: any, next: any) {
    if (!isUserPrompt(e)) return next(e)
    const t = await read($, targets)
    if (t.five == null && t.week == null) return next(e)
    // Read the limits now, so the advice matches what was used up to this message.
    try { await refresh($, (await $.session.usage()).rateLimits) } catch { /* keep the last reading */ }
    const list = await read($, windows)
    // Tell Claude only when it changes what it should do: any status but on-pace, or a change of status.
    const sig = readings(t, list).filter(r => r.known).map(r => `${r.which}:${r.target}:${r.status}`).join(',')
    const needed = sig !== lastSent || /:(ahead|near|over)/.test(sig)
    lastSent = sig
    const text = needed ? budgetText(t, list) : null
    return next(text ? { ...e, context: [...(e.context ?? []), text] } : e)
}
