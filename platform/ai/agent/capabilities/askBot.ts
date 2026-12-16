/**
 * 框架无关能力门面：角色之间互问、工作流注册与唤醒的类型/函数入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
export type { AskOtherResult } from '../frameworks/dsh/askBotCrossAsk'
export type { AskBotInvocationResult, AskBotWorkflow, AskBotWorkflowContext } from '../frameworks/dsh/dshAskBot'
export {
  ASK_BOT_TARGET_LIMIT,
  askBotFailureText,
  createAskBot,
  createAskBotTool,
  getAskBotWorkflow,
  listAskBotWorkflowNames,
  registerAskBotWorkflow,
  resetAskBotWorkflowsForTest,
  setAskBotWorkflowLog
} from '../frameworks/dsh/dshAskBot'
export { ASK_BOT_INNER_TIMEOUT_MS } from '../frameworks/dsh/dshAskBotLimits'
export { mapDshInvocationToAskBot } from '../frameworks/dsh/dshAskBotInvoke'
export {
  ASK_BOT_DEFAULT_QUESTION,
  ASK_BOT_MATERIAL_BLOCK_HEADER,
  ASK_BOT_MATERIAL_TRUNCATED,
  ASK_BOT_QUESTION_BLOCK_HEADER,
  ASK_BOT_READER_BLOCK_HEADER
} from '../frameworks/dsh/dshAskBotMaterial'
export type { WakeBotDeps, WakeBotOutcome } from '../frameworks/dsh/dshWakeBot'
export { wakeDshBotByName } from '../frameworks/dsh/dshWakeBot'
