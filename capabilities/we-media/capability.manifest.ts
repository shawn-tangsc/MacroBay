/**
 * we-media（新闻编辑部 · 巳蛇）的**能力包声明**（设计 §11.4.5）。
 *
 * 这里只有数据：不 import 任何实现、不读环境、不做判断。`index.ts` 转出它，产品与平台只当数据读。
 *
 * 现阶段（2026-12-18）：
 * - `agents` 的**唯一真源是本包的 `agents/roles.ts`**：产品与平台经公开数据入口读同一份名册，
 *   包与产品不会各有一份。产品侧的 `weMediaPackageManifest.test.ts` 逐项比 id / 角色 / 主人。
 * - `surfaces`：两个详情内容（老发稿单 / 生成帖子）已随 W5 搬进 `ui/`，它们经平台详情注册表的
 *   **overrides 表**按 workKey 前缀分派，不是壳挂载的独立组件，所以这里只声明 surface 与主次，
 *   不写 `component`（写了就是第二份装配真相）。`entrypoints` 仍是读者能触到的那一个。
 * - `texts` 暂不声明：文案过渡期仍留产品 `productText`，由注入的解析器给组件（§11.4.5）。
 */

import type { CapabilityAgentDeclaration, CapabilityJobDeclaration, CapabilityNotificationsDeclaration } from '@platform/capability-registry/types'
import { agentDeclarationFromRole } from '@capabilities/shared-contracts'
import { weMediaLeadRole, weMediaRoleRows } from './agents/roles'
import { weMediaNotificationEvents } from './notifications/events'
import {
  CANDIDATE_EXPIRY_INTERVAL_MS,
  CANDIDATE_SCORE_INTERVAL_MS,
  CANDIDATE_POOL_TRIM_INTERVAL_MS,
  CANDIDATE_SOURCE_SYNC_INTERVAL_MS,
  CANDIDATE_TIMELINESS_INTERVAL_MS,
  WE_MEDIA_CANDIDATE_EXPIRY_JOB,
  WE_MEDIA_CANDIDATE_GATE_JOB,
  WE_MEDIA_CANDIDATE_SCORE_JOB,
  WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
  WE_MEDIA_CANDIDATE_TIMELINESS_JOB,
  WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB
} from './contracts/candidateJobIds'
export { weMediaNotificationEvents } from './notifications/events'

/** 七条身份行从这里转出：产品只认这一个数据入口（G3 已放行，只许数据与类型）。 */
export { weMediaDeputyRoles, weMediaLeadRole, weMediaRoleRows } from './agents/roles'
export type { WeMediaRoleRow } from './agents/roles'

export type WeMediaAgentDeclaration = CapabilityAgentDeclaration

export type WeMediaEntrypoint = Readonly<{
  id: string
  access: 'public' | 'internal'
}>

export type WeMediaSurface = Readonly<{
  id: string
  kind: 'drawer'
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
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
  notifications?: CapabilityNotificationsDeclaration
  jobs: readonly CapabilityJobDeclaration[]
  runtime?: Readonly<{ configure: Readonly<{ module: string; export: string }> }>
}>

export const weMediaCapabilityManifest: WeMediaCapabilityManifest = Object.freeze({
  runtime: Object.freeze({ configure: Object.freeze({ module: './index.ts', export: 'configureWeMediaRuntime' }) }),
  id: 'we-media',
  version: 1,
  name: Object.freeze({ 'zh-CN': '新闻编辑部', 'en-US': 'Newsroom' }),
  dependsOn: Object.freeze(['intelligence']),
  notifications: Object.freeze({ events: weMediaNotificationEvents }),
  /**
   * 候选作业（S3，@platform/jobs）：
   * - candidate-gate：manual 串行，入池/判定/失败清扫后 enqueueManual；handler 由平台生成物懒加载注册；
   * - candidate-expiry：interval 60s，做到期移出 + 初读占用超时清扫，不叫醒巳蛇。
   */
  jobs: Object.freeze([
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_GATE_JOB,
      title: Object.freeze({ 'zh-CN': '候选初读', 'en-US': 'Candidate gate' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'manual' as const }),
      handler: Object.freeze({ module: './candidates/candidateGateJob.ts', export: 'handleCandidateGateJob' }),
      concurrencyKey: WE_MEDIA_CANDIDATE_GATE_JOB,
      timeoutMs: 60_000
    }),
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_EXPIRY_JOB,
      title: Object.freeze({ 'zh-CN': '候选到期移出', 'en-US': 'Candidate expiry' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'interval' as const, intervalMs: CANDIDATE_EXPIRY_INTERVAL_MS, anchor: 'lastComplete' as const }),
      handler: Object.freeze({ module: './candidates/candidateExpiryJob.ts', export: 'handleCandidateExpiryJob' }),
      timeoutMs: 60_000
    }),
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB,
      title: Object.freeze({ 'zh-CN': '候选来源同步', 'en-US': 'Candidate source sync' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'interval' as const, intervalMs: CANDIDATE_SOURCE_SYNC_INTERVAL_MS, anchor: 'lastComplete' as const }),
      handler: Object.freeze({ module: './candidates/candidateSourceSyncStreamJob.ts', export: 'handleCandidateSourceSyncStreamJob' }),
      timeoutMs: 60_000
    }),
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_SCORE_JOB,
      title: Object.freeze({ 'zh-CN': '候选补评分', 'en-US': 'Candidate backfill score' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'interval' as const, intervalMs: CANDIDATE_SCORE_INTERVAL_MS, anchor: 'lastComplete' as const }),
      handler: Object.freeze({ module: './candidates/candidateScoreJob.ts', export: 'handleCandidateScoreJob' }),
      timeoutMs: 60_000
    }),
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_TIMELINESS_JOB,
      title: Object.freeze({ 'zh-CN': '候选时效复评', 'en-US': 'Candidate timeliness review' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'interval' as const, intervalMs: CANDIDATE_TIMELINESS_INTERVAL_MS, anchor: 'lastComplete' as const }),
      handler: Object.freeze({ module: './candidates/candidateTimelinessJob.ts', export: 'handleCandidateTimelinessJob' }),
      timeoutMs: 60_000
    }),
    Object.freeze({
      id: WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
      title: Object.freeze({ 'zh-CN': '候选池 30 条整理', 'en-US': 'Candidate pool trim' }),
      audience: 'internal' as const,
      trigger: Object.freeze({ kind: 'interval' as const, intervalMs: CANDIDATE_POOL_TRIM_INTERVAL_MS, anchor: 'lastComplete' as const }),
      handler: Object.freeze({ module: './candidates/candidatePoolTrimJob.ts', export: 'handleCandidatePoolTrimJob' }),
      timeoutMs: 60_000
    })
  ]),
  /** 七条身份行与产品角色表同源：`capability.manifest.ts` 是数据入口，产品从这里取。 */
  agents: weMediaRoleRows.map((row) => agentDeclarationFromRole(
    row,
    row.agentId === weMediaLeadRole.agentId ? { persona: './agents/persona.ts' } : {}
  )),
  /** 读者/祖师爷能触到的入口：生成一帖（群任务一轮）。其余导出是包内装配用的内部件。 */
  entrypoints: Object.freeze([
    Object.freeze({ id: 'generate_post', access: 'public' as const }),
    /**
     * 候选初读工具（S3）：平台 `postCandidateTools.ts` 持有唯一的工具 schema 与外壳，
     * 这三个入口名只用于角色 `tools` 提示列表的解析（无 capability handler，不重复定义工具）。
     */
    Object.freeze({ id: 'get_post_candidate', access: 'public' as const }),
    Object.freeze({ id: 'read_post_candidate', access: 'public' as const }),
    Object.freeze({ id: 'list_post_candidate_context', access: 'public' as const }),
    Object.freeze({ id: 'decide_post_candidate', access: 'public' as const }),
    Object.freeze({ id: 'score_post_candidates', access: 'public' as const }),
    Object.freeze({ id: 'review_post_candidate_timeliness', access: 'public' as const })
  ]),
  /**
   * 殿里点巳蛇头像打开「巳蛇 · 新闻编辑部」（2026-12-22 23:02 用户改入口：不走左侧主菜单）。
   * 旧 `post-run` 是无效声明（缺 component/title，被适配器跳过），详情分派仍走
   * `registerSnakeHallDetailContent`，与这个入口无关。
   */
  surfaces: Object.freeze([
    Object.freeze({
      id: 'newsroom',
      kind: 'drawer' as const,
      title: Object.freeze({ 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' }),
      component: './ui/newsroom/NewsroomSurface',
      primary: true
    })
  ])
})

export { agentPersona as weMediaPersona } from './agents/persona'

export { snakeActorDeclaration } from './contracts/workLogActorDeclaration'
