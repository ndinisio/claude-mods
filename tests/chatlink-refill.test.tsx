import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

test('typing in a linked chat refills its relay budget and resumes a cap-paused link', async ($, on) => {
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
  store.set('chatlink-links', [{ id: 'L2', origin: 'cli:c1', members: [{ key: 'cli:c1', cli: 'c1', title: 'me' }, { key: 'cloud:Other', cli: 'Other', title: 'Other' }],
    replies: true, prompts: false, dir: 'both', note: '', maxHops: 4, cap: 20, paused: true, pausedWhy: 'Reached 20 relays', createdAt: 0 }])
  store.set('count:L2:c1', 20)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'carry on' } as any)
  expect(store.get('count:L2:c1')).toBe(0)
  expect((store.get('chatlink-links') as any[])[0].paused).toBe(false)
})
