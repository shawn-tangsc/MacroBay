/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const marketWatchActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-rat",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "band",
        "records": "这次判出的档位，与跨资产强弱一起构成「当下是什么状态」",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rat.band"
        ]
      },
      {
        "name": "crossAsset",
        "records": "跨资产相对强弱，逐项 { asset, direction, readingRef }；只放引用，不复制读数",
        "whenMissing": "unavailable"
      },
      {
        "name": "readsState",
        "records": "这一批读数整体的四态；`empty` 与 `unavailable` 各自带原因码，不许合并",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rat.readsState"
        ]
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
    "pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger",
    "pages.intelligence.portal.dashboard.workLog.title.rat.aiAction"
  ],
  "detailRef": [
    "run",
    "snapshot"
  ],
  "explicitlyExcluded": "不记读数原值（在冻结读数集里，复制就是第二份真相）；不记模型原文与提示词（只留 run 指针）。"
}
