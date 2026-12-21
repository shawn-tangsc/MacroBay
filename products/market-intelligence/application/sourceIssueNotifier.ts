/**
 * 产品侧薄装配（application 第九批）：来源事件判定/通知机制已迁入
 * `capabilities/data-sources/application/sourceIssueNotifier.ts`；这里注入本产品 id 与
 * macro-research 的新鲜度窗口，并保留旧导出形状。
 */
import '../service/intelligence/application/sourceRegistryConfiguration'
import {
  createSourceIssueNotifier as createBase,
  decideSourceIssue as decideBase,
  decideSourceIssues as decideBaseIssues,
  sourceNoticeActions as baseActions,
  sourceNoticeDeeplink as baseDeeplink,
  type SourceIssueNotifierDeps as BaseDeps,
  type SourceIssueSnapshot
} from '@capabilities/data-sources'
import { resolveMacroFreshnessWindowMs } from '@capabilities/macro-research'

export {
  NEWS_SILENCE_MS,
  SOURCE_ISSUE_FAILURE_THRESHOLD,
  WEEKDAY_SILENCE_MS,
  WEEKEND_SILENCE_MS,
  isWeekendIn,
  notifySourceIssueForSource,
  resolveSilenceWindow,
  silenceHoursBySource,
  silenceWindowFor,
  type SourceIssueKind,
  type SourceIssueNotifier,
  type SourceIssueSnapshot
} from '@capabilities/data-sources'

const PRODUCT_ID = 'market-intelligence'

const freshnessWindow = (sourceId: string, adapterConfig: Readonly<Record<string, unknown>> | undefined): number | undefined =>
  resolveMacroFreshnessWindowMs(sourceId, adapterConfig as Record<string, unknown> | undefined)

export function decideSourceIssues(input: SourceIssueSnapshot, defaultFreshnessMs: number) {
  return decideBaseIssues(input, defaultFreshnessMs, freshnessWindow)
}

export function decideSourceIssue(input: SourceIssueSnapshot, defaultFreshnessMs: number) {
  return decideBase(input, defaultFreshnessMs, freshnessWindow)
}

export function sourceNoticeActions(sourceId: string) {
  return baseActions(sourceId, PRODUCT_ID)
}

export function sourceNoticeDeeplink(sourceId: string) {
  return baseDeeplink(sourceId, PRODUCT_ID)
}

export type SourceIssueNotifierDeps = Omit<BaseDeps, 'productId' | 'resolveFreshnessWindowMs'>

export function createSourceIssueNotifier(deps: SourceIssueNotifierDeps) {
  return createBase({ ...deps, productId: PRODUCT_ID, resolveFreshnessWindowMs: freshnessWindow })
}
