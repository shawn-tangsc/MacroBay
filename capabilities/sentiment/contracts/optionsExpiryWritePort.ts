import type {
  OptionsExpiryPeriodRow,
  OptionsExpiryRoundSummary,
  OptionsExpirySnapshot,
  OptionsExpirySourceMonth
} from '@capabilities/event-watch/browser'

/**
 * 期权到期规模的写端口（跨包写入，暂由产品装配注入实现）。
 *
 * 到期规模/月日程的表归日历域（`event-watch`），sentiment 的 `optionSkewWiring` 只在同一轮采集里
 * 顺手写入；这里只声明形状，不搬、不复制那两个 store。产品在 `dataSourcePortBindings` 旁把现有实现
 * 绑进来；未绑时装配期抛 `options-expiry-write-port-unregistered`（写不进去是数据缺口，不许静默丢）。
 *
 * 到期条件：`@capabilities/event-watch` 运行时入口导出 options-expiry 写口后，sentiment 直引并声明
 * `dependsOn: ['event-watch']`，删本端口与产品绑定。
 */
export const OPTIONS_EXPIRY_WRITE_PORT_UNREGISTERED_CODE = 'options-expiry-write-port-unregistered' as const

export type OptionsExpiryWritePort = Readonly<{
  write: (snapshots: readonly OptionsExpirySnapshot[]) => number
  writeDays?: (rows: readonly OptionsExpiryPeriodRow[], round: OptionsExpiryRoundSummary | undefined) => number
  writeMonths: (months: readonly OptionsExpirySourceMonth[], observedAt: string) => number
  purge: (today: string) => number
}>

/** 端口按装配时的数据库实例构造（产品侧把现有 store 写口包进来）。 */
export type OptionsExpiryWritePortFactory = (database: unknown) => OptionsExpiryWritePort

let current: OptionsExpiryWritePortFactory | undefined

export function registerOptionsExpiryWritePort(factory: OptionsExpiryWritePortFactory): void {
  current = factory
}

export function resetOptionsExpiryWritePortForTests(): void {
  current = undefined
}

/** 装配期取端口：未绑不回落、不跳过。 */
export function optionsExpiryWritePort(database: unknown): OptionsExpiryWritePort {
  if (current === undefined) throw new Error(OPTIONS_EXPIRY_WRITE_PORT_UNREGISTERED_CODE)
  return current(database)
}
