import type { JobScheduleView } from '@platform/jobs'

import { readSourceCadence } from '@capabilities/data-sources/browser'
import type {
  IntelligenceSourceProfile, SettingsView, SourceCadenceReadout
} from '@capabilities/data-sources'

/**
 * fear-greed 两格的格→源绑定与设置视图模型（S5）。
 *
 * 旧屏这两格住在产品 `dashboardSourceModules.ts` 的 `fear-greed` 模块里。按设计 §3.4.4
 * 「格→源绑定按源项 owner 归各能力」，本包把它搬到这里；模块顺序与产品业务归属仍留产品。
 */
export const FEAR_GREED_MODULE_ID = 'fear-greed' as const

export type FearGreedCell = Readonly<{
  cellKey: string
  /** 全局格 id：`<moduleId>:<cellKey>`，与旧屏存储键逐字一致（读者存的格级开关不会失效）。 */
  cellId: string
  labelKey: string
  sourceId: string
  fallback: boolean
}>

/** 顺序与旧模块表一致：恐惧与贪婪 → 期权偏斜。 */
export const FEAR_GREED_CELLS: readonly FearGreedCell[] = Object.freeze([
  Object.freeze({
    cellKey: 'index',
    cellId: 'fear-greed:index',
    labelKey: 'settings.fearGreed.cells.index',
    sourceId: 'alternative-fear-greed',
    fallback: false
  }),
  Object.freeze({
    cellKey: 'skew',
    cellId: 'fear-greed:skew',
    labelKey: 'settings.fearGreed.cells.skew',
    sourceId: 'deribit-options',
    fallback: false
  })
])

export function fearGreedCellEnabledOrDefault(value: boolean | undefined, fallback: boolean): boolean {
  return value ?? !fallback
}

export function fearGreedSourceNameKey(sourceId: string): string {
  return `settings.intelligenceSources.sourceNames.${sourceId}`
}

export type FearGreedSourceFact = Readonly<{
  enabled: boolean
  visibility?: string
  unavailable?: unknown
  collectionOwner?: string
  collection?: string
}>

/** 从设置视图的源投影取出本包两格引用的源事实（缺这条源就没事实）。 */
export function fearGreedSourceFacts(settingsView: SettingsView | undefined): Readonly<Record<string, FearGreedSourceFact>> {
  const facts: Record<string, FearGreedSourceFact> = {}
  for (const group of settingsView?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) {
        facts[source.sourceId] = {
          enabled: source.enabled,
          ...(source.visibility === undefined ? {} : { visibility: source.visibility }),
          ...(source.unavailable === undefined ? {} : { unavailable: source.unavailable }),
          ...(source.collectionOwner === undefined ? {} : { collectionOwner: source.collectionOwner }),
          ...(source.collection === undefined ? {} : { collection: source.collection })
        }
      }
    }
  }
  return facts
}

/**
 * 频率行的两个输入：哪些源有可调预设、哪些源走内置节奏。
 * 与旧屏同一套判据：未启用 / 待接入 / 不可用不画频率行；产品自有作业或无通用采集器走内置。
 */
export function fearGreedPresetState(
  facts: Readonly<Record<string, FearGreedSourceFact>>,
  profiles: readonly IntelligenceSourceProfile[]
): Readonly<{ presets: Readonly<Record<string, string>>; builtinCadence: ReadonlySet<string> }> {
  const presets: Record<string, string> = {}
  const builtinCadence = new Set<string>()
  const profileBySource = new Map(profiles.map((profile) => [profile.sourceId, profile]))
  for (const cell of FEAR_GREED_CELLS) {
    const fact = facts[cell.sourceId]
    if (fact === undefined || !fact.enabled) continue
    if (fact.visibility === 'pending' || fact.unavailable !== undefined) continue
    if (fact.collectionOwner === 'product' || fact.collection === 'none') {
      builtinCadence.add(cell.sourceId)
      continue
    }
    const profile = profileBySource.get(cell.sourceId)
    if (profile !== undefined) presets[cell.sourceId] = profile.collectionPreset
  }
  return { presets, builtinCadence }
}

/**
 * 通用采集作业的前缀：产品运行时的作业 id 形如 `<owner>.collect:<sourceId>`。
 * 能力包不写死产物 id，只按已登记排期里第一条采集作业取前缀；没有采集作业时返回空串。
 */
export function fearGreedCollectJobPrefix(schedules: readonly JobScheduleView[]): string {
  const marker = '.collect:'
  for (const schedule of schedules) {
    const index = schedule.id.indexOf(marker)
    if (index >= 0) return schedule.id.slice(0, index + marker.length)
  }
  return ''
}

export function fearGreedCadenceBySource(
  schedules: readonly JobScheduleView[]
): Readonly<Record<string, SourceCadenceReadout>> {
  const prefix = fearGreedCollectJobPrefix(schedules)
  if (prefix === '') return {}
  return readSourceCadence(schedules, prefix)
}
