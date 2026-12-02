import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { resolveNewsSentimentAutoAnalysis, type NewsSentimentAutoAnalysisView } from './newsSentimentAutoAnalysis'
import { newsSentimentTriggerKey } from '../analysis/newsSentimentTriggerPolicy'
import type { NewsSentimentRecord } from '../schema/newsSentiment'

/**
 * 卡片读口：按归并键批量取「这件事的自动分析到哪一步」（用户 2026-11-27 定）。
 *
 * 只做三件事：批量取每个键最新的一行账本（一次查询，不按行循环）、按 `analysisRunId` 取那条
 * 运行的状态、交给 `resolveNewsSentimentAutoAnalysis` 判读。**规则一行都不复制**——三种状态
 * （已发布 / 在跑 / 未知）的判据全在那个函数里，跑过但没成的它自然返回「未知」。
 *
 * 取不到账本行就是「没有记录」：不塞一行假的 `skipped`，也不写「未触发」——那是把责任指错。
 */
export function createNewsSentimentAutoAnalysisReader(
  repository: MarketAnalysisRepository
): (input: Readonly<{ storyKeys: readonly string[]; asOf: string }>) => Promise<ReadonlyMap<string, NewsSentimentAutoAnalysisView>> {
  return async (input) => {
    const rows = repository.listLatestSignalLedgerStates(input.storyKeys)
    const byHash = new Map(rows.map((row) => [row.changeHash, row]))
    const states = new Map<string, NewsSentimentAutoAnalysisView>()
    for (const storyKey of input.storyKeys) {
      const row = byHash.get(storyKey)
      if (row === undefined) continue
      const run = row.analysisRunId === null ? undefined : repository.getRun(row.analysisRunId)
      const view = resolveNewsSentimentAutoAnalysis({
        storyKey,
        // 账本行的 `createdAt` 判读不用：同一件事在每个组各一行，这里只喂最新那行，给空串以免多读一列。
        ledger: [{ triggerKey: newsSentimentTriggerKey, decision: row.decision, reasonCode: row.reasonCode, createdAt: '' }],
        runs: run === undefined ? [] : [{ status: run.status }]
      })
      if (view !== undefined) states.set(storyKey, view)
    }
    return states
  }
}

/**
 * 晚绑定：分析库在 `createIntelligenceRuntimes` 里才建出来，而卡片模块在它之前就构造好了。
 * 所以先挂一个模块级的口子，装配完再填实现——没填上时返回空 Map（「没有记录」），
 * 不假装「未触发」。
 */
let wiredReader: ReturnType<typeof createNewsSentimentAutoAnalysisReader> | undefined

export function setNewsSentimentAnalysisRepository(repository: MarketAnalysisRepository): void {
  wiredReader = createNewsSentimentAutoAnalysisReader(repository)
}

export async function readNewsSentimentAutoAnalysis(
  input: Readonly<{ storyKeys: readonly string[]; asOf: string }>
): Promise<ReadonlyMap<string, NewsSentimentAutoAnalysisView>> {
  return wiredReader === undefined ? new Map() : wiredReader(input)
}

/**
 * 事件驱动的晚绑定口子（2026-12-02 用户：「不该 15 分钟扫一遍，应该有一条高重要性的就分析一次」）。
 *
 * 与上面那个读口同一个理由：评分服务在分析运行时之前就构造好了，装配完再把实现填进来。
 * 没填上时**什么都不做**（扫描仍是兜底），不假装已排上。
 */
let wiredTrigger: ((record: NewsSentimentRecord) => Promise<void>) | undefined

export function setNewsSentimentAnalysisTrigger(trigger: (record: NewsSentimentRecord) => Promise<void>): void {
  wiredTrigger = trigger
}

/** 清掉口子（只给用例用：同一进程里跑多组装配时避免互相串）。 */
export function resetNewsSentimentAnalysisTrigger(): void {
  wiredTrigger = undefined
}

/**
 * 判定落库那一刻调一次。**返回的 Promise 必须被 await**：排不上的原因要当场写成一条
 * 具名诊断，而不是被吞进未处理的 rejection。没有装配就静默返回（扫描还在兜底）。
 */
export async function triggerNewsSentimentAnalysis(record: NewsSentimentRecord): Promise<void> {
  if (wiredTrigger === undefined) return
  await wiredTrigger(record)
}
