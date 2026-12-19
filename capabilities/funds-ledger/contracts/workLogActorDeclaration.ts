/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const fundsLedgerActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-goat",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "recordRef",
        "records": "指回资金面自己的明细行 { table: mi_capital_work_records, key: runId }",
        "whenMissing": "not-applicable"
      },
      {
        "name": "stablecoinDataDay",
        "records": "稳定币腿的数据日（完整 UTC 日）",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.goat.stablecoinDataDay"
        ]
      },
      {
        "name": "etfTradingDay",
        "records": "ETF 腿的数据日（美股交易日）；周末/假期 = 确实没有交易日，不是读不到",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.goat.etfTradingDay"
        ]
      },
      {
        "name": "gapCount",
        "records": "这次工作留下的缺口条数；缺口明细在明细表的 gaps_json，0 = 没有缺口",
        "whenMissing": "not-applicable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.goat.gapCount"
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
    "pages.intelligence.portal.dashboard.workLog.title.goat.ruleTrigger",
    "pages.intelligence.portal.dashboard.workLog.title.goat.aiAction"
  ],
  "detailRef": [
    "run",
    "table-row"
  ],
  "explicitlyExcluded": "不把两条腿的数据日合成一个字段（稳定币是 UTC 日、ETF 是美股交易日）；不复制缺口明细——复制就分叉。"
}
