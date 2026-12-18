/**
 * intelligence（申猴 · 情报黑市）的能力包声明（设计 §11.5，W4）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19，I1）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `intelligencePackageManifest.test.ts` 钉住）。
 * - `dependsOn` 为空：采集管线归站点底座 `data-sources`（排除目录，写进来会被校验判红），
 *   本包只依赖平台与底座，不依赖别的能力包。
 * - `cards` / `sources` / `entrypoints` / `texts` 在后续批次（`news-sentiment`、`square-hot-topics`
 *   与 G11-5 判读层搬入）落地时逐项补声明并升 `version`：此刻写它们就指向还不存在的包内文件，校验会红。
 */
import {
  INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, type IntelligenceAgentDeclaration
} from './agents/roles'

export { INTELLIGENCE_MONKEY_AGENT_ID, intelligenceAgentDeclarations, type IntelligenceAgentDeclaration }

export type IntelligenceCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly IntelligenceAgentDeclaration[]
}>

export const intelligenceCapabilityManifest: IntelligenceCapabilityManifest = Object.freeze({
  id: 'intelligence',
  version: 1,
  name: Object.freeze({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' }),
  dependsOn: Object.freeze([]),
  agents: intelligenceAgentDeclarations
})
