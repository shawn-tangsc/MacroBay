/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const tradingDeskActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-pig",
  "enabled": false,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": []
  },
  "writePoints": [],
  "eventKinds": [],
  "titleKeys": [],
  "detailRef": [],
  "explicitlyExcluded": "整只不记：未启用，状态条灰着；启用前先有记录结构，否则灰就变成「日志里没有行」。"
}
