import { describe, expect, it } from 'vitest'

import type { HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { oxHallDetailOf } from './oxHallDetailModel'

type Item = HallDetailView['items'][number]

function detailOf(item: Partial<Item>, bodyText?: string): HallDetailView {
  const base: Item = {
    seq: 1,
    workKey: '',
    revision: 1,
    actorKey: 'zodiac-ox',
    moduleId: null,
    eventKind: 'work',
    status: 'succeeded',
    titleKey: '',
    titleParams: {},
    occurredAt: '2026-12-24T13:00:00.000Z',
    recordedAt: '2026-12-24T13:00:00.000Z',
    bodyState: 'ok',
    detailRef: {}
  }
  return {
    workKey: item.workKey ?? '',
    items: [{ ...base, ...item }],
    bodyState: 'ok',
    ...(bodyText === undefined ? {} : { body: { text: bodyText } })
  }
}

describe('丑牛殿详情模型', () => {
  it('播报：摘要/期次/发布日进详情，旧 aiAction 行按 detailRef.broadcast 认出', () => {
    const view = oxHallDetailOf(detailOf({
      workKey: 'broadcast:auto:calendar-broadcast:EMU:2026-12-24T14:00:00.000Z:60',
      titleParams: { object: '消费者信心指数', period: '2026-12 期', releasedOn: '12-24 发布' },
      payload: { summary: '1 条 · 还有 57 分钟' },
      detailRef: { broadcast: 'auto:calendar-broadcast:EMU:2026-12-24T14:00:00.000Z:60' }
    }))
    expect(view).toMatchObject({
      kind: 'broadcast',
      conclusion: '1 条 · 还有 57 分钟',
      fields: [
        { key: 'period', labelKey: 'pages.intelligence.portal.dashboard.workLog.hall.oxDetailPeriod', valueText: '2026-12 期' },
        { key: 'releasedOn', labelKey: 'pages.intelligence.portal.dashboard.workLog.hall.oxDetailReleasedOn', valueText: '12-24 发布' }
      ]
    })
    expect(oxHallDetailOf(detailOf({
      workKey: 'run:old', titleKey: 'x.aiAction', detailRef: { broadcast: 'b' }, payload: { detail: '通道拒收' }
    }))).toMatchObject({ kind: 'broadcast', note: '通道拒收' })
  })

  it('网上取证：动作/测度/结果/来源/值翻成读者词，不印内部码', () => {
    const view = oxHallDetailOf(detailOf({
      workKey: 'web-backfill:consensus:US|US.CPI.SA.MOM|2026-11',
      payload: { summary: '网上共识 · 2026-11 期 · 预期 0.2%' },
      detailRef: {
        action: 'consensus', measure: 'consensus', reasonCode: 'not-found',
        domain: 'tradingeconomics.com', value: '0.2%'
      }
    }))
    expect(view).toMatchObject({ kind: 'web-backfill', conclusion: '网上共识 · 2026-11 期 · 预期 0.2%' })
    expect(view?.fields.map((field) => [field.labelKey.split('.').at(-1), field.valueKey?.split('.').at(-1) ?? field.valueText]))
      .toEqual([
        ['oxDetailLookup', 'oxActionConsensus'],
        ['oxDetailMeasure', 'oxMeasureConsensus'],
        ['oxDetailResult', 'oxOutcomeNotFound'],
        ['oxDetailSource', 'tradingeconomics.com'],
        ['oxDetailValue', '0.2%']
      ])
  })

  it('网上取证：calendar-evidence 行从 requestKey 认出动作，过期窗口映射成读者词', () => {
    const view = oxHallDetailOf(detailOf({
      workKey: 'calendar-evidence:consensus|US|US.JOBLESS_CLAIMS_4W_AVERAGE.SA.AVERAGE|2026-12-12',
      payload: { summary: '取证没成 · 已过补值窗口，不再重试' },
      detailRef: { requestKey: 'consensus|US|US.JOBLESS_CLAIMS_4W_AVERAGE.SA.AVERAGE|2026-12-12', reasonCode: 'expired' }
    }))
    expect(view?.fields).toContainEqual(expect.objectContaining({ key: 'action', valueKey: expect.stringContaining('oxActionConsensus') }))
    expect(view?.fields).toContainEqual(expect.objectContaining({ key: 'result', valueKey: expect.stringContaining('oxOutcomeExpired') }))
  })

  it('发布解读：正文按空行分段；没有正文退回默认（undefined）', () => {
    const view = oxHallDetailOf(detailOf({
      workKey: 'interpretation:c838', detailRef: { table: 'mi_macro_calendar_event_interpretation' }
    }, '判断前提\n实际 3.5%。\n\n因果链\n维持不变。'))
    expect(view).toEqual({
      kind: 'interpretation', fields: [],
      paragraphs: ['判断前提\n实际 3.5%。', '因果链\n维持不变。']
    })
    expect(oxHallDetailOf(detailOf({
      workKey: 'interpretation:c838', detailRef: { table: 'mi_macro_calendar_event_interpretation' }
    }))).toBeUndefined()
  })

  it('不认识的记录不接内容，交给殿的默认块', () => {
    expect(oxHallDetailOf(detailOf({ workKey: 'other:1', payload: { summary: 'x' } }))).toBeUndefined()
  })
})
