/**
 * 建群前的时效闸（用户 2026-12-14）：殿按钮那条路原来是「先建群、第 0 棒再驳」，会建出一个空群。
 *
 * 判据跟频道入口**共用同一处**（`postFreshness`）：超时效就写一条 refused 记录、返回那句 detail，
 * 调用方据此**不建群、不跑后续棒次、不推稿**。判据不在这里重写——这里只做「查一次、记一笔」。
 */
import { freshnessOf } from '@platform/ai/agent/capabilities/postGeneration'
import { appendNextVersion } from '../contracts/versionedAppend'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import type { PostGenerationMaterial } from '@capabilities/we-media'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'

export type StaleRefuseInput = Readonly<{
  material: PostGenerationMaterial | undefined
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog'>
  actorKey: string
  /** 记录标题键（与业务流程同一处取：`postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys`）。 */
  titleKey: string
  /** 「现在」的毫秒数。调用方注入（业务流程把 `now` 传下来），不注入才用系统时间。 */
  nowMs?: number
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

/** 超时效返回那句 detail（已落一条 refused 记录）；未超时或认不出事件时间返回 undefined。 */
export function refuseStaleOf(input: StaleRefuseInput): string | undefined {
  if (input.material === undefined) return undefined
  // 时钟只认一个来源：注入的 `nowMs`，没有才取系统时间——判例与记录上的时刻必须在同一刻度上。
  const nowMs = input.nowMs ?? Date.now()
  const verdict = freshnessOf({ text: `${input.material.body}\n${input.material.title}`, now: nowMs })
  if (verdict.state !== 'stale') return undefined
  const detail = `事件已过时效（${verdict.eventTime} 距今 ${String(verdict.days)} 天）`
  const at = new Date(nowMs).toISOString()
  const object = input.material.title.trim() === '' ? '未指定对象' : input.material.title
  appendNextVersion(input.workLog, {
    workKey: `postgen:时效驳回@${at}`,
    revision: 1,
    status: unifiedWriteStatusOf('refused'),
    actorKey: input.actorKey,
    eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      streamLine: false,
    occurredAt: at,
    recordedAt: at,
    titleKey: input.titleKey,
    titleParams: { object: object },
    payload: { kind: 'post-generation', detail: `第 ① 步驳回：不写（${detail}）` }
  } as never, { throwOnFailure: true })
  input.log?.('info', 'post-generation-stale-before-group', { eventTime: verdict.eventTime, days: verdict.days })
  return `第 ① 步驳回：不写（${detail}）`
}
