/**
 * 建群前的时效闸（用户 2026-12-14）：殿按钮那条路原来是「先建群、第 0 棒再驳」，会建出一个空群。
 *
 * 判据跟频道入口**共用同一处**（`postFreshness`）：超时效就写一条 refused 记录、返回那句 detail，
 * 调用方据此**不建群、不跑后续棒次、不推稿**。判据不在这里重写——这里只做「查一次、记一笔」。
 */
import { freshnessOf } from '@platform/desktop/main/bypassEmbed/postFreshness'

import type { WorkLogStore } from '../store/workLogStore'
import type { PostGenerationMaterial } from './postGenerationMaterial'

export type StaleRefuseInput = Readonly<{
  material: PostGenerationMaterial | undefined
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  actorKey: string
  /** 记录标题键（与业务流程同一处取：`workLogActorOf(SNAKE_ACTOR_KEY).titleKeys`）。 */
  titleKey: string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

/** 超时效返回那句 detail（已落一条 refused 记录）；未超时或认不出事件时间返回 undefined。 */
export function refuseStaleOf(input: StaleRefuseInput): string | undefined {
  if (input.material === undefined) return undefined
  const verdict = freshnessOf({ text: `${input.material.body}\n${input.material.title}`, now: Date.now() })
  if (verdict.state !== 'stale') return undefined
  const detail = `事件已过时效（${verdict.eventTime} 距今 ${String(verdict.days)} 天）`
  const at = new Date().toISOString()
  const object = input.material.title.trim() === '' ? '未指定对象' : input.material.title
  input.workLog.appendWorkLog({
    workKey: `postgen:时效驳回@${new Date().toISOString()}`,
    revision: 1,
    status: 'refused',
    actorKey: input.actorKey,
    eventKind: 'ai-action',
    occurredAt: at,
    recordedAt: at,
    titleKey: input.titleKey,
    titleParams: { object: object },
    payload: { kind: 'post-generation', detail: `第 ① 步驳回：不写（${detail}）` }
  } as never)
  input.log?.('info', 'post-generation-stale-before-group', { eventTime: verdict.eventTime, days: verdict.days })
  return `第 ① 步驳回：不写（${detail}）`
}
