/**
 * 酉鸡读口的进程内配置与模块状态（从 marketOpenReadPorts 抽出，行为不变）。
 */
import type { MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'

export type MarketOpenSlotRun = Readonly<{
  triggerKey: string
  status: string
  queuedAt: string
  moduleId?: string | null
  failureCode?: string | null
  failureDetailCode?: string | null
}>

export type MarketOpenSlotStatus = Readonly<{
  scheduledFor: string
  state: 'not-due' | 'running' | 'retrying' | 'published' | 'failed' | 'missed'
  recordId?: string
  latestVersion?: number
  failureCode?: string
  retry?: Readonly<{ attempt: number; nextAt?: string }>
}>

let configuredStore: MarketOpenVerdictStore | undefined
let configuredNow: () => string = () => new Date().toISOString()
let configuredTimeZone: () => string = () => 'UTC'
let configuredRuns: (() => readonly MarketOpenSlotRun[]) | undefined

export function configureMarketOpenReadPorts(input: Readonly<{
  store?: MarketOpenVerdictStore | undefined
  now?: () => string
  timeZone?: () => string
  repository?: Readonly<{ listRuns?: () => readonly MarketOpenSlotRun[] }> | undefined
}> | undefined): void {
  configuredStore = input?.store
  configuredNow = input?.now ?? (() => new Date().toISOString())
  configuredTimeZone = input?.timeZone ?? (() => 'UTC')
  // 清空时传 undefined；配置时只记住调用时的取值，不在装配期读延迟代理的属性。
  configuredRuns = input?.repository === undefined ? undefined : () => input.repository!.listRuns?.() ?? []
}

export function marketOpenReadPortsConfigured(): boolean {
  return configuredStore !== undefined
}

export const UNREADABLE_MISSING_STORE = Object.freeze({ state: 'unreadable' as const, reasonCode: 'store-unconfigured' })
export const UNREADABLE_STORE_READ = Object.freeze({ state: 'unreadable' as const, reasonCode: 'store-read-failed' })


export function readPortStore(): MarketOpenVerdictStore | undefined { return configuredStore }
export function readPortNow(): string { return configuredNow() }
export function readPortTimeZone(): string { return configuredTimeZone() }
export function readPortRuns(): readonly MarketOpenSlotRun[] { return configuredRuns?.() ?? [] }
