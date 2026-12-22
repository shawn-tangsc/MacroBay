/**
 * 通用层固定角色（`chief` / `channel-bot`）工作记录的标题、字段标签与原因文案。
 *
 * 这两只不属于任何产品能力：声明、写点和文案都在通用层，中英各一份。
 * 主进程（写入时取标题键）与渲染层（首页 `agentHall.copy` 与殿 `HallOutlet` 解析）共用这一份。
 */
export type WorkLogFixedRoleCopyLanguage = 'zh-CN' | 'en-US'

export const WORK_LOG_FIXED_ROLE_KEYS = Object.freeze({
  chiefSelfTest: 'workLog.hall.chiefSelfTest',
  chiefDispatch: 'workLog.hall.chiefDispatch',
  chiefOpenGroup: 'workLog.hall.chiefOpenGroup',
  chiefAddMembers: 'workLog.hall.chiefAddMembers',
  chiefFallbackFinish: 'workLog.hall.chiefFallbackFinish',
  chiefSelfTestRoom: 'workLog.hall.chiefSelfTestRoom',
  chiefSelfTestSeconds: 'workLog.hall.chiefSelfTestSeconds',
  chiefTarget: 'workLog.hall.chiefTarget',
  chiefReason: 'workLog.hall.chiefReason',
  channelReply: 'workLog.hall.channelReply',
  channelReplyReason: 'workLog.hall.channelReplyReason',
  channelAction: 'workLog.hall.action.channel-bot'
} as const)

export type WorkLogFixedRoleKey = (typeof WORK_LOG_FIXED_ROLE_KEYS)[keyof typeof WORK_LOG_FIXED_ROLE_KEYS]

type CopyTable = Readonly<Record<WorkLogFixedRoleKey, string>>

const COPY: Readonly<Record<WorkLogFixedRoleCopyLanguage, CopyTable>> = Object.freeze({
  'zh-CN': Object.freeze({
    'workLog.hall.chiefSelfTest': '测试群能力',
    'workLog.hall.chiefDispatch': '小道童 · 派活 · {target}',
    'workLog.hall.chiefOpenGroup': '小道童 · 开群',
    'workLog.hall.chiefAddMembers': '小道童 · 拉人进群',
    'workLog.hall.chiefFallbackFinish': '小道童 · 收尾',
    'workLog.hall.chiefSelfTestRoom': '群',
    'workLog.hall.chiefSelfTestSeconds': '用时',
    'workLog.hall.chiefTarget': '交给',
    'workLog.hall.chiefReason': '原因',
    'workLog.hall.channelReply': '频道应答',
    'workLog.hall.channelReplyReason': '失败原因',
    'workLog.hall.action.channel-bot': '频道应答'
  }),
  'en-US': Object.freeze({
    'workLog.hall.chiefSelfTest': 'Test group capability',
    'workLog.hall.chiefDispatch': 'Xiao Daotong · Dispatch · {target}',
    'workLog.hall.chiefOpenGroup': 'Xiao Daotong · Open group',
    'workLog.hall.chiefAddMembers': 'Xiao Daotong · Add members',
    'workLog.hall.chiefFallbackFinish': 'Xiao Daotong · Wrap up',
    'workLog.hall.chiefSelfTestRoom': 'Group',
    'workLog.hall.chiefSelfTestSeconds': 'Duration',
    'workLog.hall.chiefTarget': 'Target',
    'workLog.hall.chiefReason': 'Reason',
    'workLog.hall.channelReply': 'Channel reply',
    'workLog.hall.channelReplyReason': 'Failure reason',
    'workLog.hall.action.channel-bot': 'Channel reply'
  })
})

const KEY_SET: ReadonlySet<string> = new Set<string>(Object.values(WORK_LOG_FIXED_ROLE_KEYS))

export function isWorkLogFixedRoleKey(key: string): boolean {
  return KEY_SET.has(key)
}

/** 固定角色文案：只认本表里的键；解不出返回 `null`（调用方继续走产品文案端口）。 */
export function resolveWorkLogFixedRoleCopy(
  language: WorkLogFixedRoleCopyLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string | null {
  if (!isWorkLogFixedRoleKey(key)) return null
  const template = COPY[language][key as WorkLogFixedRoleKey]
  if (template === undefined || template === '') return null
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}
