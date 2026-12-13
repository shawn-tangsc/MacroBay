import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * 「设置 › AI 角色」这一屏的文案（与 `local-mcp/localMcpText.ts` 同一做法：
 * 导航名在 platformText，正文文案留在这屏自己的模块里，不去摊薄公共词表）。
 *
 * 2026-12-13 用户下令**删掉重置**：这一屏不再有任何清会话的动作。
 * 它现在只做两件事：显示每个角色与它的历史大小、把清单变更「应用」下去。
 * 清空上下文只剩一条路——应用启动时换新的一段，界面上不提供入口。
 */
export type AgentRolesText = {
  title: string
  intro: string
  platformGroup: string
  cancel: string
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
  /** 对账期间待应用动作不出现的可读原因。 */
  reconcilingNote: string
  reload: string
  failures: Record<string, string>
}

const MB = 1024 * 1024

const zh: AgentRolesText = {
  title: 'AI 角色',
  intro: '这里列出每个角色和它的历史会话大小；清单有变更时会出现「应用」。清空对话不在这里——只有应用启动时才会换新的一段。',
  /** 一组平台角色（祖师爷 / 小道童）：不在 12 生肖那组里，单独标出来。 */
  platformGroup: '平台角色',
  cancel: '取消',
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
  applyDone: (created, retired) => `已应用：新建 ${created} 只，停用 ${retired} 只`,
  empty: '这一版还没有角色',
  retry: '重试',
  unavailableUnreadable: '角色配置读不出来，所有角色都受影响。',
  unavailableMissing: '角色配置还没有建立，所有角色都受影响。',
  rebuildConfig: '重建角色配置',
  rebuilding: '正在重建…',
  rebuildFailed: '没能重建角色配置，请再点一次。',
  reconcilingNote: '正在核对角色配置，稍等',
  reload: '重新读取',
  failures: {
    'dsh-unavailable': 'AI 引擎还没起来，先打开一次 AI 页再试',
    'shared-writing-missing': '角色的预置文件缺失，重建它之前无法执行',
    'auth-rejected': 'AI 引擎拒绝了这次请求（凭据无效）',
    'route-unreachable': '连不上 AI 引擎，稍后再试',
    'roster-unreadable': '花名册读不出来',
    'unknown-role': '这一行对应的角色找不到了',
    'bot-missing': '这一行对应的角色找不到了'
  }
}

const en: AgentRolesText = {
  title: 'AI roles',
  intro: 'Each role and the size of its history; "Apply" appears when the list has changes. Clearing a conversation is not here — a role only starts a new part when the app starts.',
  platformGroup: 'Platform roles',
  cancel: 'Cancel',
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
  applyDone: (created, retired) => `Applied: ${created} created, ${retired} stopped`,
  empty: 'No roles in this version',
  retry: 'Retry',
  unavailableUnreadable: 'The role configuration cannot be read; all roles are affected.',
  unavailableMissing: 'The role configuration has not been created yet; all roles are affected.',
  rebuildConfig: 'Rebuild role configuration',
  rebuilding: 'Rebuilding…',
  rebuildFailed: 'The role configuration could not be rebuilt; try again.',
  reconcilingNote: 'Checking the role configuration; one moment',
  reload: 'Reload',
  failures: {
    'dsh-unavailable': 'The AI engine is not running yet; open the AI page once and retry',
    'shared-writing-missing': 'The role preset file is missing, so this cannot run until it is rebuilt',
    'auth-rejected': 'The AI engine refused this request (credentials rejected)',
    'route-unreachable': 'Cannot reach the AI engine; try again later',
    'roster-unreadable': 'The role list could not be read',
    'unknown-role': 'The role behind this row could not be found',
    'bot-missing': 'The role behind this row could not be found'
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
