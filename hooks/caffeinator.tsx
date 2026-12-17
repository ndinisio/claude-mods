import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'
import { EmptyState, Segmented, SettingGroup, SettingRow, Switch } from './claude-ui.tsx'

import type { Status } from '../types'

// One shared `caffeinate` (bin/caffeinator.sh) serves every chat; each chat only reads and
// drives it, so all switches agree.
const OFF: Status = {
  on: false, mode: 'manual', until: 0, now: 0,
  clamshell: false, lowpower: false, display: true, busy: 0,
}
const status = atom({ plugin: 'mods', key: 'caffeinator-status' } as const, OFF, { shape: 'status-1' })

const HOURS = [1, 2, 4]

function left(s: Status): string {
  const m = Math.max(0, Math.round((s.until - s.now) / 60))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}m left`
}

function caption(s: Status): string {
  const parts = [
    s.mode === 'timer' ? `Awake · ${left(s)}`
      : s.mode === 'idle' ? "Awake until you're idle"
      : s.mode === 'sessions' ? `Sleeps when chats finish · ${s.busy} working`
      : 'Keeping your Mac awake',
  ]
  if (s.clamshell) parts.push('lid closed OK')
  if (s.lowpower) parts.push('low power')
  return parts.join(' · ')
}

type Engine = Parameters<Hook<'session.start'>>[0]

let script = ''
// A cloud chat runs on a remote machine: there is no Mac here to keep awake.
let cloud: boolean | undefined
export async function isCloud($: any): Promise<boolean> {
  if (cloud === undefined) {
    const i = await $.session.info() // caffeinate and pmset exist only on a Mac
    cloud = Boolean(i.isWorkspaceRemote || i.isHosted || (i.platform && i.platform !== 'macos'))
  }
  return cloud
}
const CLOUD = 'Mac only · not in cloud chats or on Windows'
let sid = 'unknown'

async function run($: Engine, ...args: string[]): Promise<Status | undefined> {
  if (await isCloud($)) return undefined
  if (!script) {
    const env = await $.process.hookEnv()
    script = `${env.CLAUDE_PLUGIN_ROOT}/bin/caffeinator.sh`
  }
  const r = await $.process.run(['/bin/sh', script, ...args], { timeoutMs: 120_000 })
  const line = r.stdout.trim().split('\n').pop() ?? ''
  if (!line.startsWith('{')) return undefined
  let s: Status
  try { s = { ...OFF, ...JSON.parse(line) } } catch { return undefined }
  await update($, status, () => s)
  return s
}

// Every action the switch, the right-click menu and /caffeinate share.
const ACTIONS = ['toggle', 'on', 'off', 'idle', 'chats', 'display', 'lid', 'lowpower', 'hide', 'quit']
const isAction = (a: string) => ACTIONS.includes(a) || /^\d+h$/.test(a) && Number(a.slice(0, -1)) >= 1 && Number(a.slice(0, -1)) <= 24

async function act($: Engine, what: string): Promise<void> {
  const s = await read($, status)
  const say = (t: string) => $.ui.toast(t)
  switch (what) {
    case 'toggle': return s.on ? act($, 'off') : act($, 'on')
    case 'on': await run($, 'start', 'manual', '0'); return
    case 'off': await run($, 'stop'); return
    case 'idle': await run($, 'start', 'idle', '0'); say("Awake until you've been idle for 30 minutes."); return
    case 'chats':
      await run($, 'start', 'sessions', '0')
      say('Awake while any chat is working; the Mac sleeps once all of them finish.')
      return
    case 'display': await run($, 'display', s.display ? 'off' : 'on'); return
    case 'lid': {
      if (!s.clamshell) say('Lid-closed mode needs your admin password once (pmset disablesleep).')
      const r = await run($, 'clamshell', s.clamshell ? 'off' : 'on')
      if (!s.clamshell && !r?.clamshell) say('Lid-closed mode was not enabled (password cancelled?).')
      return
    }
    case 'lowpower': {
      if (!s.lowpower) say('Claude-only mode: dims the screen, turns on Low Power Mode, hides other apps.')
      const r = await run($, 'lowpower', s.lowpower ? 'off' : 'on')
      if (!s.lowpower && !r?.lowpower) say('Low Power Mode was not enabled (password cancelled?).')
      return
    }
    case 'hide': await run($, 'hide'); return
    case 'quit': await run($, 'quitothers'); say('Asked other apps to quit; any with unsaved work will ask first.'); return
    default: {
      const h = /^(\d+)h$/.exec(what)
      if (h) { await run($, 'start', 'timer', String(Number(h[1]) * 3600)); return }
    }
  }
}

export const register: Register = on => {

  // Track which chats are working, for "until all chats finish".
  on('session.end', async ($, e, next) => {
    await run($, 'idle', sid)
    return next(e)
  })

  on('command.run', { command: 'caffeinate' }, async ($, e) => {
    if (await isCloud($)) return { text: `Caffeinator: ${CLOUD}.` }
    const arg = String(e.args ?? '').trim().toLowerCase() || 'toggle'
    if (!isAction(arg)) return { text: `Caffeinator: unknown option "${arg}". Use on, off, 1h–24h, idle, chats, display, lid, lowpower, hide or quit.` }
    await act($, arg)
    const s = await read($, status)
    return { text: s.on ? `Caffeinator: ${caption(s)}.` : 'Caffeinator is off; the Mac can sleep normally.' }
  })
}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
export async function overview($: any, els: any) {
  if (await isCloud($)) return { status: CLOUD, control: null }
  const s = await read($, status)
  return { status: s.on ? caption(s) : 'Off · your Mac sleeps as usual', control: Switch(els, 'caffeinator-o-s', s.on, 'Caffeinator', () => act($, 'toggle')) }
}

export async function page($: any, els: any) {
  if (await isCloud($)) return [EmptyState(els, 'caffeinator-cloud', 'Not available in cloud chats', 'This chat runs on a remote machine, so there is no Mac to keep awake. Open Mods in a chat on your Mac to use Caffeinator.')]
  const s = await read($, status)
  const hours = s.on && s.mode === 'timer' ? Math.ceil((s.until - s.now) / 3600) : 0
  const length = !s.on ? null : s.mode === 'timer' ? `${hours}h` : s.mode === 'sessions' ? 'chats' : s.mode === 'idle' ? 'idle' : 'on'
  return [
    SettingGroup(els, 'caffeinator-g1', null, [
      SettingRow(els, 'caffeinator-on', 'Keep Mac awake', s.on ? caption(s) : 'Off · your Mac sleeps as usual',
        Switch(els, 'caffeinator-switch', s.on, 'Keep Mac awake', () => act($, 'toggle'))),
      SettingRow(els, 'caffeinator-for', 'Duration', s.on ? 'How long to stay awake' : 'Picking one turns Caffeinator on',
        Segmented(els, 'caffeinator-len', [
          { value: 'on', label: 'Always' }, { value: '1h', label: '1h' }, { value: '2h', label: '2h' },
          { value: '4h', label: '4h' }, { value: 'idle', label: 'Until idle' }, { value: 'chats', label: 'Until chats finish' },
        ], length, v => act($, v)), { stacked: true }),
    ]),
    SettingGroup(els, 'caffeinator-g2', 'Options', [
      SettingRow(els, 'caffeinator-display', 'Keep display on', 'Stops the screen from dimming too',
        Switch(els, 'caffeinator-d', s.display, 'Keep display on', () => act($, 'display'), !s.on), { disabled: !s.on }),
      SettingRow(els, 'caffeinator-lid', 'Awake with lid closed', 'Keeps running with the lid shut · needs power connected',
        Switch(els, 'caffeinator-l', s.clamshell, 'Awake with lid closed', () => act($, 'lid'), !s.on), { disabled: !s.on }),
      SettingRow(els, 'caffeinator-low', 'Low power, Claude only', 'Saves battery while keeping Claude working',
        Switch(els, 'caffeinator-p', s.lowpower, 'Low power, Claude only', () => act($, 'lowpower'), !s.on), { disabled: !s.on }),
    ]),
  ]
}

// Run by the hub's single `session.start` hook (one module per plugin).
export async function sessionStart($: any, e: any, next: any) {
    const done = await next(e)
    const info = await $.session.info()
    sid = (String(info.transcriptPath ?? '').split(/[\\/]/).pop() || 'unknown').replace(/\.jsonl$/, '')
    await $.command.register({
      name: 'caffeinate',
      description: 'Keep the Mac awake: on, off, 1h–24h, idle, chats, display, lid, lowpower',
      argumentHint: '[on|off|<n>h|idle|chats|display|lid|lowpower]',
    })
    void run($, 'status')
    $.clock.every(30_000, () => { void run($, 'status') })
    return done
}

// Run by the hub's single `turn.start` hook (one module per plugin).
export async function turnStart($: any, e: any, next: any) {
    void run($, 'busy', sid)
    return next(e)
}

// Run by the hub's single `turn.complete` hook (one module per plugin).
export async function turnComplete($: any, e: any, next: any) {
    const done = await next(e)
    void run($, 'idle', sid)
    return done
}
