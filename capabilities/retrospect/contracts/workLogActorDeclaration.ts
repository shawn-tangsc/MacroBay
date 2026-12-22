/**
 * 本能力主代理人的工作记录（殿）声明（C8 按能力归位；产品旧声明已删除）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const retrospectActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-horse",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": []
  },
  "writePoints": [],
  "eventKinds": [],
  "titleKeys": [],
  "detailRef": [],
  "explicitlyExcluded": "B2 入口片已启用（首页节点待命、可打开驾驶舱），但不提前挂写点；B2-C 补快照同步写点，交易同步/对账与单笔复盘写点随 B3/B4 补齐。只记同步、对账与复盘的工作记录，不记正文。"
}
