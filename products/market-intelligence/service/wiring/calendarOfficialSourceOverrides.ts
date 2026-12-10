import { join } from 'node:path'

import { getIntelligenceProductDataDir } from '../intelligence/intelligenceModule'
import {
  createOfficialSourceOverrideStore, createOfficialSourceOverrideStoreStorage,
  type OfficialSourceOverride, type OfficialSourceOverrideStore
} from '../intelligence/macro-calendar/macroCalendarOfficialSourceOverrides'

/**
 * **官网页补录层的单例入口**（Chief 2026-12-10）。
 *
 * 补录存在文件里、读口是同步的（月读是同步口），所以这里做两件事：第一次问的时候建一次、
 * 启动后读一次盘（`refresh` 放后台），之后直接读内存视图——与发布时刻覆盖层同一套用法。
 *
 * 建在这个文件而不是 `calendarReadings.ts`：那个文件顶在 500 行线上，只许变小。
 */
let store: OfficialSourceOverrideStore | undefined

function storeOf(): OfficialSourceOverrideStore {
  store ??= createOfficialSourceOverrideStore(createOfficialSourceOverrideStoreStorage(
    join(getIntelligenceProductDataDir(), 'macro-calendar-official-source-overrides.json')))
  // 首次建好后读一次盘；读失败就留空视图（等于「暂时没有补录」），不抛给月读。
  void store.refresh()
  return store
}

/** 月读那边按指标码问一次；没有补录就 `undefined`（读侧优先级：码表 > 补录 > pending）。 */
export function officialSourceOverrideFor(metricKey: string): OfficialSourceOverride | undefined {
  return storeOf().get(metricKey)
}
