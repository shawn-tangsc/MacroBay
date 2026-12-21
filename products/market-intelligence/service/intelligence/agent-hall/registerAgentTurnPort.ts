/**
 * 装配注册：把产品侧的 DSH 适配器注册成殿的 AI 轮次端口。
 *
 * 单独一个文件是为了让 `bootstrap.ts` 不直接 import `@platform/agent-hall`——
 * 四个系统级单发调用点所在文件的「不写殿」守卫按源码扫这几个文件，
 * 装配入口不该被那条守卫误伤，也不该在 bootstrap 里散落留痕依赖。
 */
import { configureAgentTurn } from '@platform/agent-hall/ai/agentTurn'
import { createDshAgentTurnPort } from '@platform/agent-hall/ai/dshAgentTurnPort'

import { agentRoles } from '../../../catalogs/agentRoleCatalog'

/** 装配期注册一次（纯内存写）；现有运行逻辑不切、行为零变化。 */
export function registerAnalysisAgentTurnPort(): void {
  configureAgentTurn(createDshAgentTurnPort({
    roleKeyOf: (actorId) => agentRoles.find((entry) => entry.agentId === actorId)?.zodiacKey ?? actorId
  }))
}
