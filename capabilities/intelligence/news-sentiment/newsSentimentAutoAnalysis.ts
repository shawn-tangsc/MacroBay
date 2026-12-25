import { newsSentimentTriggerKey } from './newsSentimentTriggerPolicy'

/**
 * 「这条新闻的自动分析到底跑没跑、没跑是因为哪一条」的只读判读（用户 2026-11-27 定）。
 *
 * 为什么要有它：模块闸把被拒的新闻记进了判定记录（`market_analysis_trigger_ledger`），但**被拒的
 * 新闻没有运行记录，因此时间轴上没有那一行**。账本记了不等于读者看得见——看不见就等于没解释。
 * 所以入口放在新闻卡自身：卡上写「未触发」并说清是哪一条没过闸，不另开时间轴读口。
 *
 * 三条读法上的规矩：
 *
 * 1. **结果先于原因**：同一件事既有一条被拒的历史行、后来又跑成过一次时，读者要看的是结果。
 *    先看运行、再看账本，不是为了省事，是为了不让一条过期的拒绝盖住已经发生的分析。
 * 2. **只认自动触发那一把键**：手动按条解读不写账本行（R39 §6），而同一组里可能混着别的线的行；
 *    不过滤就会把「市场分析为什么没跑」的原因安到新闻头上。
 * 3. **`undefined` 不是「未触发」**：没有任何记录时我们**不知道**它为什么没跑（可能生产者还没轮到
 *    它），这时一个字都不说。把「不知道」印成「未触发」就是把读不到写成事实。
 */
export type NewsSentimentAutoAnalysisState =
  /** 判过、没过闸：原因码在 `reasonCode` 里。 */
  | 'not-triggered'
  /** 已排上或正在跑，结果还没出来。 */
  | 'pending'
  /** 跑成过一次。 */
  | 'published'
  /**
   * 账本里**确实没有这条故事的记录**（读口已经查过、查通了）。
   *
   * 与「读不到」分开：读口没接线或读失败时整张表是空的，卡片一个字都不说——
   * 把一次读失败印成「没有触发记录」就是把读不到写成事实（2026-11-27 口径）。
   */
  | 'no-record'

export type NewsSentimentAutoAnalysisView = Readonly<{
  state: NewsSentimentAutoAnalysisState
  /** 只有 `not-triggered` 带它：模块闸自己的码（`sentiment-*` / `signal-*`），不另造泛码。 */
  reasonCode?: string
  /** 只有 `pending` 带它：那条运行此刻的状态（`queued` / `running`），用来把「排上」与「在跑」分开。 */
  runStatus?: string
  /** 实际执行作者（按 run 绑定/审计的真实作者；读者面不回落申猴，旧行/未知省略）。 */
  authorAgentId?: string
  authorName?: Readonly<{ 'zh-CN': string; 'en-US': string }>
}>

/** 账本行里这条链路只读这四个字段；多要一个字段，调用方就得多查一次库。 */
export type NewsSentimentTriggerLedgerRow = Readonly<{
  triggerKey: string
  decision: string
  reasonCode: string | null
  createdAt: string
}>

/** 运行行只读状态：`queued` / `running` / `succeeded` / 其它终态。 */
/**
 * 这条新闻自己的运行行（通过账本行的 `analysisRunId` 取，**不是**整组的运行）。
 *
 * 组是按「模块 + UTC 日」合批的（`signal|<moduleId>|<UTC 日>`），一个组里有很多件事；把整组的
 * 运行喂进来，任何一件跑成过都会让所有新闻看起来「已经跑过」。所以读口必须按账本行链接的那条
 * 运行取，不按组取。
 */
export type NewsSentimentAnalysisRunRow = Readonly<{ status: string }>

/**
 * 一次读取要喂进来的东西：归并键 + 这一件事的账本行 + 这一件事的运行行。
 *
 * 调用方按**归并键**取，不按条目 id：一条新闻被重新评分会得到新的评分行，而它讲的还是同一件事。
 */
export type NewsSentimentAutoAnalysisInput = Readonly<{
  storyKey?: string
  ledger: readonly NewsSentimentTriggerLedgerRow[]
  runs: readonly NewsSentimentAnalysisRunRow[]
}>

/**
 * 读口形状：按归并键一次读回「这件事的自动分析到哪一步」。装配方实现它（它要碰组表与账本），
 * 本文件只提供判读规则，不碰库。
 */
export type NewsSentimentAutoAnalysisRead = (
  input: Readonly<{ storyKeys: readonly string[]; asOf: string }>
) => Promise<ReadonlyMap<string, NewsSentimentAutoAnalysisView>>

export function resolveNewsSentimentAutoAnalysis(
  input: NewsSentimentAutoAnalysisInput
): NewsSentimentAutoAnalysisView | undefined {
  // 没有归并键的新闻本来就不会成为候选（闸门第三道就是它），没有可解释的状态。
  if (input.storyKey === undefined || input.storyKey.trim().length === 0) return undefined
  if (input.runs.some((run) => run.status === 'succeeded')) return { state: 'published' }
  if (input.runs.some((run) => run.status === 'queued' || run.status === 'running')) return { state: 'pending' }
  // 跑过、但没成（失败/作废/被取代）：这既不是「未触发」，也不是「还在跑」。失败原因在时间轴与
  // 详情里有它自己的出处，这里一个字都不说——把一次失败说成「没触发」是把责任指错。
  if (input.runs.length > 0) return undefined
  const latest = input.ledger
    .filter((row) => row.triggerKey === newsSentimentTriggerKey)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
  if (latest === undefined) return undefined
  if (latest.decision === 'queued') return { state: 'pending' }
  if (latest.decision !== 'skipped') return undefined
  return {
    state: 'not-triggered',
    ...(latest.reasonCode === null || latest.reasonCode.length === 0 ? {} : { reasonCode: latest.reasonCode })
  }
}
