import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

test('Chat link lists Remote Control, cloud and other local chats, and relays to them by name', async ($, on) => {
  const store = new Map<string, unknown>()
  const sent: any[] = []
  on('command.register', () => ({ value: { command: 'link' } }))
  on('session.info', () => ({ value: { transcriptPath: '/home/user/.claude/projects/x/t.jsonl', cwd: '/repo' } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/x' } }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'c1' }))
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => (store.set(e.key, e.value), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('fs.list', () => ({ value: [] }))
  on('tool.call', { tool: 'ListAgents' }, () => ({ result: { listing: 'This session is Claude Mods [fca0b7] — …', sections: [{ kind: 'sessions', total: 4, rows: [
    { name: 'Frame', ref: '8d4fe1', type: 'interactive', status: 'idle' },
    { name: 'WacOS', ref: '543e69', type: 'Remote Control', status: 'idle' },
    { name: 'Unified', ref: '281101', type: 'Remote Control', status: 'offline' },
    { name: 'Lowline OS - Online', ref: '7d103f', type: 'cloud', status: 'idle' },
  ] }] } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.send', (_: unknown, e: any) => (sent.push(e), { isDelivered: true }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  for (const ev of ['session.receive', 'prompt.submit']) on(ev as any, (_: unknown, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'link', args: '' } as any)
  const pick = await $.ui.mount({
    plugin: 'mods', surface: 'desktop', component: 'Pane', requestId: 'chatlink',
    props: { title: 'Chat Link', isFocused: true, bodyColumns: 80, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any,
  })
  for (const name of ['WacOS', 'Unified', 'Lowline OS - Online', 'Frame'])
    expect(!!(await pick.find({ text: new RegExp(name) } as any))).toBe(true)
  await pick.unmount()
  // A link to the Remote Control chat relays this chat's final reply to its name.
  store.set('chatlink-links', [{ id: 'L3', origin: 'cli:c1', members: [{ key: 'cli:c1', cli: 'c1', title: 'me' }, { key: 'remote:WacOS', cli: 'WacOS', title: 'WacOS' }],
    replies: true, prompts: false, dir: 'both', note: '', maxHops: 4, cap: 20, paused: false, createdAt: 0 }])
  await $.prompt.submit({ text: 'go' } as any)
  await $.turn.complete({ reason: 'answer', answer: 'done here' } as any)
  await new Promise(r => setTimeout(r, 20))
  expect(sent.some(s => s.to === 'WacOS' && /done here/.test(s.text) && /reply to “Claude Mods”/.test(s.text))).toBe(true)
})
