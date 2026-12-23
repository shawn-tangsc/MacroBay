import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import { derivativesAgentRoles } from '../agents/roles'

/**
 * 戌狗所有 `signal.triggered` 通知标题的徽记前缀（2026-12-24 用户要求「像分析一样」）：
 * 中文 `🐶 戌狗 · `、英文 `🐶 Dog · `，放在标题最前，原有序部分保留。
 *
 * 徽记与干支名取自本能力角色表（`derivativesAgentRoles` 的 open-interest 行）同一份数据，
 * 不另写「🐶 戌狗」字面量；与分析结论推送 `analysisConclusionPushBadges` 的一致性由
 * `dogSignalTitle.test.ts` 对拍（跨层不 import）。
 */
const dogRow = derivativesAgentRoles.find((row) => row.zodiacKey === 'open-interest')
if (dogRow === undefined) throw new Error('derivatives-dog-role-missing')

export const dogSignalBadgePrefix = Object.freeze({
  'zh-CN': `${dogRow.emoji} ${dogRow.zh} · `,
  'en-US': `${dogRow.emoji} ${dogRow.en} · `
} as const satisfies Record<'zh-CN' | 'en-US', string>)

export function dogSignalTitle(language: 'zh-CN' | 'en-US', title: string): string {
  return `${dogSignalBadgePrefix[language]}${title}`
}

/** 给一份成品通知（两语）的 title 加戌狗前缀；正文、理由与其它字段不动。 */
export function withDogSignalBadge(rendered: NotificationContentByLanguage): NotificationContentByLanguage {
  const zh = rendered['zh-CN']
  const en = rendered['en-US']
  return {
    ...(zh === undefined ? {} : { 'zh-CN': { ...zh, title: dogSignalTitle('zh-CN', zh.title) } }),
    ...(en === undefined ? {} : { 'en-US': { ...en, title: dogSignalTitle('en-US', en.title) } })
  }
}
