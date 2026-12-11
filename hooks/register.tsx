import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { NavRow, SettingGroup, SettingsWindow } from './claude-ui.tsx'
import type { NavItem } from './claude-ui.tsx'

import { overview as caffeinatorOverview, page as caffeinatorPage, register as caffeinator, sessionStart as caffeinatorSessionStart, turnStart as caffeinatorTurnStart, turnComplete as caffeinatorTurnComplete } from './caffeinator.tsx'
import { overview as routerOverview, page as routerPage, register as router, sessionStart as routerSessionStart, turnStart as routerTurnStart, turnComplete as routerTurnComplete, promptSubmit as routerPromptSubmit } from './router.tsx'
import { overview as usageOverview, page as usagePage, register as usage, sessionStart as usageSessionStart, promptSubmit as usagePromptSubmit } from './usage.tsx'
import { overview as refineOverview, page as refinePage, register as refine, sessionStart as refineSessionStart } from './refine.tsx'
import { overview as efficientOverview, page as efficientPage, register as efficient, sessionStart as efficientSessionStart, promptSubmit as efficientPromptSubmit } from './efficient.tsx'
import { overview as chatlinkOverview, page as chatlinkPage, register as chatlink, sessionStart as chatlinkSessionStart, turnComplete as chatlinkTurnComplete, promptSubmit as chatlinkPromptSubmit } from './chatlink.tsx'

// The Mods window (/mods): a Settings Window with a General overview and a page per mod.
// To add a mod: give its module `overview`, `page` and `glance`, then list it in NAV and PAGES below.
const MENU = 'mods'
const current = atom({ plugin: 'mods', key: 'mods-page' } as const, 'general')

const NAV: NavItem[] = [
  { id: 'general', label: 'General', icon: 'settings', about: 'Every mod at a glance. Changes apply right away.' },
  { id: 'caffeinator', label: 'Caffeinator', icon: 'bolt', divider: true, about: 'Keeps your Mac awake while Claude works.' },
  { id: 'router', label: 'Model router', icon: 'sliders', about: 'Picks a model and effort for each message, so simple asks cost less.' },
  { id: 'usage', label: 'Usage target', icon: 'clock', about: 'Warns you before you use too much of your plan’s limits.' },
  { id: 'chatlink', label: 'Chat link', icon: 'link', about: 'Lets chats pass replies and messages to each other.' },
  { id: 'refine', label: 'Refine', icon: 'sparkle', about: 'Type /refine before a prompt: a cheap model rewrites it for you to review and send.' },
  { id: 'efficient', label: 'Efficient mode', icon: 'gauge', about: 'More work per unit of usage, at the same quality and effort.' },
]

async function body($: any, els: any, id: string) {
  if (id === 'caffeinator') return caffeinatorPage($, els)
  if (id === 'router') return routerPage($, els)
  if (id === 'usage') return usagePage($, els)
  if (id === 'chatlink') return chatlinkPage($, els)
  if (id === 'refine') return refinePage($, els)
  if (id === 'efficient') return efficientPage($, els)
  const { Text } = els
  const rows = [
    { id: 'caffeinator', o: await caffeinatorOverview($, els) },
    { id: 'router', o: await routerOverview($, els) },
    { id: 'usage', o: await usageOverview($, els) },
    { id: 'chatlink', o: await chatlinkOverview($, els) },
    { id: 'refine', o: await refineOverview($, els) },
    { id: 'efficient', o: await efficientOverview($, els) },
  ]
  const on = rows.filter(r => r.o.status.startsWith('On')).length
  return [
    <Text key="general-sum" size="footnote" color="text-secondary" tabular>{`${on} of ${rows.length} mods on`}</Text>,
    SettingGroup(els, 'general-g', null, rows.map(r => {
      const n = NAV.find(x => x.id === r.id)!
      return NavRow(els, `general-${r.id}`, { icon: n.icon, label: n.label, status: r.o.status, control: r.o.control, onOpen: () => update($, current, () => r.id) })
    })),
  ]
}

let isOpen = false

async function close($: EngineInterface) {
  isOpen = false
  await $.ui.close({ id: MENU }).catch(() => {})
}

async function toggle($: EngineInterface) {
  if (isOpen) { isOpen = false; await $.ui.close({ id: MENU }).catch(() => {}); return }
  isOpen = true
  // 'full' is the Settings Window placement; this engine (2.1.328) drops it, so also ask for a wide, tall pane.
  void $.ui.open({ id: MENU, title: 'Mods', focus: true, closeOnEscape: true, placement: 'full', columns: 160, rows: 48 } as any)
    .finally(() => { isOpen = false })
}

export const register: Register = (on, ctx) => {
  caffeinator(on, ctx); router(on, ctx); usage(on, ctx); chatlink(on, ctx); refine(on, ctx); efficient(on, ctx)
  // Events several mods use run as one chain, in menu order.
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'mods', description: 'Open the Mods window', argumentHint: '[general|caffeinator|router|usage|chatlink|refine|efficient]', immediate: true })
    return ((x: any) => caffeinatorSessionStart($, x, (x: any) => routerSessionStart($, x, (x: any) => usageSessionStart($, x, (x: any) => chatlinkSessionStart($, x, (x: any) => refineSessionStart($, x, (x: any) => efficientSessionStart($, x, next)))))))(e)
  })
  on('turn.start', async ($, e, next) => ((x: any) => caffeinatorTurnStart($, x, (x: any) => routerTurnStart($, x, next)))(e))
  on('turn.complete', async ($, e, next) => ((x: any) => caffeinatorTurnComplete($, x, (x: any) => routerTurnComplete($, x, (x: any) => chatlinkTurnComplete($, x, next))))(e))
  on('prompt.submit', async ($, e, next) => ((x: any) => routerPromptSubmit($, x, (x: any) => usagePromptSubmit($, x, (x: any) => chatlinkPromptSubmit($, x, (x: any) => efficientPromptSubmit($, x, next)))))(e))

  on('command.run', { command: 'mods' }, async ($, e) => {
    // `/mods <page>` opens straight to a page: general, caffeinator, router, usage, chatlink.
    const want = String(e.args ?? '').trim().toLowerCase()
    const page = NAV.find(n => n.id === want || n.label.toLowerCase() === want)
    if (page) { await update($, current, () => page.id); if (!isOpen) await toggle($) } else await toggle($)
    return { text: isOpen ? `Opened ${page?.label ?? 'Mods'} · Esc closes` : 'Closed Mods' }
  })

  on('ui.render', { component: 'Pane', requestId: MENU }, async ($, e) => {
    // The terminal offers Svg but never draws it: drop it there so the kit's text fallbacks show.
    const els: any = { ...$.ui.resolve(e) }
    if ((e as any).surface === 'terminal') els.Svg = undefined
    const id = await read($, current)
    return SettingsWindow(els, {
      title: 'Mods', nav: NAV, current: id,
      onNav: (to: string) => update($, current, () => to),
      onClose: () => close($), width: e.props.bodyColumns,
      body: await body($, els, id),
    })
  })
}
