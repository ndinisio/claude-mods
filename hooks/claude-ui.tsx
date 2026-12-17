// Claude Native Design System — mod kit.
// Drop-in building blocks for Claude Code mods that look first-party in the desktop app.
// Copy this file into a mod's hooks/ folder and import from './claude-ui.tsx'.
// Every function takes `els` = $.ui.resolve(e). Pure: no state, no $ calls.

// ─── Raw colors, only for Svg markup (an Svg is an image: it cannot read theme tokens) ───
// [light, dark]. Everywhere else use theme names (TOKEN below), never hex.
export const RAW = {
  accent: ['#257de0', '#257de0'], accentHover: ['#2370cd', '#2370cd'],
  trackOff: ['#878787', '#878787'], knob: ['#ffffff', '#ffffff'],
  knobEdge: ['rgba(0,0,0,0.12)', 'rgba(0,0,0,0.30)'],
  fillControl: ['rgba(11,11,11,0.10)', 'rgba(255,255,255,0.10)'],
  line: ['rgba(0,0,0,0.08)', 'rgba(255,255,255,0.04)'],
  lineStrong: ['rgba(11,11,11,0.20)', 'rgba(255,255,255,0.20)'],
  icon: ['rgba(0,0,0,0.60)', 'rgba(255,255,255,0.57)'],
  iconStrong: ['rgba(0,0,0,0.90)', 'rgba(255,255,255,0.93)'],
  success: ['#10a122', '#10a122'], warning: ['#fbb315', '#fbb315'], danger: ['#c83839', '#dc3c3d'],
  pro: ['#785ee8', '#785ee8'], brand: ['#d97757', '#d97757'], muted: ['#878787', '#878787'],
} as const
type Raw = keyof typeof RAW

// Theme names the host resolves per light/dark (desktop + mobile). Use these on Box/Text.
export const TOKEN = {
  page: 'surface-0', panel: 'surface-1', raised: 'surface-2',
  text: 'text-primary', text2: 'text-secondary', muted: 'text-muted', disabled: 'text-disabled',
  border: 'border', borderStrong: 'border-strong', borderStronger: 'border-stronger',
  accent: 'text-accent', accentBg: 'bg-accent', accentFill: 'fill-accent',
  danger: 'text-danger', dangerBg: 'bg-danger', success: 'text-success', successBg: 'bg-success',
  warning: 'text-warning', warningBg: 'bg-warning', pro: 'text-pro', proBg: 'bg-pro',
  primaryFill: 'fill-primary', onPrimary: 'on-primary',
} as const

// Wraps SVG body so it follows the OS/app light-dark setting via its own <style>.
// `cls` maps a class name to a [light, dark] fill or stroke.
export function svgDoc(w: number, h: number, body: string, cls: Record<string, { fill?: Raw; stroke?: Raw }> = {}) {
  const rule = (i: 0 | 1) => Object.entries(cls).map(([c, v]) =>
    `.${c}{${v.fill ? `fill:${RAW[v.fill][i]};` : ''}${v.stroke ? `stroke:${RAW[v.stroke][i]};` : ''}}`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<style>${rule(0)}@media (prefers-color-scheme: dark){${rule(1)}}</style>${body}</svg>`
}

// ─── Control drawings (exact CDS geometry) ───
// Switch: 32×20 track, full radius, 16px white knob inset 2px. On = fill-accent, off = gray-400.
export const switchSvg = (on: boolean, disabled = false) => svgDoc(32, 20,
  `<g opacity="${disabled ? 0.4 : 1}"><rect class="t" width="32" height="20" rx="10"/>` +
  `<circle class="k" cx="${on ? 22 : 10}" cy="10" r="8"/></g>`,
  { t: { fill: on ? 'accent' : 'trackOff' }, k: { fill: 'knob' } })

// Checkbox: 20px box, 5px radius; checked = accent fill + white check; unchecked = 1px strong border.
export const checkboxSvg = (on: boolean) => svgDoc(20, 20, on
  ? `<rect class="f" width="20" height="20" rx="5"/><path d="M5.5 10.2l3 3 6-6.4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  : `<rect class="b" x=".5" y=".5" width="19" height="19" rx="4.5" fill="none"/>`,
  { f: { fill: 'accent' }, b: { stroke: 'lineStrong' } })

// Radio: 20px; selected = accent ring 6px dot.
export const radioSvg = (on: boolean) => svgDoc(20, 20, on
  ? `<circle class="f" cx="10" cy="10" r="10"/><circle cx="10" cy="10" r="4" fill="#fff"/>`
  : `<circle class="b" cx="10" cy="10" r="9.5" fill="none"/>`,
  { f: { fill: 'accent' }, b: { stroke: 'lineStrong' } })

// Stepped slider: 4px track (fill-control), accent fill to the handle, 2px stop dots, 16px white handle with hairline edge.
export function sliderSvg(steps: number, at: number, w = 280, disabled = false) {
  const pad = 9, x = (i: number) => pad + ((w - 2 * pad) * i) / Math.max(1, steps - 1)
  const dots = Array.from({ length: steps }, (_, i) => `<circle class="${i <= at && !disabled ? 'dOn' : 'dOff'}" cx="${x(i)}" cy="10" r="1.5"/>`).join('')
  return svgDoc(w, 20,
    `<rect class="tr" x="${pad}" y="8" width="${w - 2 * pad}" height="4" rx="2"/>` +
    `<rect class="fi" x="${pad}" y="8" width="${x(at) - pad}" height="4" rx="2"/>${dots}` +
    `<circle class="h" cx="${x(at)}" cy="10" r="8" stroke-width="1"/>`,
    { tr: { fill: 'fillControl' }, fi: { fill: disabled ? 'trackOff' : 'accent' }, dOn: { fill: 'knob' }, dOff: { fill: 'muted' }, h: { fill: 'knob', stroke: 'knobEdge' } })
}

// Two-ended slider: the window between `lo` and `hi` is filled in accent, with a handle at each end.
export function rangeSliderSvg(steps: number, lo: number, hi: number, w = 280, disabled = false) {
  const pad = 9, x = (i: number) => pad + ((w - 2 * pad) * i) / Math.max(1, steps - 1)
  const dots = Array.from({ length: steps }, (_, i) => `<circle class="${i >= lo && i <= hi && !disabled ? 'dOn' : 'dOff'}" cx="${x(i)}" cy="10" r="1.5"/>`).join('')
  return svgDoc(w, 20,
    `<rect class="tr" x="${pad}" y="8" width="${w - 2 * pad}" height="4" rx="2"/>` +
    `<rect class="fi" x="${x(lo)}" y="8" width="${x(hi) - x(lo)}" height="4" rx="2"/>${dots}` +
    `<circle class="h" cx="${x(lo)}" cy="10" r="8" stroke-width="1"/><circle class="h" cx="${x(hi)}" cy="10" r="8" stroke-width="1"/>`,
    { tr: { fill: 'fillControl' }, fi: { fill: disabled ? 'trackOff' : 'accent' }, dOn: { fill: 'knob' }, dOff: { fill: 'muted' }, h: { fill: 'knob', stroke: 'knobEdge' } })
}

// Pressing a stop moves the nearer end of the window to it (on a tie, the end on that side of the middle).
// Pressing an end that is already set narrows the window to that one stop.
export function nudgeRange(lo: number, hi: number, i: number): [number, number] {
  if (lo < hi && (i === lo || i === hi)) return [i, i]
  if (i < lo) return [i, hi]
  if (i > hi) return [lo, i]
  return i - lo < hi - i || (i - lo === hi - i && i < (lo + hi) / 2) ? [i, hi] : [lo, i]
}

// Usage meter: 6px track, a fill to `frac` (0–1) in `tone`, and an optional target tick at `mark`.
export function meterSvg(frac: number, tone: Raw = 'accent', mark?: number, w = 280) {
  const f = Math.max(0, Math.min(1, frac)), m = mark == null ? '' : `<rect class="mk" x="${Math.round(Math.max(0, Math.min(1, mark)) * (w - 2))}" y="0" width="2" height="10" rx="1"/>`
  return svgDoc(w, 10, `<rect class="tr" y="2" width="${w}" height="6" rx="3"/><rect class="fi" y="2" width="${Math.round(f * w)}" height="6" rx="3"/>${m}`,
    { tr: { fill: 'fillControl' }, fi: { fill: tone }, mk: { fill: 'iconStrong' } })
}

// Status dot (8px) for a row's live state.
export const dotSvg = (tone: 'success' | 'warning' | 'danger' | 'muted' | 'accent' | 'pro' = 'success') =>
  svgDoc(8, 8, `<circle class="d" cx="4" cy="4" r="4"/>`, { d: { fill: tone } })

// Full-width 1px hairline divider (markup is wide; the slot clips it).
export const hairlineSvg = (strong = false) =>
  svgDoc(4000, 1, `<rect class="l" width="4000" height="1"/>`, { l: { fill: strong ? 'lineStrong' : 'line' } })
export const vlineSvg = () => svgDoc(1, 4000, `<rect class="l" width="1" height="4000"/>`, { l: { fill: 'line' } })

// ─── Icons: 16px grid, 1.5 stroke, round caps — the CDS icon weight ───
const P: Record<string, string> = {
  settings: '<circle cx="8" cy="8" r="2.25"/><path d="M8 1.75v1.5M8 12.75v1.5M14.25 8h-1.5M3.25 8h-1.5M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06M12.42 12.42l-1.06-1.06M4.64 4.64L3.58 3.58"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  chevronRight: '<path d="M6 3.5L10.5 8 6 12.5"/>',
  chevronDown: '<path d="M3.5 6L8 10.5 12.5 6"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><path d="M10.25 10.25L13.5 13.5"/>',
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25v4M8 4.9v.1"/>',
  warning: '<path d="M8 2.5l6 10.5H2z"/><path d="M8 6.5v3M8 11.4v.1"/>',
  external: '<path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v3.25c0 .41-.34.75-.75.75h-8a.75.75 0 01-.75-.75v-8c0-.41.34-.75.75-.75H6.5"/>',
  bolt: '<path d="M9 1.75L3.5 9h4L7 14.25 12.5 7h-4z"/>',
  clock: '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.5V8l2.5 1.5"/>',
  link: '<path d="M6.75 9.25a2.5 2.5 0 003.54 0l2-2a2.5 2.5 0 00-3.54-3.54l-.5.5M9.25 6.75a2.5 2.5 0 00-3.54 0l-2 2a2.5 2.5 0 003.54 3.54l.5-.5"/>',
  sliders: '<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/>',
  sparkle: '<path d="M8 2v3M8 11v3M2 8h3M11 8h3M4.75 4.75l1.5 1.5M9.75 9.75l1.5 1.5M11.25 4.75l-1.5 1.5M6.25 9.75l-1.5 1.5"/>',
  gauge: '<path d="M2.5 11.5a5.5 5.5 0 1111 0"/><path d="M8 11.5l3-4"/>',
}
export type IconName = keyof typeof P
export const iconSvg = (name: IconName, size = 16, tone: Raw = 'icon') => svgDoc(size, size,
  `<g class="i" transform="scale(${size / 16})" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${P[name]}</g>`,
  { i: { stroke: tone } })

// ─── Components (Box/Text trees). ───
const svg = (els: any, source: string, alt: string, wd: number, ht: number) =>
  els.Svg ? <els.Svg source={source} alt={alt} width={wd} height={ht} /> : null

export function Icon(els: any, name: IconName, size = 16, tone: Raw = 'icon') {
  return svg(els, iconSvg(name, size, tone), '', size, size)
}

export function Divider(els: any, key: string, strong = false) {
  const { Box } = els
  if (!els.Svg) return <Box key={key} height={1} /> // terminal: a blank line instead of a hairline
  return <Box key={key} overflow="hidden">{svg(els, hairlineSvg(strong), '', 4000, 1)}</Box>
}

// Switch with an invisible full-size hit Button over the drawing (CDS: 32×20).
export function Switch(els: any, key: string, on: boolean, label: string, onPress: () => unknown, disabled = false) {
  const { Box, Button, Text } = els
  if (!els.Svg) // terminal: a text switch, accent only while on
    return (
      <Box key={key}>
        <Button plain key={`${key}-b`} label={label} onPress={disabled ? () => {} : onPress}>
          <Text weight="medium" color={disabled ? 'text-disabled' : on ? 'text-accent' : 'text-muted'}>{on ? '● On ' : '○ Off'}</Text>
        </Button>
      </Box>
    )
  return (
    <Box key={key} position="relative">
      {svg(els, switchSvg(on, disabled), `${label}: ${on ? 'on' : 'off'}`, 32, 20)}
      {disabled ? null : (
        <Box position="absolute" top={0} left={0} width="100%" height="100%">
          <Button plain key={`${key}-b`} label={label} onPress={onPress}><Text color="transparent">{'   '}</Text></Button>
        </Box>
      )}
    </Box>
  )
}

export function Checkbox(els: any, key: string, on: boolean, label: string, onPress: () => unknown) {
  const { Box, Button, Text } = els
  return (
    <Box key={key} flexDirection="row" alignItems="center" gap="sm">
      {svg(els, checkboxSvg(on), on ? 'checked' : 'unchecked', 20, 20)}
      <Button plain key={`${key}-b`} label={label} onPress={onPress}><Text>{label}</Text></Button>
    </Box>
  )
}

// Segmented control: track = neutral alpha fill, picked = raised fill. No Box borders: the desktop pane draws any borderStyle as a bright line.
export function Segmented<T extends string | number>(els: any, key: string, options: { value: T; label: string }[], picked: T | null, onPick: (v: T) => unknown, disabled = false) {
  const { Box, Button, Text } = els
  return (
    <Box key={key} flexDirection="row" backgroundColor="border" padding="xs" gap="xs">
      {options.map(o => {
        const on = o.value === picked
        return (
          <Box key={`${key}-${o.value}`} flexGrow={1} flexShrink={1} minWidth={0} width={`${Math.floor(100 / options.length)}%`} alignItems="center" paddingX="sm"
            backgroundColor={on ? 'surface-3' : 'transparent'}>
            <Button plain key={`${key}-${o.value}-b`} label={o.label} onPress={() => (disabled ? undefined : onPick(o.value))}>
              <Text size="footnote" wrap="truncate" weight={on ? 'medium' : 'regular'}
                color={disabled ? 'text-disabled' : on ? (els.Svg ? 'text-primary' : 'text-accent') : 'text-secondary'}>{o.label}</Text>
            </Button>
          </Box>
        )
      })}
    </Box>
  )
}

// Stepped slider. `labels` names each stop (pressable), `value` is a readout above the track.
export function Slider(els: any, key: string, steps: number, at: number, ends: [string, string] | null, onPick: (i: number) => unknown,
  opts: { w?: number; labels?: string[]; value?: string; disabled?: boolean } = {}) {
  const { Box, Button, Text } = els
  const w = opts.w ?? 280, off = !!opts.disabled
  const pick = (i: number) => (off ? undefined : onPick(i))
  const share = (i: number) => `${Math.floor(((i === 0 || i === steps - 1 ? 1 : 2) * 100) / (2 * Math.max(1, steps - 1)))}%` // end stops own half a gap
  const value = opts.value ? <Text size="footnote" color={off ? 'text-disabled' : 'text-secondary'} tabular>{opts.value}</Text> : null
  const labelRow = opts.labels ? (
    <Box flexDirection="row" width="100%">
      {opts.labels.map((l, i) => (
        <Box key={`${key}-l${i}`} width={share(i)} alignItems={i === 0 ? 'flex-start' : i === steps - 1 ? 'flex-end' : 'center'}>
          <Button plain key={`${key}-${i}-l`} label={l} onPress={() => pick(i)}>
            <Text size="caption" weight={i === at ? 'medium' : 'regular'} color={off ? 'text-disabled' : i === at ? 'text-primary' : 'text-muted'}>{l}</Text>
          </Button>
        </Box>
      ))}
    </Box>
  ) : ends ? (
    <Box flexDirection="row" justifyContent="space-between" width="100%">
      <Text size="caption" color="text-muted">{ends[0]}</Text>
      <Text size="caption" color="text-muted">{ends[1]}</Text>
    </Box>
  ) : null
  if (!els.Svg) // terminal: a row of stops, picked one in accent
    return (
      <Box key={key} flexDirection="column" gap="xs">
        {value}
        <Box flexDirection="row" alignItems="center" gap="sm">
          {Array.from({ length: steps }, (_, i) => (
            <Button plain key={`${key}-${i}-b`} label={opts.labels?.[i] ?? `Step ${i + 1}`} onPress={() => pick(i)}>
              <Text color={off ? 'text-disabled' : i === at ? 'text-accent' : 'text-muted'}>{i === at ? '●' : i < at ? '━━' : '──'}</Text>
            </Button>
          ))}
          <Text size="caption" color={off ? 'text-disabled' : 'text-secondary'}>{opts.labels?.[at] ?? ''}</Text>
        </Box>
      </Box>
    )
  return (
    <Box key={key} flexDirection="column" gap="xs" alignSelf="flex-start">
      {value}
      <Box position="relative">
        {svg(els, sliderSvg(steps, at, w, off), `${opts.labels?.[at] ?? `Step ${at + 1}`} of ${steps}`, w, 20)}
        {off ? null : (
          <Box position="absolute" top={0} left={0} width="100%" height="100%" flexDirection="row">
            {Array.from({ length: steps }, (_, i) => (
              <Box key={`${key}-${i}`} width={share(i)}>
                <Button plain key={`${key}-${i}-b`} label={opts.labels?.[i] ?? `Step ${i + 1}`} onPress={() => pick(i)}><Text color="transparent">{' '}</Text></Button>
              </Box>
            ))}
          </Box>
        )}
      </Box>
      {labelRow}
    </Box>
  )
}

// A slider with two ends that picks a window of stops. Labels may be [line one, line two].
export function RangeSlider(els: any, key: string, steps: number, lo: number, hi: number, onPick: (lo: number, hi: number) => unknown,
  opts: { w?: number; labels?: (string | [string, string])[]; value?: string; disabled?: boolean } = {}) {
  const { Box, Button, Text } = els
  const w = opts.w ?? 360, off = !!opts.disabled
  const pick = (i: number) => { if (!off) { const [a, b] = nudgeRange(lo, hi, i); if (a !== lo || b !== hi) return onPick(a, b) } }
  const share = (i: number) => `${Math.floor(((i === 0 || i === steps - 1 ? 1 : 2) * 100) / (2 * Math.max(1, steps - 1)))}%`
  const inside = (i: number) => i >= lo && i <= hi
  const value = opts.value ? <Text size="footnote" color={off ? 'text-disabled' : 'text-secondary'} tabular>{opts.value}</Text> : null
  const lines = (l: string | [string, string]) => (Array.isArray(l) ? l : [l])
  const labelRow = opts.labels ? (
    <Box flexDirection="row" width="100%">
      {opts.labels.map((l, i) => (
        <Box key={`${key}-l${i}`} width={share(i)} alignItems={i === 0 ? 'flex-start' : i === steps - 1 ? 'flex-end' : 'center'}>
          <Box flexDirection="column" alignItems={i === 0 ? 'flex-start' : i === steps - 1 ? 'flex-end' : 'center'}>
            {lines(l).map((t, k) => (
              <Button plain key={`${key}-${i}-l${k}`} label={lines(l).join(' ')} onPress={() => pick(i)}>
                <Text size="caption" weight={inside(i) && k === 0 ? 'medium' : 'regular'}
                  color={off ? 'text-disabled' : inside(i) ? (k === 0 ? 'text-primary' : 'text-secondary') : 'text-muted'}>{t}</Text>
              </Button>
            ))}
          </Box>
        </Box>
      ))}
    </Box>
  ) : null
  if (!els.Svg) // terminal: ● at each end, ━ inside the window, ─ outside
    return (
      <Box key={key} flexDirection="column" gap="xs">
        {value}
        <Box flexDirection="row" alignItems="center" gap="sm">
          {Array.from({ length: steps }, (_, i) => (
            <Button plain key={`${key}-${i}-b`} label={lines(opts.labels?.[i] ?? `Step ${i + 1}`).join(' ')} onPress={() => pick(i)}>
              <Text color={off ? 'text-disabled' : i === lo || i === hi ? 'text-accent' : inside(i) ? 'text-secondary' : 'text-muted'}>{i === lo || i === hi ? '●' : inside(i) ? '━━' : '──'}</Text>
            </Button>
          ))}
        </Box>
        {labelRow}
      </Box>
    )
  return (
    <Box key={key} flexDirection="column" gap="xs" alignSelf="flex-start">
      {value}
      <Box position="relative">
        {svg(els, rangeSliderSvg(steps, lo, hi, w, off), `Window from stop ${lo + 1} to stop ${hi + 1} of ${steps}`, w, 20)}
        {off ? null : (
          <Box position="absolute" top={0} left={0} width="100%" height="100%" flexDirection="row">
            {Array.from({ length: steps }, (_, i) => (
              <Box key={`${key}-${i}`} width={share(i)}>
                <Button plain key={`${key}-${i}-b`} label={lines(opts.labels?.[i] ?? `Step ${i + 1}`).join(' ')} onPress={() => pick(i)}><Text color="transparent">{' '}</Text></Button>
              </Box>
            ))}
          </Box>
        )}
      </Box>
      {labelRow}
    </Box>
  )
}

// Badge / chip: caption, medium, tinted background + matching text role.
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'pro'
export function Badge(els: any, key: string, text: string, tone: Tone = 'neutral') {
  const { Box, Text } = els
  const bg = tone === 'neutral' ? 'border' : `bg-${tone}`
  const fg = tone === 'neutral' ? 'text-secondary' : `text-${tone}`
  return (
    <Box key={key} backgroundColor={bg} paddingX="xs">
      <Text size="caption" weight="medium" color={fg} wrap="truncate">{text}</Text>
    </Box>
  )
}

// Card: hairline border, panel fill, 12px radius (host 'round'), pad md.
export function Card(els: any, key: string, children: any, opts: { tone?: Tone; padding?: string } = {}) {
  const { Box } = els
  const t = opts.tone && opts.tone !== 'neutral' ? opts.tone : null
  return (
    <Box key={key} flexDirection="column" gap="sm" backgroundColor={t ? `bg-${t}` : 'surface-2'} padding={opts.padding ?? 'md'}>
      {children}
    </Box>
  )
}

// Section header inside a card or settings page: icon · title · status, control on the right.
export function SectionHeader(els: any, p: { key: string; icon?: IconName; title: string; status?: string; control?: any }) {
  const { Box, Text } = els
  return (
    <Box key={p.key} flexDirection="column" gap="xs">
      <Box flexDirection="row" alignItems="center" gap="sm">
        {p.icon ? Icon(els, p.icon, 16) : null}
        <Box flexGrow={1} flexShrink={1}><Text weight="semibold" wrap="truncate">{p.title}</Text></Box>
        {p.control ?? null}
      </Box>
      {p.status ? <Text size="footnote" color="text-muted">{p.status}</Text> : null}
    </Box>
  )
}

// Settings row: label (body/medium) + description (footnote/secondary) left, control right.
export function SettingRow(els: any, key: string, label: string, description: string | null, control: any,
  opts: { stacked?: boolean; disabled?: boolean } = {}) {
  const { Box, Text } = els
  const text = (
    <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap={0}>
      <Text weight="medium" color={opts.disabled ? 'text-disabled' : 'text-primary'}>{label}</Text>
      {description ? <Text size="footnote" color={opts.disabled ? 'text-disabled' : 'text-secondary'}>{description}</Text> : null}
    </Box>
  )
  if (opts.stacked) // wide controls (sliders, long pickers) go under the label, full width
    return <Box key={key} flexDirection="column" gap="sm" paddingY="sm">{text}<Box flexDirection="column">{control}</Box></Box>
  return (
    <Box key={key} flexDirection="row" alignItems="center" justifyContent="space-between" gap="md" paddingY="sm">
      {text}
      <Box flexShrink={0}>{control}</Box>
    </Box>
  )
}

// A row that opens a page: icon, label over status, an optional control, then a › button.
export function NavRow(els: any, key: string, p: { icon?: IconName; label: string; status: string; control?: any; onOpen: () => unknown }) {
  const { Box, Button, Text } = els
  return (
    <Box key={key} flexDirection="row" alignItems="center" gap="md" paddingY="sm" hover={{ backgroundColor: 'border' }}>
      {p.icon ? Icon(els, p.icon, 16) : null}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Button plain key={`${key}-open`} label={`Open ${p.label}`} onPress={p.onOpen}>
          <Text weight="medium">{p.label}</Text>
        </Button>
        <Text size="footnote" color="text-secondary" tabular>{p.status}</Text>
      </Box>
      {p.control ?? null}
      <Button plain key={`${key}-go`} label={`Open ${p.label}`} onPress={p.onOpen}><Text color="text-muted">›</Text></Button>
    </Box>
  )
}

// A read-only fact: label and a tabular value, with an optional drawn meter (Progress draws only on mobile).
export function InfoRow(els: any, key: string, label: string, value: string,
  meter?: { frac: number; tone?: Raw; mark?: number; w?: number }) {
  const { Box, Text } = els
  const bar = meter && els.Svg ? svg(els, meterSvg(meter.frac, meter.tone, meter.mark, meter.w), `${Math.round(meter.frac * 100)}%`, meter.w ?? 280, 10)
    : meter ? <Text color="text-secondary">{'█'.repeat(Math.round(meter.frac * 20)) + '░'.repeat(20 - Math.round(meter.frac * 20))}</Text> : null
  return (
    <Box key={key} flexDirection="column" gap="xs" paddingY="sm">
      <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" gap="md">
        <Text weight="medium">{label}</Text>
        <Text size="footnote" color="text-secondary" tabular>{value}</Text>
      </Box>
      {bar}
    </Box>
  )
}

// A group of SettingRows separated by hairlines, under an optional small heading.
export function SettingGroup(els: any, key: string, heading: string | null, rows: any[]) {
  const { Box, Text } = els
  return (
    <Box key={key} flexDirection="column" gap="xs">
      {heading ? <Text size="footnote" weight="medium" color="text-muted">{heading}</Text> : null}
      <Box flexDirection="column">
        {rows.flatMap((r, i) => i ? [Divider(els, `${key}-d${i}`), r] : [r])}
      </Box>
    </Box>
  )
}

// Buttons: let the host draw them (native look). primary = one per view; secondary otherwise.
export function Actions(els: any, key: string, buttons: { label: string; onPress: () => unknown; variant?: 'primary' | 'secondary' }[]) {
  const { Box, Button } = els
  return (
    <Box key={key} flexDirection="row" justifyContent="flex-end" gap="sm">
      {buttons.map(b => <Button key={`${key}-${b.label}`} variant={b.variant ?? 'secondary'} label={b.label} onPress={b.onPress} />)}
    </Box>
  )
}

export function EmptyState(els: any, key: string, title: string, body: string, icon: IconName = 'info') {
  const { Box, Text } = els
  return (
    <Box key={key} flexDirection="column" alignItems="center" gap="sm" paddingY="xl">
      {Icon(els, icon, 20, 'muted')}
      <Text weight="medium">{title}</Text>
      <Text size="footnote" color="text-muted">{body}</Text>
    </Box>
  )
}

// ─── Settings Window ───
// Open it with: $.ui.open({ id, title, placement: 'full', focus: true, closeOnEscape: true })
// and draw it from the ui.render hook on { component: 'Pane', requestId: id }:
//   return SettingsWindow(els, { title, subtitle, nav, current, onNav, onClose, width: e.props.bodyColumns, body })
export type NavItem = { id: string; label: string; icon?: IconName; badge?: string; divider?: boolean; about?: string }
export function SettingsWindow(els: any, p: {
  title: string; subtitle?: string; nav: NavItem[]; current: string
  onNav: (id: string) => unknown; onClose?: () => unknown; width?: number; body: any; footer?: any
}) {
  // Matches Claude's Settings: small title and ✕, nav column | hairline | page of setting rows.
  const { Box, Text, Button } = els
  const narrow = (p.width ?? 120) < 64 // too narrow for nav beside the page: stack them
  const page = p.nav.find(n => n.id === p.current)
  const navList = (
    <Box flexDirection={narrow ? 'row' : 'column'} flexWrap="wrap" gap={0} width={narrow ? '100%' : 22} flexShrink={0}>
      {p.nav.flatMap(n => {
        const on = n.id === p.current
        const item = (
          <Box key={`nav-${n.id}`} flexDirection="row" alignItems="center" gap="sm" paddingX="sm" paddingY="xs"
            backgroundColor={on ? 'border' : 'transparent'} hover={{ backgroundColor: 'border' }}>
            {n.icon ? Icon(els, n.icon, 16, on ? 'iconStrong' : 'icon') : null}
            <Box flexGrow={1} flexShrink={1}>
              <Button plain key={`nav-${n.id}-b`} label={n.label} onPress={() => p.onNav(n.id)}>
                <Text weight={on ? 'medium' : 'regular'} color="text-primary" wrap="truncate">{n.label}</Text>
              </Button>
            </Box>
            {n.badge ? <Text size="caption" color="text-muted" wrap="truncate">{n.badge}</Text> : null}
          </Box>
        )
        return n.divider && !narrow ? [<Box key={`nav-${n.id}-gap`} paddingY="xs">{Divider(els, `nav-${n.id}-d`)}</Box>, item] : [item]
      })}
    </Box>
  )
  return (
    <Box flexDirection="column" gap="md" paddingX="lg" paddingY="md" backgroundColor="surface-1">
      <Box flexDirection="row" alignItems="center" gap="md">
        <Box flexGrow={1}><Text weight="semibold">{p.title}</Text></Box>
        {p.onClose ? (
          <Button plain role="dismiss" key="settings-close" label="Close" onPress={p.onClose}>
            <Text color="text-secondary">✕</Text>
          </Button>
        ) : null}
      </Box>
      <Box flexDirection={narrow ? 'column' : 'row'} gap={narrow ? 'md' : 'lg'} alignItems="flex-start">
        {navList}
        <Box position="relative" flexDirection="column" flexGrow={1} flexShrink={1} gap="md" minWidth={0} paddingLeft={narrow ? 0 : 'lg'}>
          {narrow || !els.Svg ? null : (
            <Box position="absolute" top={0} left={0} height="100%" overflow="hidden">{svg(els, vlineSvg(), '', 1, 4000)}</Box>
          )}
          {page ? (
            <Box flexDirection="column" gap="xs">
              <Box flexDirection="row" alignItems="center" gap="sm">
                {page.icon ? Icon(els, page.icon, 16, 'iconStrong') : null}
                <Text weight="semibold">{page.label}</Text>
              </Box>
              {page.about ? <Text size="footnote" color="text-secondary">{page.about}</Text> : null}
            </Box>
          ) : null}
          {p.subtitle ? <Text size="footnote" color="text-muted">{p.subtitle}</Text> : null}
          {p.body}
          {p.footer ? <Box flexDirection="column" gap="md">{Divider(els, 'settings-foot-d')}{p.footer}</Box> : null}
        </Box>
      </Box>
    </Box>
  )
}
