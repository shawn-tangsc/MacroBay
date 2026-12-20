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
 * - `cards` / `surfaces` / `entrypoints` / `texts` 不写：日报页面、挂载位与整包迁移仍按 W5 排期。
 */
import {
  BRIEFING_RABBIT_AGENT_ID, briefingAgentDeclarations, type BriefingAgentDeclaration
} from './agents/roles'
import { DAILY_BRIEFING_JOB } from './jobs/ids'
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

export type BriefingCapabilityManifest = Readonly<{
  id: string
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  dependsOn: readonly string[]
  agents: readonly BriefingAgentDeclaration[]
  settings: readonly BriefingSettingDeclaration[]
  jobs: readonly Readonly<{ id: string }>[]
  notifications?: CapabilityNotificationsDeclaration
}>

export const briefingCapabilityManifest: BriefingCapabilityManifest = Object.freeze({
  id: 'briefing',
  version: 3,
  name: Object.freeze({ 'zh-CN': '日报社', 'en-US': 'Daily briefing' }),
  dependsOn: Object.freeze(['funds-ledger']),
  agents: briefingAgentDeclarations,
  jobs: Object.freeze([Object.freeze({ id: DAILY_BRIEFING_JOB })]),
  notifications: Object.freeze({ events: briefingNotificationEvents }),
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
