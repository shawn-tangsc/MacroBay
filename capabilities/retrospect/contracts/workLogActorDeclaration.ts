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
    "fields": [
      {
        "name": "connection",
        "records": "这条快照同步属于哪条连接（connectionId + 交易所）",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.horse.connection"
        ]
      },
      {
        "name": "snapshotStatus",
        "records": "这次同步的结果（succeeded / failed / skipped 与快照状态）",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.horse.snapshotStatus"
        ]
      },
      {
        "name": "ledgerStatus",
        "records": "交易同步/对账的结果（succeeded / failed / skipped）",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": ["pages.intelligence.portal.dashboard.workLog.field.horse.ledgerStatus"]
      },
      {
        "name": "reasons",
        "records": "未成功时的原因码列表（闭集），不记正文与凭据",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.horse.reasons"
        ]
      }
    ]
  },
  "writePoints": [
    "W1"
  ],
  "eventKinds": [
    "work"
  ],
  "titleKeys": [
    "pages.intelligence.portal.dashboard.workLog.title.horse.snapshot",
    "pages.intelligence.portal.dashboard.workLog.title.horse.ledger"
  ],
  "detailRef": [
    "snapshot",
    "run"
  ],
  "explicitlyExcluded": "B2 起快照同步写点已落；B3-3a 起交易同步/对账写点已落（均 start → finish/fail/stop skipped）；单笔复盘写点随 B4 补齐。只记连接、结果与原因码，不记正文、凭据与完整外部响应。"
}
