// caffeinator
export type Status = {
  on: boolean
  mode: 'manual' | 'timer' | 'idle' | 'sessions'
  until: number
  now: number
  clamshell: boolean
  lowpower: boolean
  display: boolean
  busy: number
}

// chatlink
export type Peer = {
  key: string
  cli: string
  title: string
  where: string
  at: number
  kind: 'desktop' | 'terminal' | 'cloud' | 'remote'
}
export type Link = {
  id: string
  origin: string
  members: { key: string; cli: string; title: string }[]
  replies: boolean
  prompts: boolean
  dir: 'both' | 'out' | 'in'
  note: string
  maxHops: number
  cap: number
  paused: boolean
  pausedWhy?: string
  createdAt: number
}
export type View = {
  page: 'pick' | 'options' | 'manage'
  picked: string[]
  query: string
  shown: number
  replies: boolean
  prompts: boolean
  dir: 'both' | 'out' | 'in'
  note: string
  maxHops: number
  cap: number
}

// router
export type Override = 'auto' | 'haiku' | 'sonnet' | 'opus'
export type RouterSettings = { isOn: boolean; level: number; override: Override; escalate: boolean; judge?: boolean }
export type Route = { model: string; effort: 'low' | 'medium' | 'high' | 'xhigh'; size: 'small' | 'medium' | 'large'; isEscalated: boolean; isManual: boolean; phase?: string; isJudged?: boolean }

// usage
export type Targets = { five: number | null; week: number | null; router: boolean }
export type Window = { kind: string; percentUsed: number; resetsAt?: string }
export type UsageStatus = 'off' | 'under' | 'on-pace' | 'ahead' | 'near' | 'over'
/** Published for other mods (e.g. ModelRouter) to read: the worst status across windows. */
export type Pressure = { status: UsageStatus; prefersEfficiency: boolean }

declare module 'claude-code' {
  interface PluginState {
    mods: {
      'caffeinator-status': Shaped<Status>
      'caffeinator-menu': Shaped<boolean>
      'chatlink-peers': Shaped<Peer[]>
      'chatlink-links': Shaped<Link[]>
      'chatlink-counts': Shaped<Record<string, number>>
      'chatlink-view': Shaped<View>
      'chatlink-me': Shaped<{ key: string; cli: string; title: string }>
      'router-prefs': RouterSettings
      'router-current': Route | null
      'router-failures': number
      'router-last': Route | null
      'router-menu': boolean
      'mods-page': string
      'refine-settings': Shaped<{ isOn: boolean; model: 'haiku' | 'sonnet'; uses: number; lastTokens: number }>
      'efficient-on': Shaped<boolean>
      'usage-targets': Shaped<Targets>
      'usage-windows': Shaped<Window[]>
      'usage-warned': Shaped<string[]>
      'usage-pressure': Shaped<Pressure>
      'usage-expanded': Shaped<boolean>
    }
  }
}
