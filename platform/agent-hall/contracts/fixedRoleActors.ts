import { WORK_LOG_FIXED_ROLE_KEYS } from '../../i18n/workLogFixedRoleCopy'
import type { WorkLogActorDeclaration } from './workLog'

/**
 * 通用层固定角色（`chief` / `channel-bot`）的工作记录声明：固定角色不占 12 格，
 * 由平台自动登记，不依赖产品装配期注册。
 */
export const chiefActorDeclaration: WorkLogActorDeclaration = {
  actorKey: 'chief',
  enabled: true,
  payloadSchemaVersion: 1,
  payload: {
    fields: [
      {
        name: 'roomName',
        records: '这次动作涉及的群名',
        whenMissing: 'empty',
        visible: true,
        labelKeys: [WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestRoom]
      },
      {
        name: 'seconds',
        records: '这次动作用时（秒）',
        whenMissing: 'empty',
        visible: true,
        labelKeys: [WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTestSeconds]
      },
      {
        name: 'target',
        records: '这次派活交给哪个角色',
        whenMissing: 'empty',
        visible: true,
        labelKeys: [WORK_LOG_FIXED_ROLE_KEYS.chiefTarget]
      },
      {
        name: 'workflow',
        records: '这次派活用的办理方式名',
        whenMissing: 'empty'
      },
      {
        name: 'reason',
        records: '失败或取消的原因码',
        whenMissing: 'empty',
        visible: true,
        labelKeys: [WORK_LOG_FIXED_ROLE_KEYS.chiefReason]
      }
    ]
  },
  writePoints: [],
  eventKinds: ['work'],
  titleKeys: [
    WORK_LOG_FIXED_ROLE_KEYS.chiefSelfTest,
    WORK_LOG_FIXED_ROLE_KEYS.chiefDispatch,
    WORK_LOG_FIXED_ROLE_KEYS.chiefOpenGroup,
    WORK_LOG_FIXED_ROLE_KEYS.chiefAddMembers,
    WORK_LOG_FIXED_ROLE_KEYS.chiefFallbackFinish
  ],
  detailRef: [],
  explicitlyExcluded: '不记录群内每一句闲聊、派活/素材正文与群消息原文，只记动作对象、结果、用时与失败原因'
}

/**
 * 频道应答固定角色的登记：每次频道入站应答一条工作记录，与 `chief` 一样不占 12 格。
 */
export const channelBotActorDeclaration: WorkLogActorDeclaration = {
  actorKey: 'channel-bot',
  enabled: true,
  payloadSchemaVersion: 1,
  payload: {
    fields: [
      {
        name: 'detail',
        records: '失败/取消时读者可见的那句原因（与回给频道的那句同源）',
        whenMissing: 'empty',
        visible: true,
        labelKeys: [WORK_LOG_FIXED_ROLE_KEYS.channelReplyReason]
      },
      {
        name: 'reason',
        records: '失败/取消的原因码（闭集）',
        whenMissing: 'empty'
      }
    ]
  },
  writePoints: [],
  eventKinds: ['work'],
  titleKeys: [WORK_LOG_FIXED_ROLE_KEYS.channelReply],
  detailRef: [],
  explicitlyExcluded: '不记录频道消息正文、发送人、会话 id 等外部内容；只记一次应答的开始与终态'
}

export const FIXED_ROLE_WORK_LOG_ACTOR_DECLARATIONS: readonly WorkLogActorDeclaration[] = Object.freeze([
  chiefActorDeclaration,
  channelBotActorDeclaration
])
