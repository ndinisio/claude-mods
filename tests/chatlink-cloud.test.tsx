import { expect, test } from 'claude-code/testing'

declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

test('a cloud chat adopts a link from its first relay and sends its reply back', async ($, on) => {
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

  // First relay from a Mac chat this cloud chat has never linked with: it carries a reply address.
  const relay = '⟦ChatLink · from “Claude Mods” · link L1 · hop 1 · reply to “Claude Mods on Mac”⟧\nTheir final reply:\nhello'
  const got = await $.session.receive({ text: `${relay}\n[chatlink:fallback]\nIf ChatLink isn't running in your session, send your final reply with SendMessage…` } as any) as any
  expect(String(got?.text ?? '')).not.toContain('chatlink:fallback')
  const saved = store.get('chatlink-links') as any[]
  expect(saved?.[0]?.id).toBe('L1')

  // Its answer goes back to the Mac chat's address, tagged with the next hop.
  await $.prompt.submit({ text: relay } as any)
  await $.turn.complete({ reason: 'answer', answer: 'hi back' } as any)
  await new Promise(r => setTimeout(r, 20))
  expect(sent.some(s => s.to === 'Claude Mods on Mac' && /link L1 · hop 2/.test(s.text) && /hi back/.test(s.text))).toBe(true)
})
