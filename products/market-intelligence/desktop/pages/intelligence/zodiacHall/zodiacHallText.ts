import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿的**可见文案键与状态词**（从 `ZodiacHall.tsx` 抽出：那个文件顶在 500 行门禁上，
 * 而且详情抽屉与殿卡片都要用同一份——两处各写一遍就会漂）。
 *
 * 这里只有键，没有句子；句子在中英两套 `workLog.ts`，守卫逐键查两侧都解析得出。
 */
export const HALL_TEXT_KEYS = Object.freeze({
  title: 'pages.intelligence.portal.dashboard.workLog.hall.title',
  subtitle: 'pages.intelligence.portal.dashboard.workLog.hall.subtitle',
  retry: 'pages.intelligence.portal.dashboard.workLog.hall.retry',
  newRecords: 'pages.intelligence.portal.dashboard.workLog.hall.newRecords',
  unreadable: 'pages.intelligence.portal.dashboard.workLog.hall.unreadable',
  stalled: 'pages.intelligence.portal.dashboard.workLog.hall.stalled',
  /** 兜底监看判出「停住了」时药丸上的词（用户 2026-12-14）；`stalled` 是活动条那句长说明，两者不是同一个。 */
  monitorStalled: 'pages.intelligence.portal.dashboard.workLog.hall.monitorStalled',
  /** 详情「最后进展：{time}」一行（用户 2026-12-14）；解释句只在 `active` 时跟在后面。 */
  lastProgress: 'pages.intelligence.portal.dashboard.workLog.hall.lastProgress',
  disabled: 'pages.intelligence.portal.dashboard.workLog.hall.disabled',
  usage: 'pages.intelligence.portal.dashboard.workLog.hall.usage',
  filterOnly: 'pages.intelligence.portal.dashboard.workLog.hall.filterOnly',

  detailNoContent: 'pages.intelligence.portal.dashboard.workLog.hall.detailNoContent',
  transferredDeepReview: 'pages.intelligence.portal.dashboard.workLog.hall.transferredDeepReview',
  bodyExpired: 'pages.intelligence.portal.dashboard.workLog.hall.bodyExpired',
  bodyUnknown: 'pages.intelligence.portal.dashboard.workLog.hall.bodyUnknown',
  bodyUnsupported: 'pages.intelligence.portal.dashboard.workLog.hall.bodyUnsupported',
  dutyUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.dutyUnreadable',
  collapsedSummary: 'pages.intelligence.portal.dashboard.workLog.hall.collapsedSummary',
  ruleTrigger: 'pages.intelligence.portal.dashboard.workLog.hall.ruleTrigger',
  collapse: 'pages.intelligence.portal.dashboard.workLog.hall.collapse',
  expand: 'pages.intelligence.portal.dashboard.workLog.hall.expand',
  duty: 'pages.intelligence.portal.dashboard.workLog.hall.duty',
  objectMissing: 'pages.intelligence.portal.dashboard.workLog.hall.objectMissing',
  /** 角色名对不上时用它：内部键（`zodiac-rat`）绝不上屏。 */
  actorUnknown: 'pages.intelligence.portal.dashboard.workLog.hall.actorUnknown',
  records: 'pages.intelligence.portal.dashboard.workLog.hall.records',
  reconciled: 'pages.intelligence.portal.dashboard.workLog.hall.reconciled',
  accountSent: 'pages.intelligence.portal.dashboard.workLog.hall.accountSent',
  accountConflict: 'pages.intelligence.portal.dashboard.workLog.hall.accountConflict',
  close: 'pages.intelligence.portal.dashboard.workLog.hall.close',
  loadEarlier: 'pages.intelligence.portal.dashboard.workLog.hall.loadEarlier',
  activityTitle: 'pages.intelligence.portal.dashboard.workLog.hall.activityTitle',
  activityEmpty: 'pages.intelligence.portal.dashboard.workLog.hall.activityEmpty',
  activityUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.activityUnreadable',
  cursorReset: 'pages.intelligence.portal.dashboard.workLog.hall.cursorReset',
  /** 失败行第二行翻不出人话时的那句（用户 2026-12-13）。 */
  failedReasonUnrecorded: 'pages.intelligence.portal.dashboard.workLog.hall.failedReasonUnrecorded',
  openDetail: 'pages.intelligence.portal.dashboard.workLog.hall.openDetail',
  stepQueued: 'pages.intelligence.portal.dashboard.workLog.hall.stepQueued',
  stepPreparing: 'pages.intelligence.portal.dashboard.workLog.hall.stepPreparing',
  stepAnalyzing: 'pages.intelligence.portal.dashboard.workLog.hall.stepAnalyzing',
  stepPersisting: 'pages.intelligence.portal.dashboard.workLog.hall.stepPersisting',
  stepNotifying: 'pages.intelligence.portal.dashboard.workLog.hall.stepNotifying',
  stepRecovering: 'pages.intelligence.portal.dashboard.workLog.hall.stepRecovering',
  oxDivision: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivision',
  oxDivisionLead: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLead',
  oxDivisionNoActions: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoActions',
  oxDivisionNoMembers: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoMembers',
  oxDivisionLastAction: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastAction',
  oxDivisionStatusIdle: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusIdle',
  oxDivisionStatusWorking: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusWorking',
  oxDivisionStatusDone: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusDone',
  oxDivisionStatusAbandoned: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusAbandoned',
  oxDivisionStatusArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusArchived',
  oxDivisionArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionArchived',
  oxDivisionMembersUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMembersUnreadable',
  oxDivisionLoading: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLoading',
  oxDivisionWorkingCount: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionWorkingCount',
  oxDivisionMore: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMore',
  oxDivisionInfoLabel: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoLabel',
  oxDivisionInfoBody: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoBody',
})

export function statusKey(status: WorkLogListItem['status']): string {
  return `pages.intelligence.portal.dashboard.workLog.status.${status}`
}

export function toneOf(status: WorkLogListItem['status']): 'ok' | 'info' | 'muted' | 'warn' | 'bad' {
  if (status === 'succeeded') return 'ok'
  if (status === 'running' || status === 'queued') return 'info'
  if (status === 'failed' || status === 'refused') return 'bad'
  if (status === 'abandoned' || status === 'stopped') return 'warn'
  return 'muted'
}
