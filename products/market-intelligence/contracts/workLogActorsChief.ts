import type { WorkLogActorDeclaration } from './workLog'

/**
 * 小道童（`chief`）的登记：固定角色，不占 12 格。
 * 除旧自测外，记它真实日常动作：派活、开群、拉人进群、兜底收口。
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
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestRoom'],
      },
      {
        name: 'seconds',
        records: '这次动作用时（秒）',
        whenMissing: 'empty',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTestSeconds'],
      },
      {
        name: 'target',
        records: '这次派活交给哪个角色',
        whenMissing: 'empty',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefTarget'],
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
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.hall.chiefReason'],
      }
    ]
  },
  writePoints: [],
  eventKinds: ['work'],
  titleKeys: [
    'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest',
    'pages.intelligence.portal.dashboard.workLog.hall.chiefDispatch',
    'pages.intelligence.portal.dashboard.workLog.hall.chiefOpenGroup',
    'pages.intelligence.portal.dashboard.workLog.hall.chiefAddMembers',
    'pages.intelligence.portal.dashboard.workLog.hall.chiefFallbackFinish'
  ],
  detailRef: [],
  explicitlyExcluded: '不记录群内每一句闲聊、派活/素材正文与群消息原文，只记动作对象、结果、用时与失败原因'
}
