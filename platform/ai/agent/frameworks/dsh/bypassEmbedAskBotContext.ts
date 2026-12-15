/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 工作流上下文与投递来源类别的**类型层**，从 `bypassEmbedAskBot` 抽出来（2026-12-13）。
 *
 * 为什么抽：那个文件已经顶在 500 行门禁上，加一格能力就必须先腾地方；而这一块是纯类型，
 * 抽出来零运行时风险，且它本来就是一个独立的契约面（产品工作流只看它）。
 * 运行时装配仍在 `bypassEmbedAskBot`，这里不 import 任何带副作用的模块。
 */

import type { ChannelDeliverySource } from '@platform/ai/agent-platform/channels/ChannelDeliveryContracts.ts'
import type { AskOtherGoal, AskOtherResult, AskOnceWithStatus } from './askBotCrossAsk.ts'
import type { GroupReader } from './bypassEmbedGroupRead.ts'

/** 来源类别只能取投递契约那个闭集（2026-12-10 Chief：不加 `workflow:*` 新档——
 * 内容去重只对 `inbound-reply`/`agent-notify` 生效，新档等于拿新链换掉已有保证）。 */
export type AskBotDeliverySourceType = ChannelDeliverySource

/** 工作流上下文：平台交出去的全部能力（问一句 / 问别的 bot / 投递 / 回告失败 / 读群原文）。 */
export type AskBotWorkflowContext = Readonly<{
  requestKey: string
  botName: string
  goal: string
  caller: Readonly<{ botId: string; sessionId?: string; dispatchId?: string }>
  /** 让目标再说一句（同一个 bot、同一串行窗口）。 */
  ask: (text: string) => Promise<string>
  askWithStatus: AskOnceWithStatus
  /** 工作流自己的留痕口（每问一步一行）；没注入就是空函数，不影响行为。 */
  log: (event: string, fields: Record<string, unknown>) => void
  askOther: (goal: AskOtherGoal) => Promise<AskOtherResult>
  /**
   * 读一个群的**原文**：谁说的、几点、原话（平台只读口，见 `bypassEmbedGroupRead`）。
   *
   * 产品用它替掉「从主 Bot 的转述里抠标记」——转述会摘要、会被截。
   * **可选**：没注入就是 `undefined`，调用方必须把它当「我们没读到」，
   * 绝不许和「群里确实没人说话」写成一个结果。
   */
  readGroupTail?: GroupReader['readTail']
  /**
   * 目标 bot 那一刻有多少在飞的回合（2026-12-13 真机：inFlightTurns:1，新问排在后面 45 秒等不到）。
   * 工作流拿它决定「先等它空出来再问」，而不是硬发再判超时。
   */
  inFlightTurns?: () => number
  /**
   * **只回模型、不进读者通道**的一句话（2026-12-13 Chief 批的第二出口）。
   *
   * 为什么需要：换号提示（`-r2`）只该让模型看见，读者那句已由「这单之前已经发出过一次」发过，
   * 再发一条读者读不出区别。走这里的话**不进 `reportCallerFailure`**，读者侧 0 条投递。
   */
  notifyCallerOnly?: (text: string) => void
  /**
   * 投到发起这次调用的那条频道会话；`part` 默认 `deliverable`，产品要发署名就传别的 part。
   * 每条 part 各自幂等（turnId = `askbot:<requestKey>:<part>`）。
   *
   * `source` 是可选的**来源身份**：一路原样写进投递记录的 `source_type` / `source_id`
   * （中间不丢、不改写），这样「某条判断发出去没有」能按它反查。不传就维持现状。
   * **一条消息一个 `sourceId`**（Chief 2026-12-10 定：就是 `<requestKey>`；署名并进成稿，
   * 不再单独投一条）。它进投递认领的唯一键，将来一条判断真要发多条消息时必须各自带不同的 id，
   * 否则第二条会被当成「同一条已经发过」而不发。平台不改写这个值，只把「同一个 id 被两个 part 用了」
   * 记成 `ask-bot-source-collision`（证据，不拦）。
   */
  deliver: (
    text: string,
    part?: string,
    source?: Readonly<{ sourceType: AskBotDeliverySourceType; sourceId: string }>
  ) => Promise<{ ok: true } | { ok: false; code: string }>
  /**
   * 回报「这单没能出稿，原因在这里」：平台把原因送到**发起会话里的交办人**，让它再说一句失败。
   * 成功路径永远不调它。键是 `askbot:<requestKey>:failure`，与 `:deliverable` / 其它 part 分开，
   * 不会因为「已经回过一句已经安排」被吞掉或去重。
   * `detail` 只给日志/排查，**不许直接当读者文案拼**（台词由文案键出）。
   */
  reportFailure: (reason: { code: string; detail?: string }) => Promise<{ ok: true } | { ok: false; code: string }>
}>
