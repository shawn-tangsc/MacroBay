import type { IntelligenceModule } from '../intelligence/intelligenceModule'
import { getModulePlatformHooks } from '../intelligence/intelligenceModuleEnvironment'
import { createWebMetadataAnalystFromSearch } from '../intelligence/macro-calendar/marketCalendarWebMetadataAnalyst'
import type { WebMetadataAnalyst } from '../intelligence/macro-calendar/marketCalendarWebMetadataTick'
import { releaseSearchAccessFromHooks } from '../intelligence/release-lookup/releaseValueLookupPort'

/**
 * **时间补齐的取证口**（用户 2026-12-10 第③句；Chief 2026-12-10 交给丑牛这条线）。
 *
 * `calendarReadings.ts` 已经 481 行、只许变小，所以这一小段装配单独放一个文件：日历读侧只拿一个
 * 已经接好线的函数，不把「怎么建、用哪份开关」塞进那个文件。
 *
 * 三条与值回补一致的边界：
 * 1. **同一个检索口、同一份开关判断**（`releaseSearchAccessFromHooks`）：补时刻走的也是读者那一次
 *    联网授权，不该有第二个开关；
 * 2. **总是返回一个取证口**：宿主没给检索口时它自己回 `no-means`，作业因此记「没有可用手段」，
 *    而不是整条不跑——真机上「没接线」与「没查到」必须在审计里分得开；
 * 3. 取证口只读、不碰库：落库仍由作业那一侧校验后写覆盖层（唯一写入口）。
 */
export function wireWebMetadataAnalyst(
  intelligenceModule: Pick<IntelligenceModule, 'dailyBriefingAiSettings'>
): WebMetadataAnalyst {
  const access = releaseSearchAccessFromHooks({
    hooks: getModulePlatformHooks(),
    getSettingsView: () => intelligenceModule.dailyBriefingAiSettings.getView()
  })
  return createWebMetadataAnalystFromSearch(access === undefined ? {} : {
    searchWeb: access.searchWeb,
    enabled: access.enabled,
    refusal: access.refusal
  })
}
