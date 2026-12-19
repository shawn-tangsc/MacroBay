/**
 * 本能力主代理人的工作记录（殿）声明（C8：从产品 `contracts/workLogActors.ts` 按能力归位）。
 *
 * 纯数据：payload 字段、写点、事件类型与标题键都随能力走；产品只在装配期统一注册进
 * `@platform/agent-hall`，不再持有总表。
 */
import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

export const derivativesActorDeclaration: WorkLogActorDeclaration = {
  "actorKey": "zodiac-dog",
  "enabled": true,
  "payloadSchemaVersion": 1,
  "payload": {
    "fields": [
      {
        "name": "oiWindow",
        "records": "持仓量这一腿的窗口与覆盖（起止时刻、覆盖了几个窗口点）",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dog.oiWindow"
        ]
      },
      {
        "name": "fundingWindow",
        "records": "资金费率这一腿的窗口与覆盖；两条腿各记各的，不许合成一个「数据够不够」",
        "whenMissing": "unavailable",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dog.fundingWindow"
        ]
      },
      {
        "name": "gaps",
        "records": "这次工作留下的缺口，逐条 { leg, reason, detail? }；没有缺口 = 空数组",
        "whenMissing": "empty",
        "visible": true,
        "labelKeys": [
          "pages.intelligence.portal.dashboard.workLog.field.dog.gaps"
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
    "pages.intelligence.portal.dashboard.workLog.title.dog.ruleTrigger",
    "pages.intelligence.portal.dashboard.workLog.title.dog.aiAction"
  ],
  "detailRef": [
    "snapshot"
  ],
  "explicitlyExcluded": "不复制历史序列（只记窗口与覆盖，序列在读数集里）；不把两条腿的覆盖合成一个结论。"
}
