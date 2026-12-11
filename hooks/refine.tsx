import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import { InfoRow, Segmented, SettingGroup, SettingRow, Switch } from './claude-ui.tsx'

// /refine <prompt>: a cheap model rewrites the prompt and puts it in the prompt box for you to
// review and send. The rewrite runs once per use, with no history, so it costs very little.

type Model = 'haiku' | 'sonnet'
type Settings = { isOn: boolean; model: Model; uses: number; lastTokens: number }
const settings = atom({ plugin: 'mods', key: 'refine-settings' } as const,
  { isOn: true, model: 'haiku', uses: 0, lastTokens: 0 } as Settings, { shape: 'refine-1' })

const SYSTEM = `You rewrite a user's prompt for Claude Code, an AI coding agent, so it gets a better result.
Keep the user's intent, scope, constraints, names, paths, code and wording of requirements exactly; never add requirements they didn't ask for.
Fix spelling and grammar, make vague parts specific only where the prompt itself implies how, order the steps, and state what "done" looks like when the prompt implies it.
Keep it concise: no greetings, no headings unless the prompt has several parts, no commentary.
Reply with the rewritten prompt only.`

const NAMES: Record<Model, string> = { haiku: 'Haiku', sonnet: 'Sonnet' }

export async function refine($: any, text: string): Promise<{ text: string }> {
  const s = await read($, settings)
  const draft = text.trim()
  if (!s.isOn) return { text: 'Refine is off. Turn it on in /mods refine.' }
  if (!draft) return { text: 'Type /refine followed by your prompt.' }
  const r = await $.model.complete({ model: s.model, system: SYSTEM, prompt: draft, effort: 'low', maxTokens: 4000, timeoutMs: 60_000 })
  if (!r.isAnswered) return { text: `Couldn't refine: ${r.reason}${r.status ? ` ${r.status}` : ''}. Your prompt is unchanged.` }
  const out = r.text.trim()
  const f = await $.prompt.fill({ text: out, mode: 'replace' }).catch(() => ({ isFilled: false }))
  const used = (r.usage?.input_tokens ?? 0) + (r.usage?.output_tokens ?? 0)
  await update($, settings, v => ({ ...v, uses: v.uses + 1, lastTokens: used }))
  if (f.isFilled) return { text: `Refined with ${NAMES[s.model]} · it's in the prompt box: edit it or press Enter to send` }
  // No prompt box to write into (some surfaces draw their own): show it to copy instead.
  return { text: `Refined with ${NAMES[s.model]} · copy it into the prompt box:\n\n${out}` }
}

export const register: Register = on => {
  on('command.run', { command: 'refine' }, async ($, e) => ({ ...(await refine($, String(e.args ?? ''))), isTextDisplayOnly: true }))
}

export async function sessionStart($: any, e: any, next: any) {
  await $.command.register({ name: 'refine', description: 'Rewrite a prompt with a cheap model, then review and send it', argumentHint: '<prompt>', immediate: true })
  return next(e)
}

function toggle($: any) { return update($, settings, v => ({ ...v, isOn: !v.isOn })) }

export async function overview($: any, els: any) {
  const s = await read($, settings)
  return { status: s.isOn ? `On · ${NAMES[s.model]}` : 'Off', control: Switch(els, 'refine-o-s', s.isOn, 'Refine', () => toggle($)) }
}

export async function page($: any, els: any) {
  const s = await read($, settings)
  return [
    SettingGroup(els, 'refine-g1', null, [
      SettingRow(els, 'refine-on', 'Refine', s.isOn ? 'Type /refine before a prompt to rewrite it' : 'Off: /refine does nothing',
        Switch(els, 'refine-switch', s.isOn, 'Refine', () => toggle($))),
      SettingRow(els, 'refine-model', 'Model', 'Haiku is the cheapest; Sonnet rewrites long prompts more carefully',
        Segmented(els, 'refine-seg', [{ value: 'haiku', label: 'Haiku' }, { value: 'sonnet', label: 'Sonnet' }], s.model,
          (m: Model) => update($, settings, v => ({ ...v, model: m })), !s.isOn)),
    ]),
    SettingGroup(els, 'refine-g2', 'Activity', [
      InfoRow(els, 'refine-uses', 'Prompts refined', s.uses ? `${s.uses} · last used ${s.lastTokens.toLocaleString()} tokens` : 'None yet'),
    ]),
  ]
}
