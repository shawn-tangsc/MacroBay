/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const sentimentActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-tiger",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "snapshotId",
        "records": "本次运行冻的那份读数集（引用，不复制读数）",
        "whenMissing": "not-applicable"
      },
      {
        "name": "snapshotHash",
        "records": "读数集的内容指纹，用来证「两次读的是不是同一份」",
        "whenMissing": "not-applicable"
      },
      {
        "name": "dataDay",
        "records": "触发所依据的数据日；没有数据日就整个字段不写，不写 null",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.tiger.dataDay"
        ]
      },
      {
        "name": "legs",
        "records": "六路读数各自 { leg, state, reasonCode?, direction?, value?, asOf? }；缺一路不等于那一路看空",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.tiger.legs"
        ]
      },
      {
        "name": "questions",
        "records": "六问各自 { id, status, failureReason? }（answered / empty / failed / skipped）",
        "whenMissing": "unavailable"
      },
      {
        "name": "sections",
        "records": "四段的语义声明 { key, order, mapsTo }；段名不改，老记录照读",
        "whenMissing": "not-applicable"
      },
      {
        "name": "rerunOf",
        "records": "重跑时指向前一次 { runId, reason, snapshotId, snapshotChanged? }；首跑不写",
        "whenMissing": "not-applicable"
      }
    ]
  },
  "writePoints": [
    "W1",
    "W2",
    "W3"
  ],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.tiger.ruleTrigger",
    "pages.intelligence.portal.dashboard.workLog.title.tiger.aiAction"
  ],
  "detailRef": [
    "run",
    "snapshot"
  ],
  "explicitlyExcluded": "不复制读数原值（FearGreedWork 头注：只记读数集里没有的东西）；不把「缺一路」写成「那一路看空」。"
}
