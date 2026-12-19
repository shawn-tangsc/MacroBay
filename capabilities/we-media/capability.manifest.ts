/**
 * we-media（新闻编辑部 · 巳蛇）的**能力包声明**（设计 §11.4.5）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-18）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**：产品 `contracts/agentRoles.ts` 反向读这个入口
 *   （G3 已放行为纯数据入口，只许 import 类型/常量），所以包与产品不会各有一份名册。
 *   产品侧的 `weMediaPackageManifest.test.ts` 逐项比 id / 角色 / 主人，并断言产品表不再自己定义这 7 行。
 * - `surfaces`：两个详情内容（老发稿单 / 生成帖子）已随 W5 搬进 `ui/`，它们经平台详情注册表的
 *   **overrides 表**按 workKey 前缀分派，不是壳挂载的独立组件，所以这里只声明 surface 与主次，
 *   不写 `component`（写了就是第二份装配真相）。`entrypoints` 仍是读者能触到的那一个。
 * - `texts` 暂不声明：文案过渡期仍留产品 `productText`，由注入的解析器给组件（§11.4.5）。
 */

import { weMediaLeadRole, weMediaRoleRows } from './agents/roles'

/** 七条身份行从这里转出：产品只认这一个数据入口（G3 已放行，只许数据与类型）。 */
export { weMediaDeputyRoles, weMediaLeadRole, weMediaRoleRows } from './agents/roles'
export type { WeMediaRoleRow } from './agents/roles'

export type WeMediaAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  order?: number
  persona?: string
}>

export type WeMediaEntrypoint = Readonly<{
  id: string
  access: 'public' | 'internal'
}>

export type WeMediaSurface = Readonly<{
  id: string
  kind: 'drawer'
  /** 没写＝经平台详情注册表按记录类型分派，不是壳挂载的组件。 */
  component?: string
  primary?: boolean
}>

export type WeMediaCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 素材来自新闻库（`intelligence`）；那 1 处读口今天仍由产品注入，见 `contracts/newsPort.ts`。 */
  dependsOn: readonly string[]
  agents: readonly WeMediaAgentDeclaration[]
  entrypoints: readonly WeMediaEntrypoint[]
  surfaces: readonly WeMediaSurface[]
}>

export const weMediaCapabilityManifest: WeMediaCapabilityManifest = Object.freeze({
  id: 'we-media',
  version: 1,
  name: Object.freeze({ 'zh-CN': '新闻编辑部', 'en-US': 'Newsroom' }),
  dependsOn: Object.freeze(['intelligence']),
  /** 七条身份行与产品角色表同源：`capability.manifest.ts` 是数据入口，产品从这里取。 */
  agents: weMediaRoleRows.map((role) => ({
    id: role.agentId,
    ...(role.agentId === weMediaLeadRole.agentId
      ? { role: 'lead' as const, persona: './agents/persona.ts' }
      : { role: 'deputy' as const, owner: weMediaLeadRole.agentId }),
    title: Object.freeze({ 'zh-CN': role.zh, 'en-US': role.en }),
    ...(role.moduleName === undefined ? {} : {
      roleTitle: Object.freeze({
        'zh-CN': role.moduleName,
        'en-US': role.moduleName === '新闻编辑部' ? 'Newsroom' : role.moduleName
      })
    }),
    color: role.color,
    order: Number(role.order)
  })),
  /** 读者/祖师爷能触到的入口：生成一帖（群任务一轮）。其余导出是包内装配用的内部件。 */
  entrypoints: Object.freeze([
    Object.freeze({ id: 'generate_post', access: 'public' as const })
  ]),
  /** 殿里点巳蛇那一行开的那张抽屉：老发稿单与生成帖子共用这一格，按 workKey 前缀分派内容。 */
  surfaces: Object.freeze([
    Object.freeze({ id: 'post-run', kind: 'drawer' as const, primary: true })
  ])
})

export { weMediaPersona } from './agents/persona'

export { snakeActorDeclaration } from './contracts/workLogActorDeclaration'
