/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const eventWatchActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-ox",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "scheduledAt",
        "records": "这一场播报的时刻（UTC ISO）；场次读不到就等于这次工作不存在，不写行",
        "whenMissing": "not-applicable"
      },
      {
        "name": "trigger",
        "records": "手动点的还是定时那一拍（`manual` / `auto`），闭集二选一",
        "whenMissing": "not-applicable"
      },
      {
        "name": "slot",
        "records": "播报档位（`24h` / `2h` / `1h` / `10min` / `daytype`）；不认识的档写 `other`",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.ox.slot"
        ]
      },
      {
        "name": "itemCount",
        "records": "这一批列了几项；计数永远有值（含 0），0 是「这批没有可播的」不是「读不到」",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.ox.itemCount"
        ]
      },
      {
        "name": "deliveryState",
        "records": "这一批发出去没有（`delivered` / `failed`）；失败码进 detail_ref_json.failureCode",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.ox.deliveryState"
        ]
      }
    ]
  },
  "writePoints": [
    "W5",
    "W7"
  ],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.ox.aiAction",
    "pages.intelligence.portal.dashboard.workLog.title.ox.calendarBroadcast",
    "pages.intelligence.portal.dashboard.workLog.title.ox.webBackfill",
    "pages.intelligence.portal.dashboard.workLog.title.ox.interpretation",
    "pages.intelligence.portal.dashboard.workLog.title.ox.interpretationNoObject"
  ],
  "detailRef": [
    "broadcast",
    "web-backfill"
  ],
  "explicitlyExcluded": "不复制播报正文与对象名列表（明细表已有）；不把失败行改写成成功行——失败是发生过的事实；上网取证只记「哪条事件、补什么、成没成、从哪个域名」，不复制页面原文（那是审计证据，不在日志里再存一份）。"
}
