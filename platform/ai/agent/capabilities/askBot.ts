/**
 * 框架无关能力门面：角色之间互问与工作流注册的类型入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；本批只收口纯类型，不新增能力。
 */
export type { AskOtherResult } from '../frameworks/dsh/askBotCrossAsk'
export type { AskBotWorkflow, AskBotWorkflowContext } from '../frameworks/dsh/dshAskBot'
