import type { AnalysisRunPort, SignalLedgerPort } from '../contracts/newsSentimentPorts'
import { intelligenceAgentRoles } from '../agents/roles'
import { resolveNewsSentimentAutoAnalysis, type NewsSentimentAutoAnalysisView } from './newsSentimentAutoAnalysis'
import { newsSentimentTriggerKey, type NewsSentimentEscalationRow } from './newsSentimentTriggerPolicy'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { signalLedgerBaseKey, signalLedgerKeyVariants } from '@platform/ai/analysis-run/run/signalLedgerKeys'

const MONKEY_AGENT_ID = 'zodiac-monkey'

/** 读者面作者：按 run 的绑定（旧行无绑定回退 authorBotId 若在角色表命中），不回落申猴、不猜。 */
function readerAuthorOf(run: Readonly<{ assignedAuthorAgentId?: string | null; authorBotId?: string | null }> | undefined):
  Readonly<{ authorAgentId: string; authorName: Readonly<{ 'zh-CN': string; 'en-US': string }> }> | undefined {
  if (run === undefined) return undefined
  const assigned = typeof run.assignedAuthorAgentId === 'string' && run.assignedAuthorAgentId.trim() !== ''
    ? run.assignedAuthorAgentId.trim()
    : undefined
  const candidate = assigned ?? (typeof run.authorBotId === 'string' && run.authorBotId.trim() !== '' ? run.authorBotId.trim() : undefined)
  if (candidate === undefined || candidate === MONKEY_AGENT_ID) return undefined
  const role = intelligenceAgentRoles.find((entry) => entry.agentId === candidate)
  if (role === undefined) return undefined
  return {
    authorAgentId: candidate,
    authorName: { 'zh-CN': role.zh, 'en-US': role.en }
  }
}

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
  ports: Readonly<{ ledger: SignalLedgerPort; runs: AnalysisRunPort }>
): (input: Readonly<{ storyKeys: readonly string[]; asOf: string }>) => Promise<ReadonlyMap<string, NewsSentimentAutoAnalysisView>> {
  return async (input) => {
    // 账本行的 `change_hash` 可能是原键、`#backoff`（失败退避）或 `#cooldown`（唤起冷却），
    // 与写入侧共用同一份后缀表；只按原键查会查不到，界面就会在一行**有具名原因**的记录上写
    // 「原因没记录」（用户 2026-12-08 截图；2026-12-24 的 market-state-cooldown 同类）。
    const queryKeys = [...new Set(input.storyKeys.flatMap((key) => signalLedgerKeyVariants(signalLedgerBaseKey(key))))]
    const rows = ports.ledger.listLatestSignalLedgerStates(queryKeys)
    const states = new Map<string, NewsSentimentAutoAnalysisView>()
    for (const storyKey of input.storyKeys) {
      // 查询结果按 `created_at` 倒序：第一个命中的就是这条故事最近的一行（普通行与退避行一起比）。
      const variants = signalLedgerKeyVariants(signalLedgerBaseKey(storyKey))
      const row = rows.find((entry) => variants.includes(entry.changeHash))
      if (row === undefined) {
        // 查通了、确实没有这一行：说「没有触发记录」。读不到是另一回事——读失败会抛到这里，
        // 由查询层吞成空表，卡片一个字都不说（不把读不到写成事实）。
        states.set(storyKey, { state: 'no-record' })
        continue
      }
      const run = row.analysisRunId === null ? undefined : ports.runs.getRun(row.analysisRunId)
      const view = resolveNewsSentimentAutoAnalysis({
        storyKey,
        // 账本行的 `createdAt` 判读不用：同一件事在每个组各一行，这里只喂最新那行，给空串以免多读一列。
        ledger: [{ triggerKey: newsSentimentTriggerKey, decision: row.decision, reasonCode: row.reasonCode, createdAt: '' }],
        runs: run === undefined ? [] : [{ status: run.status }]
      })
      if (view === undefined) continue
      const author = readerAuthorOf(run)
      // 排上队时把运行此刻的状态带出去：卡片才能分开「已排上队」与「正在分析」。
      states.set(storyKey, {
        ...view,
        ...(view.state === 'pending' && run !== undefined ? { runStatus: run.status } : {}),
        ...(author === undefined ? {} : author)
      })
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

export function setNewsSentimentAnalysisPorts(
  ports: Readonly<{ ledger: SignalLedgerPort; runs: AnalysisRunPort }>
): void {
  wiredReader = createNewsSentimentAutoAnalysisReader(ports)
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
let wiredTrigger: ((record: NewsSentimentRecord) => Promise<Readonly<{ state: string }> | undefined>) | undefined
let wiredEscalationTrigger: ((row: NewsSentimentEscalationRow) => Promise<void>) | undefined

/**
 * 空窗期的待冲队列（2026-12-02 事故的修法）。
 *
 * 评分服务在分析运行时**之前**就构造好，所以「判定落库那一刻」可能早于触发器挂上：
 * 原来那一下走空实现，事件就永远没了——实测两条够格的首次判定排了 0 条运行、日志一条不留。
 * 改成先入队、挂上即冲：启动竞态、模块实例各一份、两份装配，三种都覆盖。
 *
 * 上限 200：宁可丢最旧的并留一条 warn，也不许无界增长（这是内存队列，不是持久队列）。
 */
const PENDING_LIMIT = 200
const pending: { itemId: string; scoredAt: string; record: NewsSentimentRecord }[] = []

function enqueuePending(record: NewsSentimentRecord): void {
  // 同一条重复入队没有意义：冲的时候它本来也只会被去重掉。
  const already = pending.some(entry => entry.itemId === record.itemId)
  if (already) return
  pending.push({ itemId: record.itemId, scoredAt: record.scoredAt, record })
  if (pending.length <= PENDING_LIMIT) return
  const dropped = pending.shift()
  console.warn(JSON.stringify({
    marker: 'MI_ANALYSIS_NEWS_EVENT_QUEUE_OVERFLOW', droppedItemId: dropped?.itemId, limit: PENDING_LIMIT
  }))
}

export function setNewsSentimentAnalysisTrigger(trigger: (record: NewsSentimentRecord) => Promise<Readonly<{ state: string }> | undefined>): Promise<void> {
  wiredTrigger = trigger
  // 挂上即冲：空窗期攒下的那几条在这里补上。冲不掉的记一条，不吞。
  return flushPendingNewsAnalysis()
}

/** 只给用例与诊断用：读当前待冲条数。 */
export function pendingNewsAnalysisCount(): number {
  return pending.length
}

async function flushPendingNewsAnalysis(): Promise<void> {
  if (wiredTrigger === undefined) return
  const batch = pending.splice(0, pending.length)
  for (const entry of batch) {
    try {
      await wiredTrigger(entry.record)
    } catch (error) {
      console.warn(JSON.stringify({
        marker: 'MI_ANALYSIS_NEWS_EVENT_FLUSH_FAILED', itemId: entry.itemId,
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
      }))
    }
  }
}

/**
 * 正文缺失升级的**事件驱动**口（2026-12-11）。
 *
 * 为什么不能只靠扫描：扫描挂在盘口节拍上，真库里那个作业根本没在跑；而待升级行只在扫描时被读到，
 * 于是「3 小时时新窗」还没走到，行就已经过期了。评分那一刻写下行就排一次，才追得上这个窗。
 */
export function setNewsSentimentEscalationTrigger(
  trigger: (row: NewsSentimentEscalationRow) => Promise<void>
): void {
  wiredEscalationTrigger = trigger
}

/** 清掉口子与队列（只给用例用：同一进程里跑多组装配时避免互相串）。 */
export function resetNewsSentimentAnalysisTrigger(): void {
  wiredTrigger = undefined
  wiredEscalationTrigger = undefined
  wiredSweeper = undefined
  pending.splice(0, pending.length)
}

/**
 * 待升级行写下来那一刻调一次（事件驱动）。
 *
 * 排不上不许把评分这一轮判失败，也不许静默：留一条按 itemId 可查的具名诊断——那条升级下一次
 * 扫描还能被读到，但时新窗可能已经过了，所以这条日志是它「本来该跑」的凭证。
 */
export async function triggerNewsSentimentEscalation(row: NewsSentimentEscalationRow): Promise<void> {
  if (wiredEscalationTrigger === undefined) {
    console.warn(JSON.stringify({ marker: 'MI_ANALYSIS_NEWS_ESCALATION_NOT_WIRED', itemId: row.itemId }))
    return
  }
  try {
    await wiredEscalationTrigger(row)
  } catch (error) {
    console.warn(JSON.stringify({
      marker: 'MI_ANALYSIS_NEWS_ESCALATION_ENQUEUE_FAILED',
      itemId: row.itemId,
      error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
    }))
  }
}

/**
 * 判定落库那一刻调一次。
 *
 * 挂上了就直接排（并 await，让排不上的原因当场暴露）；没挂上就入队等着——
 * **入队这一步必须留一条 NOT_WIRED**，否则「空窗兜住了」和「根本没跑」在日志里没有区别。
 */
export async function triggerNewsSentimentAnalysis(record: NewsSentimentRecord): Promise<Readonly<{ state: string }> | undefined> {
  if (wiredTrigger === undefined) {
    enqueuePending(record)
    console.warn(JSON.stringify({
      marker: 'MI_ANALYSIS_NEWS_EVENT_NOT_WIRED', itemId: record.itemId, scoredAt: record.scoredAt,
      queued: pending.length
    }))
    return undefined
  }
  return wiredTrigger(record)
}

/** dispatch sweeper 的晚绑定口子（r57 P0）：绑定后由 10 分钟 job 调用。 */
let wiredSweeper: (() => Promise<unknown>) | undefined

export function setNewsSentimentDispatchSweeper(sweeper: (() => Promise<unknown>) | undefined): void {
  wiredSweeper = sweeper
}

export async function sweepNewsSentimentDispatches(): Promise<unknown> {
  return wiredSweeper === undefined ? undefined : wiredSweeper()
}
