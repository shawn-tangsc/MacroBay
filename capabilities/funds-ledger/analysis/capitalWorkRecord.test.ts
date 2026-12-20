import { describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { capitalWorkLogContent } from './capitalWorkLogContent'
import { buildCapitalWorkRecord } from './capitalWorkRecord'

const contextOf = (input: Readonly<{
  moduleId?: string | null
  triggerKey?: string
  facts?: readonly unknown[]
}>): AnalysisWorkRecordContext => ({
  run: {
    id: 'mi-ar-capital-1',
    analysisKind: 'market',
    triggerKey: input.triggerKey ?? 'signal.capital.stablecoin-flow-7d',
    moduleId: input.moduleId === undefined ? 'capital' : input.moduleId,
    queuedAt: '2026-12-20T00:00:00.000Z',
    eventGroupId: 'mi-eg-1'
  } as never,
  now: '2026-12-20T00:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  snapshot: {
    facts: input.facts ?? [
      { metric: 'current-usd', value: 282_000_000_000 },
      { metric: 'change-7d-usd', value: -1_200_000_000 }
    ]
  } as never,
  output: {}
})

describe('funds-ledger base.buildWorkRecord (W2)', () => {
  it('资金面运行：只产内容（actor/workKey/titleKey/titleParams/payload），与内容函数同源', () => {
    const input = contextOf({})
    const record = buildCapitalWorkRecord(input)!
    expect(record).toMatchObject({
      actorKey: 'zodiac-goat',
      workKey: 'run:mi-ar-capital-1',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.goat.aiAction',
      moduleId: 'capital',
      detailRef: { runId: 'mi-ar-capital-1' }
    })
    expect(record.titleParams).toEqual(capitalWorkLogContent({
      triggerKey: 'signal.capital.stablecoin-flow-7d',
      facts: [
        { metric: 'current-usd', value: 282_000_000_000 },
        { metric: 'change-7d-usd', value: -1_200_000_000 }
      ]
    }).titleParams)
    expect(record.payload).toEqual(capitalWorkLogContent({
      triggerKey: 'signal.capital.stablecoin-flow-7d',
      facts: [
        { metric: 'current-usd', value: 282_000_000_000 },
        { metric: 'change-7d-usd', value: -1_200_000_000 }
      ]
    }).payload)
  })

  it('ETF 净流模块与 signal.capital.* 键都认；非本线返回 undefined 不替别人编', () => {
    expect(buildCapitalWorkRecord(contextOf({
      moduleId: 'etf-flows',
      triggerKey: 'signal.etf-flows.etf-flow-anomaly',
      facts: [{ metric: 'etf-net-flow-3d-usd', value: -480_000_000 }]
    }))).toMatchObject({ titleKey: 'pages.intelligence.portal.dashboard.workLog.title.goat.aiAction' })
    expect(buildCapitalWorkRecord(contextOf({
      moduleId: null,
      triggerKey: 'signal.capital.stablecoin-flow-7d'
    }))).toBeDefined()
    expect(buildCapitalWorkRecord(contextOf({
      moduleId: 'fear-greed',
      triggerKey: 'signal.fear-greed.extreme'
    }))).toBeUndefined()
    expect(buildCapitalWorkRecord(contextOf({
      moduleId: 'market-state',
      triggerKey: 'signal.market-state.sharp-move'
    }))).toBeUndefined()
  })

  it('快照事实缺值/非数值写 null，不造数；空事实走内容函数的「这次没读到」分支', () => {
    const record = buildCapitalWorkRecord(contextOf({
      facts: [{ metric: 'current-usd', value: '282B' }]
    }))!
    expect(record.titleParams).toEqual({ object: '资金面读数 · 这次没读到' })
    expect(record.payload).toEqual({ summary: '这次没有读到资金面读数，殿上只留这一条记录。' })
  })
})
