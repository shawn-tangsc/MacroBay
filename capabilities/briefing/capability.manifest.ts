/**
 * briefing（卯兔 · 日报社）的能力包声明（设计 §3.4.4 / §11.5，W5 / S8）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 状态（2026-12-19，S8）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**；产品与平台读同一份能力注册表，
 *   漂移由产品侧 `briefingPackageManifest.test.ts` 逐项对齐。
 * - `settings` 声明本包的日报设置面：期次增删改、生成设置、AI 设置（编辑开关 / 联网搜索）。
 *   它是非源项类设置（本包今天没有 `sources`），所以不写 `sources`。
 * - `dependsOn`：`funds-ledger`（`contracts/marketPulse.ts` 的 ETF 陈旧窗口取自 `@capabilities/funds-ledger/browser` 的 `etfFlowStaleAfterMs`，单一处定义，不在本包另写一份阈值）。
 * - `runtime.configure`（§4.1.17 / §4.1.19 ①）：平台自动装配按 `configureBriefingRuntime(ports)` 调一次；
 *   端口显式传入，产品 id 由平台按 `product.manifest.id` 注入，能力包不写死。
 * - `ipc`（§4.1.19 ④）：日报 16 个 IPC 方法（12 个日报读取/生成/设置 + 4 个期次增删改）的声明，
 *   注册入口在 `./ipc/registerDailyBriefingIpc.ts`；方法名值逐字沿用迁移期产品命名空间。
 * - `entrypoints` 不写：briefing 没有只属于自己的工具读口（卯兔的 tools 都是别包声明过的公开入口），
 *   不声明假入口；`cards` / `surfaces` / `texts` 暂不写，页面挂载位仍归产品。
 */
import {
  BRIEFING_RABBIT_AGENT_ID, briefingAgentDeclarations, type BriefingAgentDeclaration
} from './agents/roles'
import { DAILY_BRIEFING_JOB } from './jobs/ids'
import { DAILY_BRIEFING_IPC_METHODS } from './contracts/briefingIpcMethods'
import type { CapabilityNotificationsDeclaration } from '@platform/capability-registry/types'
import { briefingNotificationEvents } from './notifications/events'
export { briefingNotificationEvents } from './notifications/events'

export { BRIEFING_RABBIT_AGENT_ID, briefingAgentDeclarations, type BriefingAgentDeclaration }

export type BriefingSettingDeclaration = Readonly<{
  id: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  component: string
  sources?: readonly string[]
}>

/** 日报 IPC 声明：一个注册入口 + 它挂出的方法名清单（值不含产品 id 字面量）。 */
export type BriefingIpcDeclaration = Readonly<{
  /** 注册入口：包内相对路径 + 导出名（与 `runtime.configure` 同一口径）。 */
  module: string
  export: string
  /** 这一入口注册的 IPC 方法名；产品分段由装配按其产品 id 传入。 */
  methods: readonly string[]
}>

export type BriefingCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly BriefingAgentDeclaration[]
  settings: readonly BriefingSettingDeclaration[]
  jobs: readonly Readonly<{ id: string }>[]
  notifications?: CapabilityNotificationsDeclaration
  ipc?: BriefingIpcDeclaration
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export const briefingCapabilityManifest: BriefingCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureBriefingRuntime' }) }),
  id: 'briefing',
  version: 4,
  name: Object.freeze({ 'zh-CN': '日报社', 'en-US': 'Daily briefing' }),
  dependsOn: Object.freeze(['funds-ledger']),
  agents: briefingAgentDeclarations,
  jobs: Object.freeze([Object.freeze({ id: DAILY_BRIEFING_JOB })]),
  notifications: Object.freeze({ events: briefingNotificationEvents }),
  ipc: Object.freeze({
    module: './ipc/registerDailyBriefingIpc.ts',
    export: 'registerDailyBriefingIpc',
    methods: Object.freeze(Object.values(DAILY_BRIEFING_IPC_METHODS))
  }),
  settings: Object.freeze([
    Object.freeze({
      id: 'daily-briefing',
      title: Object.freeze({ 'zh-CN': '日报设置', 'en-US': 'Brief settings' }),
      component: './settings/DailyBriefingSettingsPanel.tsx'
    })
  ])
})

export { briefingAgentRoles } from './agents/roles'

export { agentPersona as briefingPersona } from './agents/persona'

export { briefingActorDeclaration } from './contracts/workLogActorDeclaration'
