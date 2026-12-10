/**
 * 「此刻正在等谁」——`ask_bot` 防环的唯一依据（2026-12-10 Chief 定）。从 `bypassEmbedAskBot.ts` 抽出来。
 *
 * 三条边界：
 *  - 登记挂到**那一轮真的结束**（invoke 的 finally），不跟 40 秒同步窗口走：窗口过了我们不再返回，
 *    但目标那一轮还在跑，那正是以前漏判的地方；
 *  - 不依赖「谁知道是谁在调」：链条是我们自己发起调用时记的，模型自报与身份反推都不需要；
 *  - 判法三条：目标已在链里 → `cycle`；链非空且这一跳**不在任何频道回合里**（嵌套调用的特征：发起方那轮早已回完）
 *    → `chain-too-deep`；链非空但这一跳带着自己的频道回合（同时派两只）→ 放行，不误杀。
 *
 * 已知缺口（登记在案）：跨目标的环在「发起方没有任何频道回合」这一特征不成立时（例如两只都在
 * DSH 界面里被点开）可能判不出来；兜底是同目标 60 秒 3 次的配额。
 */

export type AskBotChainDecision = 'cycle' | 'chain-too-deep' | null

export type AskBotChain = Readonly<{
  /** 开始等这只目标（invoke 进入时）。 */
  enter: (botId: string) => void
  /** 那一轮真的结束（invoke 的 finally）。 */
  leave: (botId: string) => void
  /**
   * 这一跳该不该拒。`nested` = 此刻没有任何频道回合在飞（嵌套调用的特征），由调用方判定。
   */
  decide: (targetBotId: string, nested: boolean) => AskBotChainDecision
  /** 当前链（日志用；顺序即进入顺序）。 */
  snapshot: () => string[]
}>

export function createAskBotChain(): AskBotChain {
  const chain = new Set<string>()
  return {
    enter: (botId) => { chain.add(botId) },
    leave: (botId) => { chain.delete(botId) },
    decide: (targetBotId, nested) => {
      if (chain.size === 0) return null
      if (chain.has(targetBotId)) return 'cycle'
      return nested ? 'chain-too-deep' : null
    },
    snapshot: () => [...chain]
  }
}
