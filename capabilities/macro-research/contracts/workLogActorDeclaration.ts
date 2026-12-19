/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const macroResearchActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-dragon",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "releaseKey",
        "records": "这场发布在日历里的身份（场次键）；找不到场次等于这次动作不成立，不写行",
        "whenMissing": "not-applicable"
      },
      {
        "name": "actual",
        "records": "实际值（原值，不做二次换算）",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dragon.actual"
        ]
      },
      {
        "name": "forecast",
        "records": "市场预期值",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dragon.forecast"
        ]
      },
      {
        "name": "previous",
        "records": "前值",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dragon.previous"
        ]
      },
      {
        "name": "surpriseRef",
        "records": "超没超预期的判定引用（判定在日历线，日志只抄引用，不重算）",
        "whenMissing": "not-applicable"
      },
      {
        "name": "sourceId",
        "records": "这组数值来自哪个源（官方 / provider）；不许拿 provider 值顶官方值",
        "whenMissing": "unavailable"
      }
    ]
  },
  "writePoints": [
    "W2",
    "W3"
  ],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.dragon.aiAction"
  ],
  "detailRef": [
    "snapshot",
    "table-row"
  ],
  "explicitlyExcluded": "不代替日历判超预期（判定归日历线，这里只抄引用）；不把 provider 值写成官方值。"
}
