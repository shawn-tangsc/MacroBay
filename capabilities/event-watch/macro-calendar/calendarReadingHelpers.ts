import { join } from 'node:path'

import {
  createOfficialSourceOverrideStore, createOfficialSourceOverrideStoreStorage,
  createWebMetadataAnalystFromSearch, releaseSearchAccessFromHooks,
  type OfficialSourceOverride, type OfficialSourceOverrideStore, type WebMetadataAnalyst
} from '@capabilities/event-watch'

import type { ReleaseValueLookupHooks, ReleaseValueLookupSettingsView } from '../release-lookup/releaseValueLookupPort'

/**
 * **官网页补录层的单例入口**（Chief 2026-12-10）。
 *
 * 补录存在文件里、读口是同步的（月读是同步口），所以这里做两件事：第一次问的时候建一次、
 * 启动后读一次盘（`refresh` 放后台），之后直接读内存视图——与发布时刻覆盖层同一套用法。
 */
let officialSourceOverrideStore: OfficialSourceOverrideStore | undefined
let officialSourceOverrideDataDir: string | undefined

function officialSourceOverrideStoreOf(dataDir: string): OfficialSourceOverrideStore {
  if (officialSourceOverrideStore === undefined || officialSourceOverrideDataDir !== dataDir) {
    officialSourceOverrideDataDir = dataDir
    officialSourceOverrideStore = createOfficialSourceOverrideStore(createOfficialSourceOverrideStoreStorage(
      join(dataDir, 'macro-calendar-official-source-overrides.json')))
    void officialSourceOverrideStore.refresh()
  }
  // 首次建好后读一次盘；读失败就留空视图（等于「暂时没有补录」），不抛给月读。
  return officialSourceOverrideStore
}

/** 月读那边按指标码问一次；没有补录就 `undefined`（读侧优先级：码表 > 补录 > pending）。 */
export function officialSourceOverrideFor(metricKey: string, dataDir: string): OfficialSourceOverride | undefined {
  return officialSourceOverrideStoreOf(dataDir).get(metricKey)
}

/**
 * **时间补齐的取证口**（用户 2026-12-10 第③句；Chief 2026-12-10 交给丑牛这条线）。
 *
 * 三条与值回补一致的边界：
 * 1. **同一个检索口、同一份开关判断**（`releaseSearchAccessFromHooks`）：补时刻走的也是读者那一次
 *    联网授权，不该有第二个开关；
 * 2. **总是返回一个取证口**：宿主没给检索口时它自己回 `no-means`，作业因此记「没有可用手段」，
 *    而不是整条不跑——真机上「没接线」与「没查到」必须在审计里分得开；
 * 3. 取证口只读、不碰库：落库仍由作业那一侧校验后写覆盖层（唯一写入口）。
 */
export function wireWebMetadataAnalyst(
  getSettingsView: () => Promise<ReleaseValueLookupSettingsView>,
  hooks: ReleaseValueLookupHooks | undefined
): WebMetadataAnalyst {
  const access = releaseSearchAccessFromHooks({
    hooks,
    getSettingsView
  })
  return createWebMetadataAnalystFromSearch(access === undefined ? {} : {
    searchWeb: access.searchWeb,
    enabled: access.enabled,
    refusal: access.refusal
  })
}
