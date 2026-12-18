/**
 * we-media（新闻编辑部 · 巳蛇）的**能力包声明**（设计 §11.4.5）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-18）：
 * - `agents` 的**唯一真源仍是产品 `contracts/agentRoles.ts`**（设计 §11.4.2「名册仍读产品表直到 C3」）；
 *   本文件是包侧的同一份形状，产品侧测试 `weMediaPackageManifest.test.ts` 逐项比 id / 角色 / 主人，
 *   漂了即红——W6 不做反向 import，等 C3 再换成产品读这里。
 * - `surfaces` 暂不声明：发帖单详情页与「生成帖子」详情页还在产品里（W5 等设计冻结哈希点头后搬）。
 *   搬完在 `ui/index.ts` 转出组件，这里补 `surfaces`（`kind: 'drawer'`、`primary: true`）。
 * - `texts` 暂不声明：文案过渡期仍留产品 `productText`，由注入的解析器给组件（§11.4.5）。
 */

export type WeMediaAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
}>

export type WeMediaEntrypoint = Readonly<{
  id: string
  access: 'public' | 'internal'
}>

export type WeMediaCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  /** 素材来自新闻库（`intelligence`）；那 1 处读口今天仍由产品注入，见 `contracts/newsPort.ts`。 */
  dependsOn: readonly string[]
  agents: readonly WeMediaAgentDeclaration[]
  entrypoints: readonly WeMediaEntrypoint[]
}>

export const weMediaCapabilityManifest: WeMediaCapabilityManifest = Object.freeze({
  id: 'we-media',
  version: 1,
  name: Object.freeze({ 'zh-CN': '新闻编辑部', 'en-US': 'Newsroom' }),
  dependsOn: Object.freeze(['intelligence']),
  /** 巳蛇 + 白鳞 / 青鳞 / 墨鳞 / 金鳞 / 银鳞 / 苍鳞：与产品角色表逐项一致（漂移守卫）。 */
  agents: Object.freeze([
    Object.freeze({ id: 'zodiac-snake', role: 'lead' as const }),
    Object.freeze({ id: 'publish-writer-bailin', role: 'deputy' as const, owner: 'zodiac-snake' }),
    Object.freeze({ id: 'publish-writer-qinglin', role: 'deputy' as const, owner: 'zodiac-snake' }),
    Object.freeze({ id: 'publish-writer-molin', role: 'deputy' as const, owner: 'zodiac-snake' }),
    Object.freeze({ id: 'publish-writer-jinlin', role: 'deputy' as const, owner: 'zodiac-snake' }),
    Object.freeze({ id: 'publish-writer-yinlin', role: 'deputy' as const, owner: 'zodiac-snake' }),
    Object.freeze({ id: 'publish-material-canglin', role: 'deputy' as const, owner: 'zodiac-snake' })
  ]),
  /** 读者/祖师爷能触到的入口：生成一帖（群任务一轮）。其余导出是包内装配用的内部件。 */
  entrypoints: Object.freeze([
    Object.freeze({ id: 'generate_post', access: 'public' as const })
  ])
})
