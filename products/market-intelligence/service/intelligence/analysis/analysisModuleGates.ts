import type { ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import { signalModuleOf } from './analysisTriggerSourcePolicy'
import { decideNewsSentimentEscalation, decideNewsSentimentTrigger, newsSentimentEscalationTriggerKey, type NewsSentimentEscalationRow, type NewsSentimentTriggerInput } from './newsSentimentTriggerPolicy'

/**
 * 模块闸：每个模块「该不该跑」的判断，按触发键分派（用户 2026-11-27 定）。
 *
 * **为什么是一张表而不是一串 if**：`if (triggerKey === 'signal.news-sentiment...')` 是第二份
 * 模块目录——以后加一个模块，那段 if 一定漏，而漏掉的表现是「这个模块的信号悄悄花了事件线的
 * 额度」，看起来和「市场很安静」一模一样。
 *
 * 表的键就是契约里的 `ModuleSignalModuleId`，`satisfies` 让**缺一档编译不过**。今天只有舆情
 * 有闸门，另外三个模块（持仓、ETF、日历）显式写 `passThrough`——**不许靠「查不到就放行」**：
 * 显式写出来，等于在表里注明「这个模块还没有闸门」，将来补的时候看得见；隐式默认则是今天没人
 * 知道它没闸门，以后加了模块也会悄悄绕过去。
 *
 * 闸门只回答「该不该跑」，不回答「能不能跑」——额度、间隔、时段那些仍然在
 * `analysisSignificanceGate` 里判，顺序是**先模块闸、再预算**：不花额度的拒绝，不该先查额度，
 * 否则「今天额度用完了」会盖住「强度不够」。
 */

export type ModuleGateInput = Readonly<{
  triggerKey: string
  asOf: string
  eventGroupId: string
  /**
   * 这条组指向的新闻的最新判定。只有登记了新闻闸门的模块会看它；其它模块的闸门不读。
   *
   * 由装配方按组查（`latestNewsSentiment`），因为它住在舆情库里，而闸门不碰库。
   *
   * 三种状态必须分开，合并成两种就会把「读不到」说成别的东西：
   * - 记录：查到了，照策略判；
   * - `'missing'`：装配正常、账本行在，但库里没有这条新闻的判定 → 记一行可见的跳过
   *   （`sentiment-no-judgment`）。2026-11-29 两条 queued 都炸在冻结那一步，账本已花额度、
   *   读者却看不到任何记录；
   * - `undefined`：装配错（没注入读取器、没有账本行）→ 闸门炸，那是**对的**：把它摆成
   *   「不够强」会静默地少分析一条强新闻。
   */
  newsSentiment?: NewsSentimentTriggerInput | 'missing'
  /** 自动分析启用时刻（冷启动闸的基准）；`undefined` 表示还没初始化，一律不跑。 */
  newsEnabledAt?: string
  /**
   * 正文缺失那条链的**升级行**（按账本行的 `item:<itemId>` 取）。只有升级规则会看它：
   * 那条链上没有判定行，闸门要判时新与冷启动，唯一的输入就是这一行。
   */
  escalation?: NewsSentimentEscalationRow
}>

export type ModuleGateDecision =
  | Readonly<{ decision: 'queued' }>
  | Readonly<{ decision: 'skipped'; reasonCode: string }>

export type ModuleGate = (input: ModuleGateInput) => ModuleGateDecision

/** 还没有闸门的模块走这里：行为与今天一致（交给预算与意义闸去判）。 */
const passThrough: ModuleGate = () => ({ decision: 'queued' })

export const analysisModuleGates = Object.freeze({
  'open-interest': passThrough,
  'etf-flows': passThrough,
  /**
   * 资金面（稳定币总量与净流）：同样是显式 pass-through，理由与 `etf-flows` 一致——
   * 规则自己只在过线时才产出中档信号，闸门不把阈值再判一遍。阈值与判据只在规则自己的
   * policy 里（一处），闸门在这里抄一份数字就是第二份真值，改一边不改另一边不会报错。
   *
   * 不过闸的理由码也**不在这里**：这套规则不产生「档位不够」的信号，也就没有这一档码
   * （用户 2026-11-28 定：不成立＝不产生信号），拒绝只可能来自额度线。
   */
  'capital': passThrough,
  'macro-calendar': passThrough,
  /**
   * 重点舆情：四条判据全在 `newsSentimentTriggerPolicy` 里（模型判定、**高强度 4–5**、有归并键、
   * 发布 3 小时内），再加冷启动闸。这里**只 import 判定函数**，规则和数字一行都不复制——
   * 复制一份就是「同一件事两处描述」，改一边不改另一边不会报错。
   */
  'news-sentiment': (input: ModuleGateInput): ModuleGateDecision => {
    /**
     * 第二条升级路径（正文缺失，用户 2026-12-10）：这条链上**没有判定行**——评分侧故意不写——
     * 所以 `newsSentiment` 必然是 `'missing'`。这里若照下面的分支走，会把每一条升级都判成
     * 「判定读不到」，那条链就永远跑不起来。
     *
     * 判据已经在生产者那一层做完（时新、冷启动、按条目去重），闸门不再重判第二遍：这里只确认
     * 「这个键属于这条链」，其余交给预算与去重那两道。规则键只有一份来源（策略文件里的常量）。
     */
    if (input.triggerKey === newsSentimentEscalationTriggerKey) {
      // 没有这一行就是装配错了（只有待升级表会投出这个键）——宁可炸，也不许把一条升级静默放掉。
      if (input.escalation === undefined) throw new Error('analysis-news-escalation-unavailable')
      const verdict = decideNewsSentimentEscalation({
        row: input.escalation,
        asOf: input.asOf,
        enabledAt: input.newsEnabledAt
      })
      return verdict.decision === 'queued'
        ? { decision: 'queued' }
        : { decision: 'skipped', reasonCode: verdict.reasonCode }
    }
    // 装配正常、账本行在，只是库里查不到这条判定：记一行可见的跳过，不让冻结作业失败。
    // 拒绝时 `analysisSignificanceGate` 会把这次尝试那一行翻成 skipped 并写上这个码，
    // 时间轴与卡片都读得到，额度也不再被白扣。
    if (input.newsSentiment === 'missing') {
      return { decision: 'skipped', reasonCode: 'sentiment-no-judgment' }
    }
    // 走到这里却没有判定记录，说明装配错了（只有新闻生产者会投出这个键，它必然带着记录）。
    // 宁可炸，也不许把一个装配错误判成「不够强」——那会静默地少分析一条强新闻。
    if (input.newsSentiment === undefined) throw new Error('analysis-news-sentiment-unavailable')
    const verdict = decideNewsSentimentTrigger({
      record: input.newsSentiment,
      asOf: input.asOf,
      enabledAt: input.newsEnabledAt
    })
    return verdict.decision === 'queued' ? { decision: 'queued' } : { decision: 'skipped', reasonCode: verdict.reasonCode }
  },
  /**
   * 国债收益率：今天没有自己的闸门——曲线那套规则还停在 `02-ust-rates.md` 的待拍板表里。
   * 显式写 pass-through，不靠「查不到就放行」：等规则定稿时，这一行就是要去替换的地方。
   */
  'ust-rates': passThrough,
  /**
   * 市场状态：**没有模块闸，也不该有**——它的一天 12 次落在预算层
   * （`analysisBudgetPolicy.moduleQuotas['market-state'].daily`，由 `decideBudget` 的模块日那一档拒），
   * 闸门只回答「该不该跑」。所以这一行保持 pass-through 是定论，不是「等拍板」。
   */
  'market-state': passThrough,
  /**
   * 费率符号反转：闸门就是规则自己的两条门槛（符号变 + 反转后绝对值），已经在规则里判完；
   * 这里显式 pass-through，不靠「查不到就放行」。等它需要独立闸门时，这一行就是替换点。
   */
  'funding-rate': passThrough,
  /**
   * 恐惧与贪婪：阈值全在 `fearGreedTriggerPolicy` 里，生产者调的就是同一个判定函数，闸门不再判第二遍。
   *
   * **r48 的三个不过闸码还没落**（`sentiment-change-below-threshold` / `sentiment-boundary-jitter` /
   * `invalid-sentiment-input`）：它们要求闸门「重读当天读数再判一次」，而重读的输入要由 runtime 按组
   * 现取（今天只有舆情那一档有这种输入）。那处是共享 runtime，归简报线；这里保持显式 pass-through，
   * 等输入接线后原样替换成真正的闸门。
   */
  'fear-greed': passThrough
} satisfies Record<ModuleSignalModuleId, ModuleGate>)

/**
 * 按触发键取模块闸。**取不到就是取不到**：调用方必须 fail-closed（入口那条
 * `analysis-trigger-key-unregistered`），不许「默认放行」。
 *
 * 只认模块信号键形 `signal.<moduleId>.<ruleId>`——其它触发键（日历、手动、盘口开盘）没有
 * 模块闸，它们各有自己的判定层。
 */
export function moduleGateFor(triggerKey: string): ModuleGate | undefined {
  // 模块 id 只从 `signalModuleOf` 取：计数器分组模块额度用的也是它，两处各 split 一次就会分错。
  const moduleId = signalModuleOf(triggerKey)
  return moduleId === undefined ? undefined : analysisModuleGates[moduleId]
}