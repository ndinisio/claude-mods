// Whether a submitted prompt is the user's own message (typed, queued, from the desktop app,
// Remote Control or the SDK), as opposed to a notification, a relay or another plugin's prompt.
// Newer engines stamp the user's own with an origin (`human`, `composer`, `bridge`, `sdk`);
// older ones leave it out.
const USER_KINDS = new Set(['human', 'composer', 'bridge', 'sdk', 'user'])

export function isUserPrompt(e: any): boolean {
  if (e?.command || e?.isMeta) return false
  const o = e?.origin
  if (!o) return true
  if (o.kind === 'plugin') return Boolean(o.asUser)
  return USER_KINDS.has(String(o.kind))
}
