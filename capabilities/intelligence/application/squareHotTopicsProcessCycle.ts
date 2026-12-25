import type { BloggerFeedView } from '../contracts/bloggerPosts'
import type { MonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { hasPendingBloggerLead } from '../analysis/monkeyLeadWiring'
import type { SquareHotTopicsMarketInfoDecision } from '../square-hot-topics/hotTopicsNewArrivalNotice'
import { runSquareHotTopicsDailySummary, runSquareHotTopicsPatrol } from '../square-hot-topics/squareHotTopicsPatrolRun'
import { processSquareHotTopicsBatch, type SquareHotTopicsAskPort } from '../square-hot-topics/squareHotTopicsProcessing'
import type { createSquareHotTopicsStore } from '../square-hot-topics/squareHotTopicsStore'
import type { HotTopicsAgentTaskRunner } from './hotTopicsAgentTask'
import { squareHotTopicsTaskPlan } from './squareHotTopicsTaskPlan'
import { runSquareHotTopicsClassificationWithNotice } from './squareHotTopicsRuntime'

type LogFn = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
type CycleStore = ReturnType<typeof createSquareHotTopicsStore>

export type SquareHotTopicsProcessLead = Readonly<{
  readFeed: () => Promise<BloggerFeedView>
  judge: (feed: BloggerFeedView) => Promise<unknown>
  store: Pick<MonkeyLeadJudgmentStore, 'get'>
}>

export type SquareHotTopicsProcessCycleInput = Readonly<{
  store: CycleStore
  askAgent: SquareHotTopicsAskPort
  runHotTask: HotTopicsAgentTaskRunner['run']
  runDigestTask?: HotTopicsAgentTaskRunner['run']
  now: () => string
  timeZone: string
  log?: LogFn
  marketInfoNotifier: (decisions: readonly SquareHotTopicsMarketInfoDecision[]) => Promise<void>
  notifyNewTopicsAfterMarketInfo: () => Promise<void>
  lead?: SquareHotTopicsProcessLead
}>

/**
 * 热点 30 分钟 job 的每轮编排（#4 可注入 seam）。
 * 把 classify/patrol/summary/lead 的任务入口收敛到一处；行为测试可直接注入 fake task runner / askAgent / store。
 */
export async function runSquareHotTopicsProcessCycle(input: SquareHotTopicsProcessCycleInput): Promise<Readonly<{
  processed: Awaited<ReturnType<typeof processSquareHotTopicsBatch>>
}>> {
  const { store, askAgent, log } = input
  let proofAndPushDone = false
  const onMarketInfoDecided = async (decisions: readonly SquareHotTopicsMarketInfoDecision[]): Promise<void> => {
    await input.marketInfoNotifier(decisions)
    await input.notifyNewTopicsAfterMarketInfo()
    proofAndPushDone = true
  }
  const notifyAfterClassify = async (): Promise<void> => {
    if (proofAndPushDone) return
    await input.notifyNewTopicsAfterMarketInfo()
    proofAndPushDone = true
  }
  const planOf = () => squareHotTopicsTaskPlan({
    states: store.listTopicStates(),
    previousTopicUrls: store.previousTopicUrls(),
    now: input.now(),
    timeZone: input.timeZone,
    hasDailySummary: (slotKey) => store.hasDailySummary(slotKey)
  })
  const initialPlan = planOf()
  let processed: Awaited<ReturnType<typeof processSquareHotTopicsBatch>> = {
    pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
  }
  if (initialPlan.needsClassify) {
    processed = await runSquareHotTopicsClassificationWithNotice(
      () => input.runHotTask('classify', () => processSquareHotTopicsBatch({
        store,
        askAgent,
        now: input.now,
        ...(log === undefined ? {} : { log }),
        proofOf: (slug) => store.proofs.getProof(slug),
        onMarketInfoDecided
      })),
      notifyAfterClassify
    )
  } else {
    // #4：无待分类/补问不进 classify 任务；代码侧 #85 证明轮+推送照常跑一次。
    await input.notifyNewTopicsAfterMarketInfo()
    proofAndPushDone = true
  }
  const patrolPlan = planOf()
  const patrolInput = {
    store,
    askAgent,
    now: input.now,
    ...(log === undefined ? {} : { log }),
    ...(processed.localFailure === undefined ? {} : { localModelFailure: processed.localFailure })
  }
  if (patrolPlan.needsPatrol) {
    await input.runHotTask('patrol', () => runSquareHotTopicsPatrol(patrolInput))
  } else {
    // 无变化/无 worthy：不进 bot 任务，仍写 no-change 轮次记录（函数内部不调 askAgent）。
    await runSquareHotTopicsPatrol(patrolInput)
  }
  const summaryPlan = planOf()
  if (summaryPlan.needsSummary) {
    await input.runHotTask('summary', () => runSquareHotTopicsDailySummary({
      store,
      askAgent,
      now: input.now,
      timeZone: input.timeZone,
      ...(log === undefined ? {} : { log })
    }))
  }
  if (input.lead !== undefined && input.runDigestTask !== undefined) {
    const lead = input.lead
    try {
      const feed = await lead.readFeed()
      if (hasPendingBloggerLead(feed, lead.store)) {
        await input.runDigestTask('lead', () => lead.judge(feed))
      }
    } catch (error) {
      log?.('warn', 'Monkey lead judging failed', {
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }
  return { processed }
}
