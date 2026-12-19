/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const briefingActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-rabbit",
  "enabled": true,
  "payloadSchemaVersion": 2,
  "payload": {
    "fields": [
      {
        "name": "edition",
        "records": "日报期号，一份日报的身份；没生成就没有这一次工作",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.edition"
        ]
      },
      {
        "name": "readingsRef",
        "records": "六行读数的引用，逐行 { row, readingRef }；不复制数值",
        "whenMissing": "unavailable"
      },
      {
        "name": "missingBlocks",
        "records": "缺了哪几块，每块带原因码；「确实没有」与「拿不到」用不同码",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.missingBlocks"
        ]
      },
      {
        "name": "newsItems",
        "records": "这一期要闻条数（`news.items.length`）；0 条是「今天确实没有」，不是读不到",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.newsItems"
        ]
      },
      {
        "name": "macroItems",
        "records": "这一期宏观事件条数（`news.macro.length`）；0 条是当天没有高影响事件",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.macroItems"
        ]
      },
      {
        "name": "blocksWithContent",
        "records": "六块叙事里有内容的块数（0–6）；只回答「有没有东西可读」，不判好坏",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.blocksWithContent"
        ]
      },
      {
        "name": "readingsUnavailable",
        "records": "四行读数里「读不到」的条数（state=unavailable）；与「没配」分开",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.readingsUnavailable"
        ]
      },
      {
        "name": "readingsDisabled",
        "records": "四行读数里「读者没配/关掉」的条数（state=source-disabled）；不是读不到",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.readingsDisabled"
        ]
      },
      {
        "name": "fundsRowsWithValue",
        "records": "资金组里有值的行数（0–3）；块数与「资金三行齐不齐」不是一个数",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.rabbit.fundsRowsWithValue"
        ]
      }
    ]
  },
  "writePoints": [
    "W4"
  ],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.rabbit.aiAction"
  ],
  "detailRef": [
    "edition"
  ],
  "explicitlyExcluded": "不复制日报正文（正文在日报库，复制就是第二份真相）；不把「缺块」写成「这一块没有内容」。"
}
