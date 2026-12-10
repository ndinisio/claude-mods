import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

test('on Windows, ChatLink reads desktop chats from AppData and still delivers relays', async ($, on) => {
  const store = new Map<string, unknown>()
  const sent: any[] = []
  on('command.register', () => ({ value: { command: 'link' } }))
  on('session.info', () => ({ value: { transcriptPath: 'C:\\Users\\nd\\.claude\\projects\\x\\t.jsonl', platform: 'windows', cwd: '/repo', isWorkspaceRemote: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/x' } }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'c1' }))
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: any) => (store.set(e.key, e.value), { value: undefined }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('tool.call', { tool: 'ListAgents' }, () => ({ result: { listing: 'This session is Repo online [ab12cd] — …', sections: [] } }))
  on('session.send', (_: unknown, e: any) => (sent.push(e), { isDelivered: true }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  for (const ev of ['session.receive', 'prompt.submit']) on(ev as any, (_: unknown, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  const seen: string[] = []
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.list', (_: unknown, e: any) => { seen.push(String(e.path ?? e)); return { value: [] } })
  await $.session.start({ cwd: 'C:/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'link', args: '' } as any)
  expect(seen.some(p => p.endsWith('C:/Users/nd/AppData/Roaming/Claude/claude-code-sessions'))).toBe(true)
  const got = await $.session.receive({ text: '⟦ChatLink · from “Frame” · link ZZ · hop 1 · reply to “Frame”⟧\nhi from the Mac' } as any) as any
  expect(String(got?.text)).toContain('hi from the Mac')
})
