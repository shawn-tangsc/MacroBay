/**
 * retrospect（午马 · 复盘台）的能力包声明（Chief 2026-12-19：先落占位包）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-19）：
 * - 本包是**占位**：复盘功能未实现、未启用，只有声明、技能与说明；不写功能代码、不改任何行为。
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；显示元数据沿用产品 `contracts/agentRoles.ts`
 *   的午马行（标题 / 岗位名 / 颜色 / 排序）。产品表这轮不删、保留旧行双轨（C3 才切注册表），
 *   漂移由产品侧 `retrospectPackageManifest.test.ts` 钉住。
 * - `cards` 暂不声明：空态卡片等界面设计给形态、用户点头后再做（Chief 口径）。
 * - 无 `sources` / `entrypoints` / `jobs`：复盘功能还没实现，声明跑在实现前面只会长出假入口。
 */
import {
  RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations, type RetrospectAgentDeclaration
} from './agents/roles'

export { RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations, type RetrospectAgentDeclaration }

export type RetrospectCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  summary: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly RetrospectAgentDeclaration[]
}>

export const retrospectCapabilityManifest: RetrospectCapabilityManifest = Object.freeze({
  id: 'retrospect',
  version: 1,
  name: Object.freeze({ 'zh-CN': '复盘台', 'en-US': 'Review desk' }),
  summary: Object.freeze({
    'zh-CN': '同一场发布的第二次运行：只写跟首份比哪些读数变了、哪些没变，比不了的带理由码；不重写首屏结论。',
    'en-US': 'The second run over the same release: says which readings changed against the first pass and which did not, with a reason code when they cannot be compared; never rewrites the first conclusion.'
  }),
  /** 复盘只读已有读数，不与其它能力包有 import。 */
  dependsOn: Object.freeze([]),
  agents: retrospectAgentDeclarations
})

export { retrospectAgentRoles } from './agents/roles'

export { agentPersona as retrospectPersona } from './agents/persona'

export { retrospectActorDeclaration } from './contracts/workLogActorDeclaration'
