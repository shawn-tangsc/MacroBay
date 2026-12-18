/**
 * intelligence（申猴 · 情报黑市）的能力包声明（设计 §11.5，W4）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 状态（2026-12-19，W4 收口）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**（双轨：产品 `contracts/agentRoles.ts` 仍是运行时
 *   名册，C3 才切注册表；漂移由产品侧 `intelligencePackageManifest.test.ts` 钉住）。
 * - `dependsOn` 为空：采集管线归站点底座 `data-sources`（排除目录，写进来会被校验判红），
 *   本包只依赖平台与底座，不依赖别的能力包。
 * - `entrypoints` 已落：包内可按 id 触达的只有 `get_square_hot_topics`（工具 id，不是 handlerId——
 *   handlerId 带产品前缀，写进能力包就是 G2 红）。`newsSentimentSignals`、到达提醒与判读层是编排
 *   内部件，不进 `entrypoints`：声明跑在实现前面会长出假入口。
 * - `sources` 不写：采集管线归站点底座 `data-sources`，写进来校验红。
 * - `texts` 不写：可见文案仍留产品 `productText`，由注入的解析器给组件。
 * - `cards` 已落：新闻情绪卡，组件在 `ui/news-sentiment/NewsSentimentCard`，界面设计已签三项
 *   （改前改后组件与文案键对照、值集 3/5/6 不变、无新增可见文案键或键名漂移）。
 * - `surfaces` 暂不写：抽屉 `NewsSentimentDrawer` 只在包内 `NewsSentimentFeature` 里开，没有独立
 *   挂载点或殿入口直接挂它；写它还要在 manifest 里再给一份可见标题（产品文案里已有一份）。等以后
 *   真有独立挂载点时再加 `{ id: 'news-sentiment-drawer', kind: 'drawer',
 *   component: './ui/news-sentiment/NewsSentimentDrawer', primary: true }`。
 * - `jobs` 不进 manifest（合同无此字段）：调度 id 已按「包内只存后缀、注册方拼产品前缀」做在
 *   `square-hot-topics/squareHotTopicsJob.ts`。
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
  /** 包内可按 id 触达的入口；目前只有广场热点那个只读工具。 */
  entrypoints: readonly Readonly<{ id: string; access: 'public' | 'internal' }>[]
  /** 渲染层卡片；component 是包内相对路径（相对能力包根目录）。 */
  cards: readonly Readonly<{ id: string; component: string }>[]
}>

export const intelligenceCapabilityManifest: IntelligenceCapabilityManifest = Object.freeze({
  id: 'intelligence',
  version: 3,
  name: Object.freeze({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' }),
  dependsOn: Object.freeze([]),
  agents: intelligenceAgentDeclarations,
  entrypoints: Object.freeze([
    Object.freeze({ id: 'get_square_hot_topics', access: 'public' as const })
  ]),
  cards: Object.freeze([
    Object.freeze({ id: 'news-sentiment', component: './ui/news-sentiment/NewsSentimentCard' })
  ])
})
