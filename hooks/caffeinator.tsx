import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'
import { EmptyState, Segmented, SettingGroup, SettingRow, Switch } from './claude-ui.tsx'

import type { Status } from '../types'

// One shared `caffeinate` (bin/caffeinator.sh) serves every chat; each chat's
// widget only reads and drives it, so all switches agree.
const WIDGET = 'caffeinator'
const OFF: Status = {
  on: false, mode: 'manual', until: 0, now: 0,
  clamshell: false, lowpower: false, display: true, busy: 0,
}
const status = atom({ plugin: 'mods', key: 'caffeinator-status' } as const, OFF, { shape: 'status-1' })
const menuOpen = atom({ plugin: 'mods', key: 'caffeinator-menu' } as const, false, { shape: 'menu-1' })

const ACCENT = '#257de0' // Claude's accent blue (design system)
const toggleSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18" viewBox="0 0 36 20">` +
  `<rect x="0" y="0" width="36" height="20" rx="10" fill="${on ? ACCENT : 'rgba(127,127,127,0.32)'}"/>` +
  `<circle cx="${on ? 26 : 10}" cy="10" r="8" fill="#fff"/></svg>`
const cupSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" ` +
  `stroke="#8A8A8A" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/>` +
  `<path d="M8 3c0 1.2 1 1.2 1 2.4M12 3c0 1.2 1 1.2 1 2.4"/></svg>`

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
  const s = JSON.parse(line) as Status
  await update($, status, () => s)
  return s
}

// Every action the switch, the right-click menu and /caffeinate share.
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

function menuRows(s: Status) {
return [
  ...HOURS.map(h => ({ key: `${h}h`, label: `${s.on && s.mode === 'timer' && Math.ceil((s.until - s.now) / 3600) === h ? '✓ ' : ''}Keep awake for ${h} hour${h > 1 ? 's' : ''}` })),
  { key: 'idle', label: `${s.on && s.mode === 'idle' ? '✓ ' : ''}Keep awake until I'm idle` },
  { key: 'chats', label: `${s.on && s.mode === 'sessions' ? '✓ ' : ''}Until all chats finish, then sleep` },
  { key: 'on', label: `${s.on && s.mode === 'manual' ? '✓ ' : ''}Keep awake indefinitely` },
  { key: 'display', label: `${s.display ? '✓ ' : ''}Keep display on` },
  { key: 'lid', label: `${s.clamshell ? '✓ ' : ''}Stay awake with lid closed (admin)` },
  { key: 'lowpower', label: `${s.lowpower ? '✓ ' : ''}Claude-only low-power mode (admin)` },
  { key: 'hide', label: 'Hide other apps' },
  { key: 'quit', label: 'Quit other apps…' },
  ...(s.on ? [{ key: 'off', label: 'Turn off' }] : []),
]
}


export const register: Register = on => {

  // Track which chats are working, for "until all chats finish".
  on('session.end', async ($, e, next) => {
    await run($, 'idle', sid)
    return next(e)
  })

  on('command.run', { command: 'caffeinate' }, async ($, e) => {
    if (await isCloud($)) return { text: `Caffeinator: ${CLOUD}.` }
    const arg = e.args.trim().toLowerCase() || 'toggle'
    await act($, arg)
    const s = await read($, status)
    return { text: s.on ? `Caffeinator: ${caption(s)}.` : 'Caffeinator is off; the Mac can sleep normally.' }
  })

  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    if (e.props.row?.requestId !== WIDGET) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const s = await read($, status)
    return (
      <Box flexDirection="column">
        {menuRows(s).map(r => (
          <Button key={r.key} label={r.label} onPress={() => act($, r.key)} />
        ))}
      </Box>
    )
  })

  // One slim rail row like "Remote Control", under a "Mods" header (this mod
  // draws it; the other mods' rows follow). Same compact form in every seat.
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
          { value: '4h', label: '4h' }, { value: 'chats', label: 'Until chats finish' },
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
    sid = (info.transcriptPath.split('/').pop() ?? 'unknown').replace(/\.jsonl$/, '')
    await $.command.register({
      name: 'caffeinate',
      description: 'Keep the Mac awake: on, off, 1h, 2h, 4h, idle, chats, lid, lowpower',
      argumentHint: '[on|off|1h|2h|4h|idle|chats|lid|lowpower]',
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

// A few words for the Mods bar above the prompt.
export async function glance($: any): Promise<string> {
  const s = await read($, status)
  return !s.on ? '' : s.mode === 'timer' ? `Awake · ${left(s).replace(' left', '')}` : 'Awake'
}
