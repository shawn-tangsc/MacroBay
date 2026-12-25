import { newsroomKey } from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type NewsroomWorkLogStatusView = Readonly<{ labelKey: string; code: 'running' | 'succeeded' | 'failed' | 'refused' | 'stopped' | 'queued' | 'skipped' | 'unknown' }>

const STATUS_VIEW: Readonly<Record<string, NewsroomWorkLogStatusView>> = Object.freeze({
  queued: { labelKey: newsroomKey('worklog.status.queued'), code: 'queued' },
  running: { labelKey: newsroomKey('worklog.status.running'), code: 'running' },
  succeeded: { labelKey: newsroomKey('worklog.status.succeeded'), code: 'succeeded' },
  recorded: { labelKey: newsroomKey('worklog.status.succeeded'), code: 'succeeded' },
  failed: { labelKey: newsroomKey('worklog.status.failed'), code: 'failed' },
  stopped: { labelKey: newsroomKey('worklog.status.stopped'), code: 'stopped' },
  abandoned: { labelKey: newsroomKey('worklog.status.stopped'), code: 'stopped' },
  refused: { labelKey: newsroomKey('worklog.status.refused'), code: 'refused' },
  skipped: { labelKey: newsroomKey('worklog.status.skipped'), code: 'skipped' }
})

const UNKNOWN_STATUS: NewsroomWorkLogStatusView = Object.freeze({
  labelKey: newsroomKey('worklog.status.unknown'), code: 'unknown'
})

/** 固定状态词映射（平台生命周期枚举；未知状态用中性占位，不把内部状态码印给读者）。 */
export function workLogStatusViewOf(status: string): NewsroomWorkLogStatusView {
  return STATUS_VIEW[status] ?? UNKNOWN_STATUS
}

const ACTOR_ROLE_KEY: Readonly<Record<string, string>> = Object.freeze({
  'zodiac-snake': 'role.snake',
  'publish-writer-bailin': 'role.bai',
  'publish-writer-qinglin': 'role.qing',
  'publish-writer-molin': 'role.mo',
  'publish-writer-jinlin': 'role.jin',
  'publish-writer-yinlin': 'role.yin',
  'publish-writer-canglin': 'role.cang',
  'publish-material-canglin': 'role.cang'
})

const ACTOR_NAME_ROLE_KEY: Readonly<Record<string, string>> = Object.freeze({
  '巳蛇': 'role.snake', Snake: 'role.snake',
  '苍鳞': 'role.cang', Canglin: 'role.cang',
  '白鳞': 'role.bai', Bailin: 'role.bai',
  '青鳞': 'role.qing', Qinglin: 'role.qing',
  '墨鳞': 'role.mo', Molin: 'role.mo',
  '金鳞': 'role.jin', Jinlin: 'role.jin',
  '银鳞': 'role.yin', Yinlin: 'role.yin'
})

function roleKeyFromActorName(actor: string): string | undefined {
  const trimmed = actor.trim()
  if (trimmed === '') return undefined
  const head = trimmed.split('·')[0]?.trim() ?? trimmed
  return ACTOR_NAME_ROLE_KEY[head] ?? ACTOR_NAME_ROLE_KEY[trimmed]
}

/**
 * 执行者真实显示名（本屏 role.* 文案键）：post-generation 记录优先用当前棒/最后一棒的 actor
 * （真实经手人）；running 缺当前棒由 executorUnknown 明确走未记录角色（不回落 actorKey 冒充巳蛇）；
 * 无 steps/非 postgen 回落 actorKey 映射；不在名册用中性占位，不露内部 id。
 */
export function workLogActorLabelKeyOf(actorKey: string, executor?: string, executorUnknown?: boolean): string {
  if (executorUnknown === true) return newsroomKey('worklog.actorUnknown')
  if (executor !== undefined) {
    const byExecutor = roleKeyFromActorName(executor)
    if (byExecutor !== undefined) return newsroomKey(byExecutor)
  }
  const roleKey = ACTOR_ROLE_KEY[actorKey]
  return newsroomKey(roleKey ?? 'worklog.actorUnknown')
}

/** 行时刻：当天只显示 HH:MM；非今天带本地 MM-DD；非法/缺失返回 undefined（界面显示 —）。 */
export function workLogTimeTextOf(occurredAt: string, time: NewsroomTime, nowIso: string): string | undefined {
  if (!Number.isFinite(Date.parse(occurredAt))) return undefined
  const clock = time.timeOfDay(occurredAt)
  if (time.dayKey(occurredAt) === time.dayKey(nowIso)) return clock
  return `${time.monthDay(occurredAt)} ${clock}`
}
