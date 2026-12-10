import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

test('a relay from a link this chat does not know still reaches the model; a paused link holds it', async ($, on) => {
  const store = new Map<string, unknown>()
  const sent: any[] = []
  on('command.register', () => ({ value: { command: 'link' } }))
  on('session.info', () => ({ value: { transcriptPath: '/home/user/.claude/projects/x/t.jsonl', cwd: '/repo', isWorkspaceRemote: true } }))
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
  on('tool.call', { tool: 'ListAgents' }, () => ({ result: { listing: 'This session is Repo online [ab12cd] — …', sections: [] } }))
  on('session.send', (_: unknown, e: any) => (sent.push(e), { isDelivered: true }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  for (const ev of ['session.receive', 'prompt.submit']) on(ev as any, (_: unknown, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  const relay = '⟦ChatLink · from “Frame” · link ZZ · hop 1⟧\nTheir final reply:\nhello WacOS'
  const got = await $.session.receive({ text: relay } as any) as any
  expect(got?.consumed).toBeUndefined()
  expect(String(got?.text)).toContain('hello WacOS')
  store.set('chatlink-links', [{ id: 'ZZ', origin: 'cloud:Frame', members: [{ key: 'cloud:Frame', cli: 'Frame', title: 'Frame' }],
    replies: true, prompts: false, dir: 'both', note: '', maxHops: 4, cap: 20, paused: true, createdAt: 0 }])
  const held = await $.session.receive({ text: relay } as any) as any
  expect(held?.consumed).toBeDefined()
})
