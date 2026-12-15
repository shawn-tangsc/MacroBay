/**
 * `ask_bot` 的失败句表（从 `bypassEmbedAskBot.ts` 里抽出来的一层，2026-12-10）。
 *
 * 为什么单独成文件：原文件到了 541 行，超过 500 行的门禁；失败句是**一张表**，和原语本身
 * （解析 / 配额 / 窗口 / workflow / 投递）不是一件事，抽出来两边都不为对方长个子。
 *
 * 两条口径：
 *  - 读者可见文案里不许出现内部 id / 端口 / 「去设置」；原因代号与英文码也不许念给读者
 *    （台词由祖师爷按 instructions 说，见 `bypassEmbedDsBotRosterInputs.ts`）。
 *  - `workflow-unknown` 要把**这次传进来的键**和**当前可选值**一起交回去：给模型自己纠的机会，
 *    否则它只会退回那条老路（2026-12-10 真机：退回 delegate_work，读者收到一整段工作笔记）。
 */

import { ASK_BOT_DERIVED_LIMIT, ASK_BOT_GOAL_LIMIT } from './bypassEmbedAskBotLimits.ts'

export type AskBotFailureCode =
  | 'bot-not-found'
  | 'bot-disabled'
  /** 名字带「 · 时刻」的改名副本：能打开、能翻历史，但不是当前那只。 */
  | 'history-copy'
  | 'goal-too-long'
  | 'timeout'
  | 'invoke-failed'
  | 'empty-answer'
  | 'aborted'
  /** 配额：不是故障，是「我们这次主动不派」。 */
  | 'quota-exceeded'
  /** 未注册的工作流：拒绝，不回落。 */
  | 'workflow-unknown'
  /** 产品要投频道，但拿不到发起这次调用的会话上下文：不猜频道。 */
  | 'caller-context-missing'
  /** 同一串派活里再派一层：拒绝（防 A→B→C 的环把额度烧光）。 */
  | 'chain-too-deep'
  /** 成稿类派活取不到被引用原文：不派，回读者一句可操作的话。 */
  | 'material-missing'
  /** 同一条素材 + 同一句要求，窗口内已经派过：不派，避免两版稿。 */
  | 'post-duplicate'

export type AskBotFailure = Readonly<{ code: AskBotFailureCode; text: string }>

/** 失败句（营销定稿的 7 句 + 三档中性句）。读者可见文案里不许出现内部 id / 端口 /「去设置」。 */
export function askBotFailureText(code: AskBotFailureCode, input: {
  name?: string
  limit?: number
  count?: number
  /** workflow-unknown 时把**这次传进来的键**和**当前可选值**一起交回去，让它能自己纠。 */
  requested?: string
  workflows?: readonly string[]
} = {}): string {
  switch (code) {
    case 'bot-not-found':
      return `没找到叫「${input.name ?? ''}」的角色。请用完整名字重说一次。`
    case 'bot-disabled':
      return '这个角色现在没有启用，不能派活。'
    case 'history-copy':
      return '这是一个历史副本，不是当前角色；请派给当前的那一个。'
    case 'goal-too-long':
      return `这一单要它做的事太长了（超过 ${String(input.limit ?? ASK_BOT_GOAL_LIMIT)} 字），拆短一点再派。`
    case 'timeout':
      return '它这次没在时限内答完，没有拿到结果。'
    case 'invoke-failed':
      return '它这次没跑起来，详情记在本地日志里。'
    case 'empty-answer':
      return '它跑完了，但这次什么都没答出来。'
    case 'aborted':
      return '这一单被取消了，没有结果。'
    case 'quota-exceeded':
      return `这一条已经派了 ${String(input.count ?? ASK_BOT_DERIVED_LIMIT)} 件事，先等它们回来。`
    case 'workflow-unknown': {
      const options = input.workflows ?? []
      if (options.length === 0) {
        // 空表也要说清楚：这不是名字写错，而是这个进程里没有任何工作流注册上。
        return '这次没派出去：这个版本没有注册任何办理方式，不要退回 delegate_work，照实告诉读者这一单没办成。'
      }
      const requested = input.requested === undefined || input.requested === '' ? '' : `「${input.requested}」`
      return `这次没派出去：没有${requested}这种办理方式。当前可选：${options.join('、')}。用这份说明重来一次。`
    }
    case 'caller-context-missing':
      return '这次没能把结果发回来：找不到它来自哪个对话。'
    case 'post-duplicate':
      return '这一单刚派出去过，同一条素材的结果会直接推到你手上；要是没等到回执，你说一声我再查。'
    case 'material-missing':
      return '这一条没有可用的原文，要我按哪条写？'
    case 'chain-too-deep':
      // 给模型看：说清为什么不能往下派，别让它换一种说法再试。
      return '这一单没有派出去：它就在一次派活的处理中，不能再往下派一层。直接自己答，或把结果交回交办者。'
  }
}
