import { expect, test } from 'claude-code/testing'

test('/mods works in a cloud chat: Caffeinator steps aside, Chat link lists cloud sessions', async ($, on) => {
  const ran: unknown[] = []
  on('command.register', () => ({ value: { command: 'mods' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.info', () => ({ value: { transcriptPath: '/home/user/.claude/projects/x/t.jsonl', cwd: '/repo', isWorkspaceRemote: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/x' } }))
  on('process.run', (_: unknown, e: unknown) => (ran.push(e), { value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 'c1' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('tool.call', { tool: 'ListAgents' }, () => ({ result: { listing: 'This session is Web [ab12cd] — …', sections: [{ kind: 'peer', total: 1, rows: [{ name: 'Lowline OS - Online', id: 'session_abc', type: 'cloud' }] }] } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'mods', args: '' } as any)
  const ui = await $.ui.mount({
    plugin: 'mods', surface: 'desktop', component: 'Pane', requestId: 'mods',
    props: { title: 'Mods', isFocused: true, bodyColumns: 120, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any,
  })
  const has = async (text: RegExp) => !!(await ui.find({ type: 'Text', text }))
  expect(await has(/Not in cloud chats/)).toBe(true)
  await ui.press({ key: 'general-caffeinator-open' })
  expect(await has(/Not available in cloud chats/)).toBe(true)
  expect(ran.length).toBe(0)
  await $.command.run({ command: 'link', args: '' } as any)
  await ui.unmount()
  const pick = await $.ui.mount({
    plugin: 'mods', surface: 'desktop', component: 'Pane', requestId: 'chatlink',
    props: { title: 'Chat Link', isFocused: true, bodyColumns: 80, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 30 }, view: {} } as any,
  })
  expect(JSON.stringify(await pick.find({ text: /Lowline OS - Online/ } as any))).toContain('Lowline')
  await pick.unmount()
})
