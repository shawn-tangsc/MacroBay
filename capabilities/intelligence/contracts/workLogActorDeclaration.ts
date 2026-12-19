/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const intelligenceActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-monkey",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "itemId",
        "records": "触发这次工作的那条新闻；没有 id 就不写行",
        "whenMissing": "not-applicable"
      },
      {
        "name": "storyKey",
        "records": "归并后的事件键（同一件事的多条新闻共用）；挑不出实体就不写，不许编一个",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.monkey.storyKey"
        ]
      },
      {
        "name": "sourceReadings",
        "records": "六源各自的极性与强度，逐源 { source, polarity, strength, state }；没判不等于中性",
        "whenMissing": "unavailable"
      },
      {
        "name": "strengthTier",
        "records": "这条判到哪一档、够不够 4–5 档；判过才有行，不许拿默认档顶",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.monkey.strengthTier"
        ]
      },
      {
        "name": "recordRef",
        "records": "指回申猴自己的记录库 { table: monkey_news_work, key: runId }",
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
    "pages.intelligence.portal.dashboard.workLog.title.monkey.ruleTrigger",
    "pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction"
  ],
  "detailRef": [
    "run",
    "table-row"
  ],
  "explicitlyExcluded": "不复制成品段落与事实段（在 monkey_news_work 里）；不把「没判」写成「中性」。"
}
