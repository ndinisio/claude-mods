import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import { SettingGroup, SettingRow, Switch } from './claude-ui.tsx'
import { isUserPrompt } from './origin.tsx'

// /efficient: Claude does as much work as it can per unit of usage. Model and effort stay the
// same: it saves by working leaner (searching before reading, batching, short replies), never
// by thinking less or skipping checks. The full rules go out once per session, then a short reminder.

const state = atom({ plugin: 'mods', key: 'efficient-on' } as const, false, { shape: 'efficient-1' })

export const RULES = `Efficient mode is on: get the most correct work done per unit of usage. Keep your full intelligence and effort; save only by working leaner.
- Search (grep/glob) for the specific code before reading; read only the parts you need, not whole files.
- Don't re-read files or rerun commands whose results you already have and that haven't changed.
- Send independent tool calls together in one message; combine shell steps into one command where safe.
- Make targeted edits rather than rewriting files. Filter large outputs (head, grep, quiet flags) instead of printing them.
- Use subagents only when they clearly save more than they cost; give simple search or summary subagents a cheaper model (e.g. Haiku).
- Keep replies short: results, decisions, risks. Don't restate the request or recap tool output.
- Never skip investigation, tests or verification the task needs: a wrong answer costs more than any saving.`
export const REMINDER = 'Efficient mode is still on: same quality and effort, leaner work (search before reading, no repeats, batch calls, short replies).'
const OFF = 'Efficient mode is now off: work as you normally would.'

let told: 'full' | 'off' | null = null // what this session's model has been told so far

export async function promptSubmit($: any, e: any, next: any) {
  if (!isUserPrompt(e)) return next(e)
  const on = await read($, state)
  let note: string | null = null
  if (on) { note = told === 'full' ? REMINDER : RULES; told = 'full' }
  else if (told === 'full') { note = OFF; told = 'off' }
  return next(note ? { ...e, context: [...(e.context ?? []), note] } : e)
}

function set($: any, v: boolean) { return update($, state, () => v) }

export const register: Register = on => {
  on('command.run', { command: 'efficient' }, async ($, e) => {
    const arg = String(e.args ?? '').trim().toLowerCase()
    const v = arg === 'on' ? true : arg === 'off' ? false : !(await read($, state))
    await set($, v)
    return { text: v ? 'Efficient mode on · same quality, leaner work from your next message' : 'Efficient mode off', isTextDisplayOnly: true }
  })
}

export async function sessionStart($: any, e: any, next: any) {
  told = null
  await $.command.register({ name: 'efficient', description: 'Toggle efficient mode: more work per unit of usage, same quality', argumentHint: '[on|off]', immediate: true })
  return next(e)
}

export async function overview($: any, els: any) {
  const on = await read($, state)
  return { status: on ? 'On' : 'Off', control: Switch(els, 'efficient-o-s', on, 'Efficient mode', () => set($, !on)) }
}

export async function page($: any, els: any) {
  const on = await read($, state)
  const { Text } = els
  return [
    SettingGroup(els, 'efficient-g1', null, [
      SettingRow(els, 'efficient-on', 'Efficient mode', on ? 'On · applies from your next message, in every chat' : 'Off',
        Switch(els, 'efficient-switch', on, 'Efficient mode', () => set($, !on))),
    ]),
    SettingGroup(els, 'efficient-g2', 'What Claude is told', [
      <Text key="efficient-rules" size="footnote" color="text-secondary">{RULES.split('\n').slice(1).join('\n')}</Text>,
    ]),
  ]
}
