/**
 * 产品装配：源作业注册的投影机制已迁入 `@capabilities/data-sources`
 * （`sourceJobRegistration`）。这里只绑定「哪个源拥有哪些作业定义 id」——这些 id 归拥有
 * 对应作业的包/能力，不改写机制、不重排 id 规则。
 */
import {
  needsSourceJob as needsSourceJobIn,
  projectJobRegistration as projectJobRegistrationIn,
  sourceJobIds as sourceJobIdsIn,
  type JobAwareSource,
  type SourceJobOwnership
} from '@capabilities/data-sources'

import { OPTION_SKEW_COLLECT_JOB_ID } from '../option-skew/optionSkewJobId'

/**
 * Narwhal 的作业定义：**tick（30 分钟）+ 日扫（24 小时）各一条**，都由 `-economic-data` 拥有。
 * 这里只做「状态词读 listSchedules 的实际结果」用的反查，**不排期**——排期归日历线的调度器。
 * 缺了它，作业在跑、界面却写「未注册自动任务」（读者 2026-11-13 看到的就是这个）。
 */
const narwhalJobDefinitionIds: Readonly<Record<string, readonly string[]>> = {
  'macro-calendar-narwhal-economic-data': [
    'market-intelligence.refreshNarwhalCalendarTick.automatic',
    'market-intelligence.refreshNarwhalCalendarSweep.automatic'
  ]
}

const zeroXRouterFeedKeys: Readonly<Record<string, string>> = {
  'macro-calendar-0xrouter-economic-data': 'economic-data',
  'macro-calendar-0xrouter-financial-events': 'financial-events',
  'macro-calendar-0xrouter-central-bank-activities': 'central-bank-activities'
}

/**
 * 产品自有作业的 id：这些源**没有**通用采集作业，状态不许按 `collect:<sourceId>` 猜。
 * `deribit-options` 的采集归 `optionSkewRuntime`（一小时一轮、随开关排期）。
 */
const productOwnedJobIds: Readonly<Record<string, readonly string[]>> = {
  'deribit-options': [OPTION_SKEW_COLLECT_JOB_ID],
  // 休市表（R47）：一年两次请求的年度作业，随开关排期；状态词只认 `listSchedules()` 的实结果。
  'macro-calendar-narwhal-holidays': ['market-intelligence.refreshNarwhalHolidays.automatic']
}

/** 默认采集 id 之外还要认的作业：日历 feed、Narwhal 两条时钟、官方同步作业。 */
function additionalJobIds(): Readonly<Record<string, readonly string[]>> {
  const additional: Record<string, string[]> = {}
  for (const [sourceId, feedKey] of Object.entries(zeroXRouterFeedKeys)) {
    additional[sourceId] = [`market-intelligence.refreshMarketCalendar.automatic.${feedKey}`]
  }
  for (const [sourceId, ids] of Object.entries(narwhalJobDefinitionIds)) {
    additional[sourceId] = [...(additional[sourceId] ?? []), ...ids]
  }
  // [secret] 官方日历由自己的同步作业拥有（`blsScheduleAndValuesScheduler.ts`）。它 2026-11-08 起
  // 已停止排期，这里仍要列出它的 id：状态只从 `listSchedules()` 读，列不出来就又得靠开关猜。
  additional['macro-calendar-bls'] = [
    ...(additional['macro-calendar-bls'] ?? []),
    'market-intelligence.syncBlsScheduleAndValues.automatic'
  ]
  return additional
}

const sourceJobOwnership: SourceJobOwnership = {
  owned: productOwnedJobIds,
  additional: additionalJobIds()
}

export function needsSourceJob(source: JobAwareSource): boolean {
  return needsSourceJobIn(source)
}

export function sourceJobIds(source: JobAwareSource): readonly string[] {
  return sourceJobIdsIn(source, sourceJobOwnership)
}

/**
 * 「这个源现在有没有自动任务」**只认 `listSchedules()`**。
 *
 * 以前这里还有一条兜底：`已启用 && 需要作业` 就算「已注册」。那是从开关反推状态，源一旦按决定
 * 停掉自动任务，页面会继续显示「已注册自动任务」——正好是假的。现在没有排期就是没排期。
 */
export function projectJobRegistration(
  sources: readonly JobAwareSource[],
  scheduledDefinitionIds: ReadonlySet<string>
): Readonly<Record<string, boolean>> {
  return projectJobRegistrationIn(sources, scheduledDefinitionIds, sourceJobOwnership)
}
