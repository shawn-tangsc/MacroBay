import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
export const snakeActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-snake",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "channels",
        "records": "这一篇发往哪些通道（通道 id 列表）；发往 0 个通道等于这次没发，不写成功行",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.snake.channels"
        ]
      },
      {
        "name": "reviewResult",
        "records": "过审结果（过了 / 没过 + 原因码）；不写没有判据的「大概没问题」",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.snake.reviewResult"
        ]
      },
      {
        "name": "revisions",
        "records": "这一稿改了哪几处，逐条记位置与改法；没改 = 空数组",
        "whenMissing": "empty"
      }
    ]
  },
  "writePoints": [],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.snake.aiAction"
  ],
  "detailRef": [
    "broadcast"
  ],
  "explicitlyExcluded": "不记帖子正文与模型原文（行里只有指针）；不记读者凭据与通道密钥。"
}
