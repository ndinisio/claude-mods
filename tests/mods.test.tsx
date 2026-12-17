import { expect, test } from 'claude-code/testing'

test('/mods opens a Settings Window with a page per mod', async ($, on) => {
  const opened: any[] = []
  on('command.register', () => ({ value: { command: 'mods' } }))
  const closed: any[] = []
  on('ui.close', (_: unknown, e: any) => { closed.push(e); return { value: undefined } })
  on('ui.open', (_: unknown, e: any) => { opened.push(e); return { value: { isPlaced: true } } })
  on('session.info', () => ({ value: { transcriptPath: '/t/test.jsonl', cwd: '/' } }))
  on('clock.every', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/x' } }))
  on('process.run', () => ({ value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }))
  on('clock.now', () => ({ value: 0 }))
  on('session.cwd', () => ({ value: '/' }))
  on('session.id', () => ({ value: 'test-session' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'mods', args: '' } as any)
  expect(opened.some(o => o.id === 'mods' && o.columns === 160)).toBe(true)
  const mount = (cols: number) => $.ui.mount({
    plugin: 'mods', surface: 'desktop', component: 'Pane', requestId: 'mods',
    props: { title: 'Mods', isFocused: true, bodyColumns: cols, placement: 'full', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any,
  })
  const ui = await mount(120)
  const has = async (text: RegExp) => !!(await ui.find({ type: 'Text', text }))
  // General: a summary, then a row per mod with its status and switch.
  for (const re of [/^General$/, /^Caffeinator$/, /^Model router$/, /1 of 6 mods on/, /Off · uses the model you pick/, /Off · no limit set/])
    expect(await has(re)).toBe(true)
  await ui.press({ key: 'router-o-s-b' })
  expect(await has(/2 of 6 mods on/)).toBe(true)
  // A General row opens its page.
  await ui.press({ key: 'general-router-open' })
  for (const re of [/^Max quality$/, /^Max efficiency$/, /^Balanced · Sonnet/, /Step up after failures/, /No turns yet/])
    expect(await has(re)).toBe(true)
  // Slider stops move the level and its readout.
  await ui.press({ key: 'router-level-4-b' })
  expect(await has(/^Max efficiency · Haiku/)).toBe(true)
  // The window starts open; pressing a stop moves the nearer end, and a one-option window disables Leaning.
  expect(await has(/^Haiku · low to Opus · xhigh$/)).toBe(true)
  await ui.press({ key: 'router-window-2-b' })
  expect(await has(/^Sonnet · medium to Opus · xhigh$/)).toBe(true)
  await ui.press({ key: 'router-window-4-b' })
  expect(await has(/^Sonnet · medium to Opus · high$/)).toBe(true)
  await ui.press({ key: 'router-window-3-b' })
  expect(await has(/^Sonnet · medium to Sonnet · high$/)).toBe(true)
  await ui.press({ key: 'router-window-3-b' })
  expect(await has(/^Always Sonnet · high$/)).toBe(true)
  expect(await has(/nothing to lean between/)).toBe(true)
  expect(await ui.find({ key: 'router-level-0-b' })).toBeFalsy()
  // Usage targets move with the slider.
  await ui.press({ key: 'nav-usage-b' })
  await ui.press({ key: 'usage-five-3-b' })
  expect(await has(/^Warn at 70%$/)).toBe(true)
  expect(await has(/^On · 5-hour/)).toBe(true)
  await ui.press({ key: 'nav-caffeinator-b' })
  expect(await has(/Awake with lid closed/)).toBe(true)
  await ui.press({ key: 'nav-chatlink-b' })
  expect(await has(/^No links yet$/)).toBe(true)
  // Close is the host's dismiss button.
  await ui.press({ key: 'settings-close' })
  expect(closed.some(c => c.id === 'mods')).toBe(true)
  await ui.unmount()
  // `/mods usage` opens straight to that page; its switch is drawn on a terminal too.
  await $.command.run({ command: 'mods', args: 'usage' } as any)
  const term = await $.ui.mount({
    plugin: 'mods', surface: 'terminal', component: 'Pane', requestId: 'mods',
    props: { title: 'Mods', isFocused: true, bodyColumns: 70, placement: 'dock', anchoredEdges: [], scroll: { offset: 0, bodyRows: 40 }, view: {} } as any,
  })
  expect(await term.find({ type: 'Text', text: /5-hour window/ })).toBeTruthy()
  expect(await term.find({ type: 'Text', text: /● On/ })).toBeTruthy()
  await term.unmount()
  // Narrow (side dock): still draws the nav and the page.
  const narrow = await mount(60)
  expect(await narrow.find({ key: 'nav-general-b' })).toBeTruthy()
  await narrow.unmount()
})
