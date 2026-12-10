import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * 「设置 › AI 角色」这一屏的文案（与 `local-mcp/localMcpText.ts` 同一做法：
 * 导航名在 platformText，正文文案留在这屏自己的模块里，不去摊薄公共词表）。
 *
 * 读者读完要能回答两件事：**点是会发生什么**、**旧对话去哪了**。
 */
export type AgentRolesText = {
  title: string
  intro: string
  reset: string
  resetting: string
  resetTitle: string
  /** `{name}` 会被替换成确认框里那个新名字（与真正写进去的逐字相同）。 */
  confirmBody: string
  unknownMessageCount: string
  messageCount: (count: number) => string
  platformGroup: string
  cancel: string
  resetDone: string
  failurePrefix: string
  unknownSessionSize: string
  sessionSize: (bytes: number) => string
  /** 兼容还没升级的主进程：只有一个数时，只能这么念。 */
  pending: (count: number) => string
  /** 变了什么：三段固定说法，由主进程的 changes 决定。 */
  pendingChange: Record<'instructions' | 'capabilities' | 'tools', string>
  /** 一行明细：「祖师爷 · 人设有更新」。 */
  pendingItem: (name: string, changes: readonly string[]) => string
  /** 这一只不在下方角色列表里（祖师爷 / 小道童）：不标，读者会去下面找一只不存在的行。 */
  notInList: string
  apply: string
  applying: string
  applyTitle: string
  applyBody: string
  /** 批量确认给范围：涉及重建时必须写「不可恢复」，只改人设的批不写。 */
  applyScopeWithRebuild: (count: number, rebuild: number) => string
  applyScopeOnlyCopy: (count: number) => string
  /** 角色行第二行：发生过重建才出现；没有旧对话可去，所以不给链接。 */
  rebuiltNotice: string
  applyDone: (created: number, retired: number) => string
  empty: string
  retry: string
  /** 配置读不出来 / 还没建立：两句必须不同（「缺少」与「拿不到」两种状态）。 */
  unavailableUnreadable: string
  unavailableMissing: string
  /** 读不出来时唯一的出路；手机那句也点名这颗按钮，逐字一致。 */
  rebuildConfig: string
  rebuilding: string
  rebuildFailed: string
  /** 对账期间重置不可点的可读原因（灰按钮必须有说明）。 */
  reconcilingNote: string
  reload: string
  failures: Record<string, string>
}

const MB = 1024 * 1024

const zh: AgentRolesText = {
  title: 'AI 角色',
  intro: '重置会删除这只角色的会话，并重新建一只空的；删除后不能恢复。',
  reset: '重置',
  resetting: '重置中…',
  resetTitle: '重置这个角色',
  /** `{name}` = 角色名，`{count}` = 会话里有多少条消息（拿不到时是「条数未知」，不许写 0）。 */
  confirmBody: '将删除「{name}」的会话（{count}），并新建一只同名空会话。这一步不可恢复。',
  /** 会话大小/条数拿不到时的说法：0 与未知不能混。 */
  unknownMessageCount: '条数未知',
  messageCount: (count: number) => `共 ${count} 条消息`,
  /** 一组平台角色（祖师爷 / 小道童）：不在 12 生肖那组里，单独标出来。 */
  platformGroup: '平台角色',
  cancel: '取消',
  resetDone: '已重置：这只角色的会话已删除，并重建了一只空的。',
  failurePrefix: '这次没完成',
  unknownSessionSize: '会话大小未知',
  sessionSize: (bytes) => `历史会话 ${Math.max(1, Math.round(bytes / MB))} MB`,
  pending: (count) => `清单待应用 ${count} 项`,
  pendingChange: {
    instructions: '人设有更新',
    capabilities: '能力有变化',
    tools: '工具清单有变化'
  },
  pendingItem: (name, changes) => `${name} · ${changes.join('、')}`,
  notInList: '不在下方列表',
  apply: '应用',
  applying: '应用中…',
  applyTitle: '应用角色清单',
  applyBody: '会建出缺的角色，并停用清单里已经没有的那些（连同它们的会话记录）。这一步不能撤回。',
  applyScopeWithRebuild: (count, rebuild) => `将更新 ${count} 只角色，其中 ${rebuild} 只会重建会话（不可恢复）。`,
  applyScopeOnlyCopy: (count) => `将更新 ${count} 只角色（只改人设，不会重建会话）。`,
  rebuiltNotice: '上次因能力更新重建过，之前那段对话没有保留',
  applyDone: (created, retired) => `已应用：新建 ${created} 只，停用 ${retired} 只`,
  empty: '这一版还没有可重置的角色',
  retry: '重试',
  unavailableUnreadable: '角色配置读不出来，所有角色都受影响。',
  unavailableMissing: '角色配置还没有建立，所有角色都受影响。',
  rebuildConfig: '重建角色配置',
  rebuilding: '正在重建…',
  rebuildFailed: '没能重建角色配置，请再点一次。',
  reconcilingNote: '正在核对上次的重置，稍等',
  reload: '重新读取',
  failures: {
    'dsh-unavailable': 'AI 引擎还没起来，先打开一次 AI 页再试',
    'shared-writing-missing': '角色的预置文件缺失，重建它之前无法执行',
    'auth-rejected': 'AI 引擎拒绝了这次请求（凭据无效）',
    'unknown-role': '这只角色暂时不支持重置',
    'bot-missing': '这一行对应的角色找不到了',
    'route-unreachable': '连不上 AI 引擎，稍后再试',
    'roster-unreadable': '花名册读不出来',
    /** 重置前先停活那一步失败：不是故障，是有前置没满足（界面设计 2026-12-10 定的句子）。 */
    'stop-works-failed': '这个角色手上还有一件在办，先等它回来再重置。',
    /** 同一个前置的另一种原因（在飞的 ask_bot）：读者要做的动作一样，所以同一句话，不给他分内部码。 */
    'ask-bot-in-flight': '这个角色手上还有一件在办，先等它回来再重置。',
    rename: '改名这一步失败了',
    create: '新建那一步失败了',
    avatar: '头像没写上去（角色本身已重置）'
  }
}

const en: AgentRolesText = {
  title: 'AI roles',
  intro: 'Resetting deletes this role\'s conversation and starts a new empty one. Deletion cannot be undone.',
  reset: 'Reset',
  resetting: 'Resetting…',
  resetTitle: 'Reset this role',
  confirmBody: 'Deletes the conversation of "{name}" ({count}) and creates a new empty one with the same name. This cannot be undone.',
  unknownMessageCount: 'message count unknown',
  messageCount: (count: number) => `${count} message${count === 1 ? '' : 's'}`,
  platformGroup: 'Platform roles',
  cancel: 'Cancel',
  resetDone: 'Reset done: the conversation was deleted and an empty one was created.',
  failurePrefix: 'Not done',
  unknownSessionSize: 'Session size unknown',
  sessionSize: (bytes) => `History ${Math.max(1, Math.round(bytes / MB))} MB`,
  pending: (count) => `${count} change${count === 1 ? '' : 's'} waiting to be applied`,
  pendingChange: {
    instructions: 'instructions updated',
    capabilities: 'capabilities changed',
    tools: 'tool list changed'
  },
  pendingItem: (name, changes) => `${name} · ${changes.join(', ')}`,
  notInList: 'not in the list below',
  apply: 'Apply',
  applying: 'Applying…',
  applyTitle: 'Apply the role list',
  applyBody: 'Creates the missing roles and stops the ones no longer in the list (their sessions go with them). This cannot be undone.',
  applyScopeWithRebuild: (count, rebuild) =>
    `Updates ${count} role${count === 1 ? '' : 's'}; ${rebuild} of them will have its conversation rebuilt (cannot be undone).`,
  applyScopeOnlyCopy: (count) => `Updates ${count} role${count === 1 ? '' : 's'} (instructions only; no conversation is rebuilt).`,
  rebuiltNotice: 'Rebuilt after a capability update; the previous conversation was not kept',
  applyDone: (created, retired) => `Applied: ${created} created, ${retired} stopped`,
  empty: 'No role can be reset in this version',
  retry: 'Retry',
  unavailableUnreadable: 'The role configuration cannot be read; all roles are affected.',
  unavailableMissing: 'The role configuration has not been created yet; all roles are affected.',
  rebuildConfig: 'Rebuild role configuration',
  rebuilding: 'Rebuilding…',
  rebuildFailed: 'The role configuration could not be rebuilt; try again.',
  reconcilingNote: 'Checking the last reset; one moment',
  reload: 'Reload',
  failures: {
    'dsh-unavailable': 'The AI engine is not running yet; open the AI page once and retry',
    'shared-writing-missing': 'The role preset file is missing, so this cannot run until it is rebuilt',
    'auth-rejected': 'The AI engine refused this request (credentials rejected)',
    'unknown-role': 'This role cannot be reset yet',
    'bot-missing': 'The role behind this row could not be found',
    'route-unreachable': 'Cannot reach the AI engine; try again later',
    'roster-unreadable': 'The role list could not be read',
    'stop-works-failed': 'This role still has work in progress; wait for it to finish before resetting.',
    'ask-bot-in-flight': 'This role still has work in progress; wait for it to finish before resetting.',
    rename: 'The rename step failed',
    create: 'The create step failed',
    avatar: 'The avatar was not written (the role itself was reset)'
  }
}

export const agentRolesText: Record<AppLanguage, AgentRolesText> = {
  'zh-CN': zh,
  'en-US': en
}

/** 具名原因 → 读者能照做的一句；认不出的码不冒充知道，回退到「这次没完成」。 */
export function agentRoleFailureText(text: AgentRolesText, kind: string | undefined): string {
  if (kind === undefined) return text.failurePrefix
  return text.failures[kind] ?? text.failurePrefix
}
