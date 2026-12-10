import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { EmptyState, SettingGroup, SettingRow } from './claude-ui.tsx'

import type { Link, Peer, View } from '../types'

// ChatLink: link Code sessions so they relay final replies and/or user
// messages to each other. Links live in $.store (shared by every session
// running this mod); each session mirrors them into $.state for drawing.

const PANE = 'chatlink'
const ROW = 'chatlink-row'
const linkSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" ` +
  `stroke="#8A8A8A" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/>` +
  `<path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>`
const TAG = /⟦ChatLink · from “([^”]*)” · link (\w+) · hop (\d+)(?: · reply to “([^”]*)”)?⟧/
const QUIET = '[chatlink:quiet]'
const FALLBACK = '[chatlink:fallback]'
const PAGE = 8

const FRESH: View = {
  page: 'pick', picked: [], query: '', shown: PAGE,
  replies: true, prompts: false, dir: 'both', note: '', maxHops: 4, cap: 20,
}

const peers = atom({ plugin: 'mods', key: 'chatlink-peers' } as const, [], { shape: 'peers-1' })
const links = atom({ plugin: 'mods', key: 'chatlink-links' } as const, [], { shape: 'links-1' })
const counts = atom({ plugin: 'mods', key: 'chatlink-counts' } as const, {}, { shape: 'counts-1' })
const view = atom({ plugin: 'mods', key: 'chatlink-view' } as const, FRESH, { shape: 'view-1' })
const me = atom({ plugin: 'mods', key: 'chatlink-me' } as const, { key: '', cli: '', title: '' }, { shape: 'me-1' })

const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? p
const ago = (at: number, now: number) => {
  const m = Math.max(0, Math.round((now - at) / 60000))
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}
const isMine = (l: Link, k: { key: string; cli: string }) =>
  l.members.some(m => m.key === k.key || (k.cli !== '' && m.cli === k.cli))
const keyOf = (l: Link, k: { key: string; cli: string }) =>
  l.members.find(m => m.key === k.key || m.cli === k.cli)?.key ?? k.key
const canSend = (l: Link, from: string, to: string) =>
  l.dir === 'both' || (l.dir === 'out' ? from === l.origin : to === l.origin)

// The turn being answered was started by a relay: its link and hop.
let inbound: { link: string; hop: number } | null = null
const warned = new Set<string>()

async function appRoot($: EngineInterface): Promise<string | undefined> {
  const info = await $.session.info()
  const p: string = (info.transcriptPath ?? '').replace(/\\/g, '/') // Windows paths use backslashes
  const i = p.indexOf('/.claude/')
  if (i <= 0) return undefined
  const home = p.slice(0, i)
  const app = (info as any).platform === 'windows' ? 'AppData/Roaming/Claude'
    : (info as any).platform === 'linux' ? '.config/Claude' : 'Library/Application Support/Claude'
  return `${home}/${app}/claude-code-sessions`
}

async function list($: EngineInterface, dir: string) {
  try { return (await $.fs.list(dir)) as { name: string; kind: string }[] } catch { return [] }
}

// Desktop Code sessions, from the app's own session records.
async function desktopPeers($: EngineInterface): Promise<Peer[]> {
  const root = await appRoot($)
  if (!root) return []
  const out: Peer[] = []
  for (const a of await list($, root)) {
    if (a.kind !== 'dir') continue
    for (const b of await list($, `${root}/${a.name}`)) {
      if (b.kind !== 'dir') continue
      const dir = `${root}/${a.name}/${b.name}`
      for (const f of await list($, dir)) {
        if (!/^local_.*\.json$/.test(f.name)) continue
        try {
          const d = JSON.parse(String(await $.fs.read(`${dir}/${f.name}`)))
          if (d.isArchived) continue
          const cli = d.lastAssistantCliSessionId ?? d.cliSessionId
          if (!cli) continue
          out.push({
            key: d.sessionId, cli, title: d.title || 'Untitled session',
            where: base(d.cwd ?? ''), at: d.lastActivityAt ?? d.createdAt ?? 0, kind: 'desktop',
          })
        } catch { /* unreadable record: skip */ }
      }
    }
  }
  return out
}

// Terminal sessions that run this mod register themselves in the store.
async function terminalPeers($: EngineInterface, known: Set<string>): Promise<Peer[]> {
  const out: Peer[] = []
  const now = await $.clock.now()
  for (const k of await $.store.keys()) {
    if (!k.startsWith('peer:')) continue
    const p = (await $.store.get(k)) as Peer | undefined
    if (!p || known.has(p.cli)) continue
    if (now - p.at > 7 * 864e5) { await $.store.delete(k); continue }
    out.push(p)
  }
  return out
}

// Cloud sessions (claude.ai/code on a repository) don't run this mod and
// have no record on this machine: ListAgents lists the reachable ones.
// `cli` holds what a send is addressed to: the `session_…` id, else the name.
let myName = ''
async function cloudPeers($: EngineInterface): Promise<Peer[]> {
  let r: any
  try { r = await $.tool.call({ tool: 'ListAgents' }) } catch { return [] }
  if (!r || r.deny !== undefined) return []
  const res = r.result as { listing?: string; sections?: { kind: string; rows: { name?: string; ref?: string; id?: string; type?: string; status?: string }[] }[] } | undefined
  const me = /This session is (.+?)(?: \[\w+\])? —/.exec(res?.listing ?? '')
  if (me) myName = me[1]!.trim()
  // Every chat the app can message: Claude Desktop and terminal chats on this Mac, Remote Control
  // chats on your other devices, and cloud chats. A send goes to its name, or "name [ref]" if shared.
  const rows = (res?.sections ?? []).flatMap(s => s.rows.map(row => ({ ...row, section: s.kind })))
  const named = (n: string) => rows.filter(x => x.name === n).length
  const out: Peer[] = []
  for (const row of rows) {
    const name = row.name ?? row.id
    if (!name || /agent|teammate/i.test(row.section) && !/session/i.test(row.section)) continue
    const addr = row.id ?? (named(name) > 1 && row.ref ? `${name} [${row.ref}]` : name)
    const t = `${row.type ?? ''} ${row.section}`
    const kind: Peer['kind'] = /cloud/i.test(t) ? 'cloud' : /remote/i.test(t) ? 'remote' : 'desktop'
    const where = kind === 'cloud' ? 'cloud' : kind === 'remote' ? 'Remote Control' : 'this Mac'
    out.push({ key: `${kind === 'desktop' ? 'agent' : kind}:${addr}`, cli: addr, title: name, where: row.status === 'offline' ? `${where} · offline` : where, at: 0, kind })
  }
  if (!res?.sections) for (const line of (res?.listing ?? '').split('\n')) {
    const m = /^\s+(.+?) \[(\w+)\]\s+·\s+([^·]+?)\s+·/.exec(line)
    if (!m) continue
    const kind: Peer['kind'] = /cloud/i.test(m[3]!) ? 'cloud' : /remote/i.test(m[3]!) ? 'remote' : 'desktop'
    out.push({ key: `${kind === 'desktop' ? 'agent' : kind}:${m[1]}`, cli: m[1]!, title: m[1]!, where: kind === 'cloud' ? 'cloud' : kind === 'remote' ? 'Remote Control' : 'this Mac', at: 0, kind })
  }
  return out
}

async function whoAmI($: EngineInterface) {
  const cur = await read($, me)
  if (cur.cli !== '') return cur
  const cli: string = await $.session.id()
  const rec = (await desktopPeers($)).find(p => p.cli === cli)
  const who = rec
    ? { key: rec.key, cli, title: rec.title }
    : { key: `cli:${cli}`, cli, title: `${base(await $.session.cwd())} (terminal)` }
  await update($, me, () => who)
  if (!rec) {
    await $.store.set(`peer:${cli}`, {
      key: who.key, cli, title: who.title, where: base(await $.session.cwd()),
      at: await $.clock.now(), kind: 'terminal',
    } satisfies Peer)
  }
  return who
}

async function loadLinks($: EngineInterface): Promise<Link[]> {
  return ((await $.store.get('chatlink-links')) as Link[] | undefined) ?? []
}

async function saveLinks($: EngineInterface, fn: (l: Link[]) => Link[]) {
  const next = fn(await loadLinks($))
  await $.store.set('chatlink-links', next)
  await update($, links, () => next)
}

async function refresh($: EngineInterface) {
  const who = await whoAmI($)
  const all = await loadLinks($)
  const cur = await read($, links)
  if (JSON.stringify(all) !== JSON.stringify(cur)) await update($, links, () => all)
  const c: Record<string, number> = {}
  for (const l of all) if (isMine(l, who)) c[l.id] = Number((await $.store.get(`count:${l.id}:${who.cli}`)) ?? 0)
  const old = await read($, counts)
  if (JSON.stringify(c) !== JSON.stringify(old)) await update($, counts, () => c)
}

async function resolveCli($: EngineInterface, m: { key: string; cli: string }) {
  if (m.key.startsWith('local_')) {
    const rec = (await desktopPeers($)).find(p => p.key === m.key)
    if (rec) return rec.cli
  }
  return m.cli
}

// A relay from a chat this one has no link with (e.g. local → cloud): keep a reply-only
// link back to the sender's address, so this chat's final replies go back to it.
async function adopt($: EngineInterface, id: string, title: string, address: string) {
  if ((await loadLinks($)).some(l => l.id === id)) return
  const who = await whoAmI($)
  const them = { key: `cloud:${address}`, cli: address, title: title || address }
  await saveLinks($, ls => [...ls, {
    id, origin: them.key, members: [them, { key: who.key, cli: who.cli, title: who.title }],
    replies: true, prompts: false, dir: 'both', note: '', maxHops: FRESH.maxHops, cap: FRESH.cap,
    paused: false, createdAt: Date.now(),
  }])
}

// A relay runs in the background: say when it fails instead of failing silently.
async function failed($: EngineInterface, err: unknown) {
  const why = String((err as any)?.message ?? err).slice(0, 300)
  await $.store.set('chatlink-last-error', { at: Date.now(), why }).catch(() => {})
  $.ui.toast(`ChatLink couldn't relay: ${why}`)
}

// A message you typed in a linked chat: its relay counts start over, and links that paused
// only because they reached their relay limit resume. The limit stops runaway loops, not you.
async function refill($: EngineInterface) {
  const who = await whoAmI($)
  const mine = (await loadLinks($)).filter(l => isMine(l, who))
  for (const l of mine) await $.store.set(`count:${l.id}:${who.cli}`, 0)
  if (mine.some(l => l.paused && /^Reached \d+ relays$/.test(l.pausedWhy ?? '')))
    await saveLinks($, ls => ls.map(x => (isMine(x, who) && x.paused && /^Reached \d+ relays$/.test(x.pausedWhy ?? '') ? { ...x, paused: false, pausedWhy: undefined } : x)))
}

async function relay($: EngineInterface, kind: 'reply' | 'prompt', text: string, hop: number) {
  const who = await whoAmI($)
  const all = (await loadLinks($)).filter(l => isMine(l, who) && !l.paused)
  for (const l of all) {
    if (kind === 'reply' ? !l.replies : !l.prompts) continue
    if (hop > l.maxHops) {
      if (!warned.has(l.id)) $.ui.toast(`ChatLink stopped a back-and-forth after ${l.maxHops} relays.`)
      warned.add(l.id)
      continue
    }
    const ck = `count:${l.id}:${who.cli}`
    const sent = Number((await $.store.get(ck)) ?? 0)
    if (sent >= l.cap) {
      await saveLinks($, ls => ls.map(x => (x.id === l.id ? { ...x, paused: true, pausedWhy: `Reached ${l.cap} relays` } : x)))
      $.ui.toast(`ChatLink paused a link: it reached its limit of ${l.cap} relays.`)
      continue
    }
    const from = keyOf(l, who)
    const targets = l.members.filter(m => m.key !== from && canSend(l, from, m.key))
    if (targets.length === 0) continue
    const both = l.dir === 'both'
    const body = [
      `⟦ChatLink · from “${who.title.replace(/[”⟧]/g, '')}” · link ${l.id} · hop ${hop}⟧`,
      kind === 'reply' ? 'Their final reply:' : 'A message their user sent them:',
      text.length > 20000 ? `${text.slice(0, 20000)}\n[…cut]` : text,
      '',
      l.note ? `How to work together: ${l.note}` : '',
      `(Relayed automatically by ChatLink.${both ? ' If ChatLink runs in your session, your final reply goes back automatically, so don\'t also send it with SendMessage.' : ''} If you have nothing useful to add, begin your reply with ${QUIET} and it will not be relayed.)`,
    ].filter((s, i) => s !== '' || i === 3).join('\n')
    for (const t of targets) {
      const cli = await resolveCli($, t)
      const isCloud = /^(cloud|remote|agent):/.test(t.key) // addressed by name through the app
      // A chat that can answer gets this chat's address in the header, so ChatLink
      // running there (local or cloud) adopts the link and relays its replies back.
      if (isCloud && !myName) await cloudPeers($)
      const back = canSend(l, t.key, from) && myName ? ` · reply to “${myName.replace(/[”⟧]/g, '')}”` : ''
      // A cloud chat without the mods can't relay back itself: ask its Claude to. A chat that runs
      // ChatLink strips this part on arrival (session.receive), so its reply isn't sent twice.
      const text = (back ? body.replace(/⟧/, `${back}⟧`) : body) + (isCloud && back
        ? `\n${FALLBACK}\nIf ChatLink isn't running in your session, send your final reply with SendMessage to “${myName}”, starting it with this line:\n` +
          `⟦ChatLink · from “${t.title.replace(/[”⟧]/g, '')}” · link ${l.id} · hop ${hop + 1}⟧`
        : '')
      let res = await $.session.send({ to: isCloud && !cli.startsWith('session_') ? cli : { sessionId: cli }, text })
      if (!res.isDelivered && !isCloud) res = await $.session.send({ to: t.title, text }) // by name, as the app lists it
      if (!res.isDelivered) $.ui.toast(`ChatLink couldn't reach “${t.title}”: ${res.reason}`)
    }
    await $.store.set(ck, sent + 1)
  }
  await refresh($)
}

async function openDialog($: EngineInterface, page: View['page']) {
  await update($, view, () => ({ ...FRESH, page }))
  const who = await whoAmI($)
  const d = await desktopPeers($)
  const titles = new Set(d.map(p => p.title))
  const t = [...await terminalPeers($, new Set(d.map(p => p.cli))), ...(await cloudPeers($)).filter(p => !(p.kind === 'desktop' && titles.has(p.title)))]
  const all = [...d, ...t].filter(p => p.cli !== who.cli && p.key !== who.key).sort((a, b) => b.at - a.at)
  await update($, peers, () => all)
  await refresh($)
  await $.ui.open({ id: PANE, title: 'Chat Link', ...({ placement: 'full' } as {}), focus: true, closeOnEscape: true, holdToasts: true, rows: 30 })
}

export const register: Register = on => {

  on('command.run', { command: 'link' }, async $ => {
    await openDialog($, 'pick')
    return { text: 'ChatLink opened.' }
  })
  on('command.run', { command: 'links' }, async $ => {
    await openDialog($, 'manage')
    return { text: 'ChatLink links opened.' }
  })

  // Inbound relays always reach the model. Only a link you paused in this chat holds them back;
  // a link this chat doesn't know yet (sender on an older ChatLink, no reply-to) still delivers.
  on('session.receive', async ($, e, next) => {
    const m = TAG.exec(e.text)
    if (!m || e.agentId) return next(e)
    let l: Link | undefined
    try {
      if (m[4]) await adopt($, m[2]!, m[1]!, m[4]!) // first relay from a chat with no link here yet
      l = (await loadLinks($)).find(x => x.id === m[2])
    } catch (err) { void failed($, err) }
    if (l?.paused) {
      $.ui.toast(`ChatLink held a message from “${m[1]}”: the link is paused here`)
      return { consumed: 'chatlink: link paused here' }
    }
    if (l) inbound = { link: m[2]!, hop: Number(m[3]) }
    const cut = l ? e.text.indexOf(FALLBACK) : -1 // ChatLink relays the reply itself only on a known link
    return next(cut < 0 ? e : { ...e, text: e.text.slice(0, cut).trimEnd() })
  })



  // Right-click menu on any transcript row.
  on('ui.render', { component: 'ContextMenu' }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const who = await read($, me)
    const mine = (await read($, links)).filter(l => isMine(l, who))
    return (<Box flexDirection="column">{[
      <Button key="link" onPress={() => void openDialog($, 'pick')}>
        Link chat… <Text dimColor>Relay replies to and from other chats</Text>
      </Button>,
      ...(mine.length > 0
        ? [<Button key="manage" onPress={() => void openDialog($, 'manage')}>
            Manage chat links <Text dimColor>{`${mine.length} link${mine.length > 1 ? 's' : ''}`}</Text>
          </Button>]
        : []),
    ]}</Box>)
  })

  // One slim rail row in the Mods section, like "Remote Control".

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const v = await read($, view)
    const who = await read($, me)
    const now = await $.clock.now()
    const set = (fn: (v: View) => View) => void update($, view, fn)
    const close = () => void $.ui.close({ id: PANE })
    const all = await read($, peers)
    const byKey = new Map(all.map(p => [p.key, p]))

    const header = (title: string, sub: string) => (
      <Box flexDirection="column" marginBottom={1}>
        <Text bold>{title}</Text>
        <Text dimColor>{sub}</Text>
      </Box>
    )

    if (v.page === 'manage') {
      const mine = (await read($, links)).filter(l => isMine(l, who))
      const c = await read($, counts)
      const dirText = (l: Link) =>
        l.dir === 'both' ? 'both ways' : (l.dir === 'out') === (keyOf(l, who) === l.origin) ? 'from this chat' : 'into this chat'
      return (
        <Box flexDirection="column" padding={1}>
          {header('Chat links', 'Links this chat is part of. Pausing or unlinking applies to every chat in the link.')}
          {mine.length === 0 && <Text dimColor>This chat isn’t linked yet.</Text>}
          {mine.map(l => (
            <Box key={`l-${l.id}`} flexDirection="column" backgroundColor="border" padding="md" marginBottom="sm">
              <Text bold>{l.members.filter(m => m.key !== keyOf(l, who)).map(m => m.title).join(', ')}</Text>
              <Text dimColor>
                {[l.replies && 'final replies', l.prompts && 'user messages'].filter(Boolean).join(' + ')} · {dirText(l)} · {c[l.id] ?? 0}/{l.cap} relays sent · up to {l.maxHops} hops
              </Text>
              {l.note !== '' && <Text dimColor>“{l.note}”</Text>}
              {l.paused && <Text color="warning">Paused{l.pausedWhy ? ` — ${l.pausedWhy}` : ''}</Text>}
              <Box flexDirection="row" gap={1} marginTop={1}>
                <Button key={`p-${l.id}`} variant="secondary" onPress={async () => {
                  if (l.paused) await $.store.set(`count:${l.id}:${who.cli}`, 0)
                  await saveLinks($, ls => ls.map(x => (x.id === l.id ? { ...x, paused: !x.paused, pausedWhy: undefined } : x)))
                  await refresh($)
                }}>{l.paused ? 'Resume' : 'Pause'}</Button>
                <Button key={`u-${l.id}`} variant="secondary" onPress={async () => {
                  await saveLinks($, ls => ls.filter(x => x.id !== l.id))
                  $.ui.toast('Link removed.')
                }}>Unlink</Button>
              </Box>
            </Box>
          ))}
          <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
            <Button key="done" variant="secondary" role="dismiss" onPress={close}>Done</Button>
            <Button key="new" variant="primary" onPress={() => set(x => ({ ...x, page: 'pick' }))}>New link…</Button>
          </Box>
        </Box>
      )
    }

    if (v.page === 'options') {
      const toggle = (isOn: boolean, label: string, sub: string, k: 'replies' | 'prompts') => (
        <Button key={`t-${k}`} plain onPress={() => set(x => ({ ...x, [k]: !x[k] }))}>
          {isOn ? '☑' : '☐'} {label} <Text dimColor>{sub}</Text>
        </Button>
      )
      const names = v.picked.map(k => byKey.get(k)?.title ?? k)
      const ok = v.replies || v.prompts
      return (
        <Box flexDirection="column" padding={1}>
          {header('What should be linked?', `This chat ⇄ ${names.join(', ')}`)}
          <Text bold>Share</Text>
          {toggle(v.replies, 'Final replies', 'Each finished answer is sent to the linked chats', 'replies')}
          {toggle(v.prompts, 'All messages', 'Also send what you type in this chat', 'prompts')}
          <Box marginTop={1}>
            <Select key="dir" label="Direction" value={v.dir} onSelect={d => set(x => ({ ...x, dir: d as View['dir'] }))}
              options={[
                { value: 'both', label: 'Both ways' },
                { value: 'out', label: 'This chat → linked chats' },
                { value: 'in', label: 'Linked chats → this chat' },
              ]} />
          </Box>
          <Box marginTop={1}>
            <Input key="note" label="How should they work together?" rows={3} value={v.note}
              placeholder="e.g. The backend chat owns the API; the app chat asks before changing it."
              onInput={t => set(x => ({ ...x, note: t.slice(0, 600) }))} onSubmit={t => set(x => ({ ...x, note: t.slice(0, 600) }))} submitLabel="Save" />
          </Box>
          <Box flexDirection="row" gap={2} marginTop={1}>
            <Select key="hops" label="Back-and-forth limit" value={String(v.maxHops)} onSelect={s => set(x => ({ ...x, maxHops: Number(s) }))}
              options={[2, 4, 6, 10].map(n => ({ value: String(n), label: `${n} relays per exchange` }))} />
            <Select key="cap" label="Pause after" value={String(v.cap)} onSelect={s => set(x => ({ ...x, cap: Number(s) }))}
              options={[10, 20, 50, 100].map(n => ({ value: String(n), label: `${n} relays in total` }))} />
          </Box>
          <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
            <Button key="back" variant="secondary" onPress={() => set(x => ({ ...x, page: 'pick' }))}>Back</Button>
            <Button key="create" variant="primary" onPress={async () => {
              if (!ok) { $.ui.toast('Choose at least one thing to share.'); return }
              const id = Math.random().toString(36).slice(2, 10)
              const members = [
                { key: who.key, cli: who.cli, title: who.title },
                ...v.picked.map(k => byKey.get(k)).filter((p): p is Peer => !!p).map(p => ({ key: p.key, cli: p.cli, title: p.title })),
              ]
              const l: Link = {
                id, origin: who.key, members, replies: v.replies, prompts: v.prompts, dir: v.dir,
                note: v.note.trim(), maxHops: v.maxHops, cap: v.cap, paused: false, createdAt: now,
              }
              await saveLinks($, ls => [...ls, l])
              await refresh($)
              $.ui.toast(`Linked with ${names.join(', ')}.`)
              set(x => ({ ...x, page: 'manage' }))
            }}>Create link</Button>
          </Box>
        </Box>
      )
    }

    // page: pick
    const q = v.query.toLowerCase()
    const shown = all.filter(p => q === '' || `${p.title} ${p.where}`.toLowerCase().includes(q))
    const row = (p: Peer) => {
      const isPicked = v.picked.includes(p.key)
      return (
        <Button key={`s-${p.key}`} plain onPress={() =>
          set(x => ({ ...x, picked: isPicked ? x.picked.filter(k => k !== p.key) : [...x.picked, p.key] }))}>
          {isPicked ? '☑' : '☐'} {p.title}
          <Text dimColor>{e.surface === 'terminal' ? '  ' : ''}{[p.where, p.kind === 'terminal' ? 'terminal' : '', p.at ? ago(p.at, now) : ''].filter(Boolean).join(' · ')}</Text>
        </Button>
      )
    }
    return (
      <Box flexDirection="column" padding={1}>
        {header('Link chat', 'Choose the chats this one should talk to. Linked chats pass replies to each other automatically.')}
        <Input key="q" placeholder="Search chats" value={v.query} onInput={t => set(x => ({ ...x, query: t, shown: PAGE }))} onSubmit={() => {}} />
        <Box flexDirection="row" gap={2} marginTop={1}>
          <Box flexDirection="column" width="50%" backgroundColor="border" padding="md">
            <Text bold>Code</Text>
            {shown.length === 0 && <Text dimColor>No other Code sessions found.</Text>}
            {shown.slice(0, v.shown).map(row)}
            {shown.length > v.shown && (
              <Button key="more" plain dimColor onPress={() => set(x => ({ ...x, shown: x.shown + PAGE }))}>
                Show more <Text dimColor>{`${shown.length - v.shown} more`}</Text>
              </Button>
            )}
          </Box>
          <Box flexDirection="column" width="50%" backgroundColor="border" padding="md">
            <Text bold>Chat &amp; Cowork</Text>
            <Text dimColor>
              Chats and Cowork tasks run on Claude’s servers or in a sandbox that mods can’t reach, so they can’t be linked yet.
            </Text>
            <Text dimColor>Code sessions — in this app or a terminal — can be linked on the left.</Text>
          </Box>
        </Box>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginTop={1}>
          <Text dimColor>{v.picked.length === 0 ? 'Nothing selected' : `${v.picked.length} selected`}</Text>
          <Box flexDirection="row" gap={1}>
            <Button key="links" variant="secondary" onPress={() => set(x => ({ ...x, page: 'manage' }))}>Manage links</Button>
            <Button key="cancel" variant="secondary" role="dismiss" onPress={close}>Cancel</Button>
            <Button key="go" variant="primary" onPress={() => {
              if (v.picked.length === 0) { $.ui.toast('Select at least one chat to link.'); return }
              set(x => ({ ...x, page: 'options' }))
            }}>Link</Button>
          </Box>
        </Box>
      </Box>
    )
  })
}

// The Mods window: `overview` feeds the General row, `page` draws this mod's page.
async function togglePause($: any, l: Link, cli: string) {
  if (l.paused) await $.store.set(`count:${l.id}:${cli}`, 0)
  await saveLinks($, ls => ls.map(x => (x.id === l.id ? { ...x, paused: !x.paused, pausedWhy: undefined } : x)))
  await refresh($)
}

async function unlink($: any, id: string) {
  await saveLinks($, ls => ls.filter(x => x.id !== id))
  await refresh($)
}

async function mine($: any) {
  const who = await read($, me)
  return { who, list: (await read($, links)).filter(l => isMine(l, who)) }
}

export async function overview($: any, els: any) {
  const { Button } = els
  const { list } = await mine($)
  const active = list.filter(l => !l.paused).length
  return {
    status: active ? `On · ${active} active link${active > 1 ? 's' : ''}` : list.length ? `Off · ${list.length} paused` : 'Off · no links yet',
    control: <Button key="chatlink-o-b" variant="secondary" label="Link chats…" onPress={() => void openDialog($, 'pick')} />,
  }
}

export async function page($: any, els: any) {
  const { Box, Button } = els
  const { who, list } = await mine($)
  const active = list.filter(l => !l.paused).length
  const dir = (l: Link) => l.dir === 'both' ? 'both ways' : (l.dir === 'out') === (keyOf(l, who) === l.origin) ? 'from this chat' : 'into this chat'
  const rows = list.map(l => SettingRow(els, `chatlink-l-${l.id}`,
    l.members.filter(m => m.key !== keyOf(l, who)).map(m => m.title).join(', ') || 'Linked chat',
    `${l.paused ? `Paused${l.pausedWhy ? ` · ${l.pausedWhy}` : ''}` : 'Active'} · ${[l.replies && 'replies', l.prompts && 'messages'].filter(Boolean).join(' and ')} · ${dir(l)}`,
    <Box flexDirection="row" gap="sm">
      <Button key={`chatlink-p-${l.id}`} variant="secondary" label={l.paused ? 'Resume' : 'Pause'} onPress={() => togglePause($, l, who.cli)} />
      <Button key={`chatlink-u-${l.id}`} variant="secondary" label="Unlink" onPress={() => unlink($, l.id)} />
    </Box>))
  return [
    SettingGroup(els, 'chatlink-g1', null, [
      SettingRow(els, 'chatlink-on', 'Link chats', active ? `${active} active link${active > 1 ? 's' : ''}` : 'Pick chats to pass replies or messages to',
        <Button key="chatlink-on-b" variant="primary" label="Link chats…" onPress={() => void openDialog($, 'pick')} />),
    ]),
    list.length ? SettingGroup(els, 'chatlink-g2', 'This chat’s links', rows)
      : EmptyState(els, 'chatlink-empty', 'No links yet', 'Linked chats pass replies to each other as you work.', 'link'),
  ]
}

// Run by the hub's single `session.start` hook (one module per plugin).
export async function sessionStart($: any, e: any, next: any) {
    const r = await next(e)
    await $.command.register({ name: 'link', description: 'Link this chat with other chats' })
    await $.command.register({ name: 'links', description: 'Manage, pause or unlink this chat’s links' })
    await refresh($)
    $.clock.every(4000, () => { void refresh($) })
    return r
}

// Run by the hub's single `turn.complete` hook (one module per plugin).
export async function turnComplete($: any, e: any, next: any) {
    const r = await next(e)
    if (e.agentId || e.reason !== 'answer') return r
    const hop = inbound ? inbound.hop + 1 : 1
    inbound = null
    const text = (e.answer ?? '').trim()
    if (text === '' || text.startsWith(QUIET)) return r
    void relay($, 'reply', text, hop).catch(err => failed($, err))
    return r
}

// Run by the hub's single `prompt.submit` hook (one module per plugin).
export async function promptSubmit($: any, e: any, next: any) {
    const r = await next(e)
    if (e.command || e.isMeta) return r
    const m = TAG.exec(e.text)
    if (m) {
      inbound = { link: m[2]!, hop: Number(m[3]) }
      if (m[4]) void adopt($, m[2]!, m[1]!, m[4]!)
    } else {
      inbound = null
      warned.clear()
      await refill($) // you're here: the relay budget starts over and cap-paused links resume
      void relay($, 'prompt', e.text, 1).catch(err => failed($, err))
    }
    return r
}

// A few words for the Mods bar above the prompt.
export async function glance($: any): Promise<string> {
  const who = await read($, me)
  const n = (await read($, links)).filter(l => isMine(l, who) && !l.paused).length
  return n ? `${n} link${n > 1 ? 's' : ''}` : ''
}
