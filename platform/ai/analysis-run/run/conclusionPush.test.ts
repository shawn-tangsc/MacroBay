import { describe, expect, it } from 'vitest'

import {
  buildAnalysisConclusionBody,
  buildAnalysisConclusionRequest,
  type ConclusionPushBindings
} from './conclusionPush'

const bindings: ConclusionPushBindings = {
  eventTypeId: 'analysis.conclusion',
  triggerOriginOf: () => ({ category: 'perpetualPosition' }),
  readableNames: {},
  renderedCopy: {
    'zh-CN': { titleByCategory: { perpetualPosition: '永续持仓' }, separator: ' · ', reason: '理由' },
    'en-US': { titleByCategory: { perpetualPosition: 'Perpetual positions' }, separator: ' · ', reason: 'Reason' }
  },
  badges: { unknown: { emoji: '', zodiac: { 'zh-CN': '', 'en-US': '' } } },
  conclusionDirectionTerms: {
    'zh-CN': { bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', mixed: '信号冲突' },
    'en-US': { bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', undecided: 'No call yet', mixed: 'Conflicting signals' }
  }
}

describe('结论推送：没有 direction 时不渲染方向芯片', () => {
  it('正文与请求都不因缺 direction 失败，也不出现「暂不判断」', () => {
    const body = buildAnalysisConclusionBody({
      summary: '别追多，有多单的降杠杆。',
      narrativeSections: ['别追多，有多单的降杠杆。', 'OI 24 小时 +4.8%。', '盯 00:00 UTC 结算。', 'OI 转减就改口。']
    }, bindings)
    expect(body.text).toContain('别追多')
    expect(body.text).not.toContain('暂不判断')

    const request = buildAnalysisConclusionRequest({
      summary: '别追多，有多单的降杠杆。',
      narrativeSections: ['别追多，有多单的降杠杆。'],
      originCategory: 'perpetualPosition',
      originModuleId: 'open-interest',
      triggerKey: 'signal.open-interest.crowd-buildup',
      cutoff: '2026-12-24T00:00:00.000Z',
      occurredAt: '2026-12-24T00:00:00.000Z',
      centerOnly: false
    }, bindings)
    expect(request.rendered?.['zh-CN']?.body).toContain('别追多')
    expect(request.rendered?.['zh-CN']?.body).not.toContain('暂不判断')
  })
})
