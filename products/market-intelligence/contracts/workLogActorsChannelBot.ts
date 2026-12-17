import type { WorkLogActorDeclaration } from './workLog'

/**
 * 祖师爷（`channel-bot`）的登记（2026-12-18）：每次频道入站应答一条工作记录。
 * 与 chief 一样单独一份、不占 12 格；抽出来是因为 workLogActors.ts 到 500 行门禁。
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
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.channelReplyReason']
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
  titleKeys: ['pages.intelligence.portal.dashboard.workLog.hall.channelReply'],
  detailRef: [],
  explicitlyExcluded: '不记录频道消息正文、发送人、会话 id 等外部内容；只记一次应答的开始与终态'
}
