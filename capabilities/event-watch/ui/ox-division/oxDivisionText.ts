/**
 * 「丑牛事业部」只读块自带的两语文案（原 `platform/i18n/workLogText.ts` 的 oxDivision* 键迁入）。
 *
 * 成员最近动作的 `lastActionKey` 是落库的历史键串（`oxDivisionLastActionKeys`），
 * 这里按契约里的同一组键解析，不改存储值。
 */
import { oxDivisionLastActionKeys, type OxDivisionMemberStatus } from '../../contracts/oxDivision'

export type OxDivisionLocale = 'zh-CN' | 'en-US'

export const oxDivisionText = Object.freeze({
  'zh-CN': Object.freeze({
    retry: '重试',
    title: '丑牛事业部',
    workingCount: '{count} 个在干',
    infoLabel: '丑牛事业部说明',
    infoBody: '丑牛带的小弟在这里：补公布时刻、补市场预期、补官网。它们只在本组出现，失败每小时重试、最多 6 次，30 天没有动作就归档。',
    loading: '正在读取小弟…',
    membersUnreadable: '小弟名单读取失败',
    noMembers: '还没有小弟',
    lastAction: '最近动作',
    more: '还有 {count} 个',
    archived: '已归档 · {count}',
    statusIdle: '待命',
    statusWorking: '干活中',
    statusDone: '已完成',
    statusAbandoned: '已放弃',
    statusArchived: '已归档',
    lastDone: '这一趟完成',
    lastFailed: '失败，{minutes} 分钟后再试',
    lastTimeout: '超时，{minutes} 分钟后再试',
    lastGaveUp: '试了 {attempts} 次，已放弃',
    lastArchived: '30 天没有动作，已归档',
    lastRevived: '重新开始'
  }),
  'en-US': Object.freeze({
    retry: 'Retry',
    title: 'Ox division',
    workingCount: '{count} working',
    infoLabel: 'About the Ox division',
    infoBody: 'The assistants the Ox runs: release times, consensus, and official pages. They stay inside this division; a failure retries hourly up to 6 times, and 30 idle days archive them.',
    loading: 'Loading assistants…',
    membersUnreadable: 'Could not read the assistant list',
    noMembers: 'No assistants yet',
    lastAction: 'Last action',
    more: '{count} more',
    archived: 'Archived · {count}',
    statusIdle: 'Idle',
    statusWorking: 'Working',
    statusDone: 'Done',
    statusAbandoned: 'Given up',
    statusArchived: 'Archived',
    lastDone: 'Finished this run',
    lastFailed: 'Failed; retry in {minutes} min',
    lastTimeout: 'Timed out; retry in {minutes} min',
    lastGaveUp: 'Gave up after {attempts} tries',
    lastArchived: 'Archived after 30 days idle',
    lastRevived: 'Restarted'
  })
} as const)

export type OxDivisionText = (typeof oxDivisionText)['zh-CN']

const statusTextKeys: Readonly<Record<OxDivisionMemberStatus, keyof OxDivisionText>> = Object.freeze({
  idle: 'statusIdle',
  working: 'statusWorking',
  done: 'statusDone',
  abandoned: 'statusAbandoned',
  archived: 'statusArchived'
})

const lastActionFields: Readonly<Record<string, keyof OxDivisionText>> = Object.freeze({
  [oxDivisionLastActionKeys.done]: 'lastDone',
  [oxDivisionLastActionKeys.failed]: 'lastFailed',
  [oxDivisionLastActionKeys.timeout]: 'lastTimeout',
  [oxDivisionLastActionKeys.gaveUp]: 'lastGaveUp',
  [oxDivisionLastActionKeys.archived]: 'lastArchived',
  [oxDivisionLastActionKeys.revived]: 'lastRevived'
})

function format(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

/** 按语义键解析本块文案（未知键返回空串，不回退成键名）。 */
export function resolveOxDivisionText(
  locale: OxDivisionLocale,
  key: keyof OxDivisionText,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = oxDivisionText[locale][key]
  return typeof template === 'string' ? format(template, params) : ''
}

/** 状态词：五档固定映射到文案表。 */
export function resolveOxDivisionStatusText(
  locale: OxDivisionLocale,
  status: OxDivisionMemberStatus
): string {
  return resolveOxDivisionText(locale, statusTextKeys[status])
}

/** 最近动作键（落库的历史键串）→ 能力文案。 */
export function resolveOxDivisionLastActionText(
  locale: OxDivisionLocale,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const field = lastActionFields[key]
  return field === undefined ? '' : resolveOxDivisionText(locale, field, params)
}
