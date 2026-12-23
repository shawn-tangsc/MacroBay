/**
 * retrospect（午马 · 持仓复盘台）的能力包声明（R52 v2）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（B1：配置面、凭据与两所适配器）：
 * - 能力定位已改为「持仓 + 复盘」：只读接入读者自己的交易所账户（币安、OKX），不交易；
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；显示元数据（标题 / 岗位名 / 颜色 / 排序）
 *   随本包角色行维护；
 * - 已声明 `settings` / `texts` / `runtime` / `ipc`（B1 配置面、只读端点与出口 IP 诊断读）；
 * - 声明不跑在实现前面：`surfaces`（`portfolio-cockpit`）随 B2-A 落地；`jobs` / 读口 / `entrypoints` /
 *   `internalTools` / `sources` / `cards` 随对应批次落地时再声明；
 * - B2 起角色行与工作记录声明均启用（首页午马节点可点开、不再 offline）。
 */
import {
  RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations, type RetrospectAgentDeclaration
} from './agents/roles'
import { RETROSPECT_B1_METHODS } from './contracts/methods'
import {
  RETROSPECT_RETENTION_PRUNE_JOB_ID, RETROSPECT_SNAPSHOT_JOB_ID,
  RETROSPECT_TRADE_RECONCILE_JOB_ID, RETROSPECT_TRADE_SYNC_JOB_ID
} from './contracts/jobs'

export { RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations, type RetrospectAgentDeclaration }

export type RetrospectCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  summary: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly RetrospectAgentDeclaration[]
  settings: readonly Readonly<{
    id: string
    title: Readonly<{ 'zh-CN': string; 'en-US': string }>
    component: string
  }>[]
  texts: Readonly<{ module: string }>
  runtime: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
  ipc: readonly Readonly<{ id: string; channel: string }>[]
  jobs: readonly Readonly<{ id: string }>[]
  surfaces: readonly Readonly<{
    id: string
    kind: 'drawer'
    title: Readonly<{ 'zh-CN': string; 'en-US': string }>
    component: string
    primary?: boolean
    data?: Readonly<{ entrypoints?: readonly string[] }>
  }>[]
}>

export const retrospectCapabilityManifest: RetrospectCapabilityManifest = Object.freeze({
  id: 'retrospect',
  version: 7,
  name: Object.freeze({ 'zh-CN': '持仓复盘台', 'en-US': 'Position review desk' }),
  summary: Object.freeze({
    'zh-CN': '只读接入读者自己的交易所账户（币安、OKX），查看当前持仓与敞口、进行中与已平仓交易，并对单笔已平仓交易做复盘；不交易。',
    'en-US': "Read-only access to the reader's own exchange accounts (Binance, OKX): current positions and exposure, open and closed trades, and a review of a single closed trade; never trades."
  }),
  /** v1 不接情报/行情，不与其它能力包有 import。 */
  dependsOn: Object.freeze([]),
  agents: retrospectAgentDeclarations,
  /** B1：配置面挂 settings-hub「模块设置 → 持仓复盘台」，不写 sources。 */
  settings: Object.freeze([
    Object.freeze({
      id: 'exchange-connections',
      title: Object.freeze({ 'zh-CN': '交易所账户与同步', 'en-US': 'Exchange accounts and sync' }),
      component: './settings/ExchangeConnectionPanel.tsx'
    })
  ]),
  texts: Object.freeze({ module: './i18n/index.ts' }),
  runtime: Object.freeze({
    configure: Object.freeze({ module: './entry/configureRetrospectRuntime.ts', export: 'configureRetrospectRuntime' })
  }),
  ipc: Object.freeze(RETROSPECT_B1_METHODS.map((method) => Object.freeze({ id: method, channel: method }))),
  /** B2-C：每连接账户快照任务（运行期按连接生成定义并注册/注销）。 */
  jobs: Object.freeze([
    Object.freeze({ id: RETROSPECT_SNAPSHOT_JOB_ID }),
    Object.freeze({ id: RETROSPECT_TRADE_SYNC_JOB_ID }),
    Object.freeze({ id: RETROSPECT_TRADE_RECONCILE_JOB_ID }),
    Object.freeze({ id: RETROSPECT_RETENTION_PRUNE_JOB_ID })
  ]),
  /** B2-A：驾驶舱抽屉唯一实现（首页节点、殿里 `SurfaceHost`、产品顶部按钮同一只抽屉）。 */
  surfaces: Object.freeze([
    Object.freeze({
      id: 'portfolio-cockpit',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '午马 · 持仓复盘', 'en-US': 'Horse · Position review' }),
      component: './ui/portfolio/PortfolioDrawer',
      primary: true,
      data: Object.freeze({ entrypoints: Object.freeze(['get_portfolio_snapshot']) })
    })
  ])
})

export { retrospectAgentRoles } from './agents/roles'

export { agentPersona as retrospectPersona } from './agents/persona'

export { retrospectActorDeclaration } from './contracts/workLogActorDeclaration'
