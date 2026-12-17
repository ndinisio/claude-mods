import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown
const tick = () => new Promise(r => setTimeout(r, 20))

// One mocked engine for every case: an in-memory store, a pane list, and recorders.
function setup(on: any, o: { platform?: string; windows?: any[]; prompt?: (e: any) => void } = {}) {
  const limits = { now: o.windows ?? [] }
  const store = new Map<string, unknown>()
  const rec = { opened: [] as any[], closed: [] as any[], sent: [] as any[], toasts: [] as string[], panes: [] as string[], fills: [] as any[], asked: [] as any[], reply: 'Fix the bug.' as string | null, isFilled: true }
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', (_: unknown, e: any) => { rec.opened.push(e); if (!rec.panes.includes(e.id)) rec.panes.push(e.id); return { value: { isPlaced: true } } })
  on('ui.close', (_: unknown, e: any) => { rec.closed.push(e); rec.panes = rec.panes.filter(p => p !== e.id); return { value: undefined } })
  on('ui.panes', () => ({ value: rec.panes.map(id => ({ id, isPlaced: true })) } as any))
  on('session.info', () => ({ value: { transcriptPath: '/home/u/.claude/projects/x/t.jsonl', cwd: '/repo', platform: o.platform ?? 'macos' } }))
  on('session.usage', () => ({ value: { rateLimits: limits.now } } as any))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/x' } }))
  on('process.run', () => ({ value: { stdout: '{"on":false,"mode":"manual","until":0,"now":0,"clamshell":false,"lowpower":false,"display":true,"busy":0}', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'c1' }))
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => (store.set(e.key, e.value), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('fs.list', () => ({ value: [] }))
  on('tool.call', { tool: 'ListAgents' }, () => ({ result: { listing: 'This session is Repo online [ab12cd] — …', sections: [] } }))
  on('session.send', (_: unknown, e: any) => (rec.sent.push(e), { isDelivered: true }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: unknown, e: any) => (rec.toasts.push(String(e?.text ?? e)), { value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.receive', (_: unknown, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: any) => (o.prompt?.(e), e))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } } as any))
  on('prompt.fill', (_: unknown, e: any) => (rec.fills.push(e), { isFilled: rec.isFilled }))
  on('model.complete', (_: unknown, e: any) => (rec.asked.push(e), rec.reply == null
    ? { value: { isAnswered: false, reason: 'overloaded', status: 529 } }
    : { value: { isAnswered: true, text: rec.reply, usage: { input_tokens: 10, output_tokens: 5 } } }) as any)
  on('model.classify', () => ({ value: null } as any))
  return { store, rec, limits }
}

const start = ($: any) => $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
const run = async ($: any, command: string, args = '') => String(((await $.command.run({ command, args } as any)) as any)?.text ?? '')

test('/mods toggles: a second /mods closes the open window; an unknown page is named', async ($, on) => {
  const { rec } = setup(on)
  await start($)
  expect(await run($, 'mods')).toContain('Opened Mods')
  expect(await run($, 'mods')).toBe('Closed Mods')
  expect(rec.closed.some(c => c.id === 'mods')).toBe(true)
  // A page name opens (or keeps open) and navigates, never closes.
  await run($, 'mods')
  expect(await run($, 'mods', 'router')).toContain('Opened Model router')
  expect(rec.panes).toContain('mods')
  expect(await run($, 'mods', 'nope')).toMatch(/Unknown page "nope"/)
})

test('/usage-target sets targets from args, shows — before a reading, and tells Claude only on change', async ($, on) => {
  const ctx: (readonly string[] | undefined)[] = []
  const { store, limits } = setup(on, { prompt: e => ctx.push(e.context) })
  await start($)
  expect(await run($, 'usage-target', 'week 80')).toMatch(/Weekly — of 80%/)
  expect((store.get('targets') as any).week).toBe(80)
  expect(await run($, 'usage-target', '5h 95')).toMatch(/^Usage: \/usage-target/)
  expect(await run($, 'usage-target', 'off')).toMatch(/Weekly — of 80%/) // one word sets the 5-hour target
  // With a reading: on pace is said once, then not repeated while nothing changes.
  const resetsAt = new Date(Date.now() + 3.5 * 86400e3).toISOString()
  limits.now = [{ kind: 'seven_day', percentUsed: 38, resetsAt }]
  await $.prompt.submit({ text: 'a' } as any)
  await $.prompt.submit({ text: 'b' } as any)
  const said = (i: number) => ctx[i]?.some(c => c.includes('<usage-budget')) ?? false
  expect(said(0)).toBe(true)
  expect(said(1)).toBe(false)
  // Overspending is repeated every message, and the router leans one level leaner.
  limits.now = [{ kind: 'seven_day', percentUsed: 75, resetsAt }]
  await $.prompt.submit({ text: 'c' } as any)
  await $.prompt.submit({ text: 'd' } as any)
  expect(said(2) && said(3)).toBe(true)
  await run($, 'router', '3')
  const ui = await $.ui.mount({ plugin: 'mods', surface: 'desktop', component: 'Pane', requestId: 'mods',
    props: { title: 'Mods', isFocused: true, bodyColumns: 120, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
  expect(await ui.find({ type: 'Text', text: /On · Haiku · low to Opus · xhigh \(usage target\)/ })).toBeTruthy()
  await ui.unmount()
})

test('/caffeinate names an unknown option instead of silently doing nothing', async ($, on) => {
  setup(on)
  await start($)
  expect(await run($, 'caffeinate', 'forever')).toMatch(/unknown option "forever"/)
  expect(await run($, 'caffeinate', '99h')).toMatch(/unknown option/)
  expect(await run($, 'caffeinate', 'off')).toMatch(/off/)
})

test('/refine strips a preface and fences, shows the rewrite when no box takes it, and survives a failed call', async ($, on) => {
  const { rec } = setup(on)
  await start($)
  rec.reply = "Here's the refined prompt:\n```\nAdd a /health endpoint to server.ts that returns 200.\n```"
  await run($, 'refine', 'add health endpoint')
  expect(rec.fills[0].text).toBe('Add a /health endpoint to server.ts that returns 200.')
  rec.isFilled = false
  expect(await run($, 'refine', 'add health endpoint')).toMatch(/copy it into the prompt box:\n\nAdd a \/health/)
  rec.reply = null
  expect(await run($, 'refine', 'x')).toMatch(/Couldn't refine: overloaded 529\. Your prompt is unchanged/)
})

test('ChatLink relays what you type, but not notifications or other plugins\' prompts', async ($, on) => {
  const { store, rec } = setup(on)
  store.set('chatlink-links', [{ id: 'L1', origin: 'cli:c1', members: [{ key: 'cli:c1', cli: 'c1', title: 'me' }, { key: 'cloud:Other', cli: 'Other', title: 'Other' }],
    replies: true, prompts: true, dir: 'both', note: '', maxHops: 4, cap: 20, paused: false, createdAt: 0 }])
  await start($)
  await $.prompt.submit({ text: 'task finished', origin: { kind: 'task-notification' } } as any)
  await $.prompt.submit({ text: 'from a plugin', origin: { kind: 'plugin' } } as any)
  await tick()
  expect(rec.sent.length).toBe(0)
  await $.prompt.submit({ text: 'please review', origin: { kind: 'human' } } as any)
  await tick()
  expect(rec.sent.some(s => /please review/.test(s.text))).toBe(true)
})

test('every Mods page draws on desktop, terminal and mobile, from a narrow dock to a wide window', async ($, on) => {
  setup(on)
  await start($)
  await run($, 'usage-target', '70')
  const pages = ['general', 'caffeinator', 'router', 'usage', 'chatlink', 'refine', 'efficient']
  for (const surface of ['desktop', 'terminal', 'mobile'] as const)
    for (const cols of [40, 63, 64, 90, 160, 240]) {
      const ui = await $.ui.mount({ plugin: 'mods', surface, component: 'Pane', requestId: 'mods',
        props: { title: 'Mods', isFocused: true, bodyColumns: cols, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
      for (const p of pages) {
        await ui.press({ key: `nav-${p}-b` })
        const tree = await ui.drawn() // rejects if the surface refuses what was drawn
        expect(tree).toBeTruthy()
        expect(await ui.find({ key: 'settings-close' })).toBeTruthy()
      }
      await ui.unmount()
    }
})
