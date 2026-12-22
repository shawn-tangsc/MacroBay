/**
 * 本能力主代理人的工作记录（殿）声明（C8 按能力归位；产品旧声明已删除）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const retrospectActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-horse",
  "enabled": false,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": []
  },
  "writePoints": [],
  "eventKinds": [],
  "titleKeys": [],
  "detailRef": [],
  "explicitlyExcluded": "未启用：状态条灰着，不占时间轴、不写行。启用后只记快照同步、交易同步/对账与单笔复盘的工作记录，不记正文；写点随 B2/B4 落地补齐。"
}
