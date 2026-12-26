import { describe, expect, it } from 'vitest'

import { buildAnalysisTaskMessages } from './analysisTaskMessage'

const facts = [
  { factId: 'fact-b', factRef: 'f2', domain: 'funding', subject: 'BTC', metric: 'open-interest-notional-usd', value: 1, unit: 'USD', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', sourceId: 's', sourceLabel: 's', evidenceRefId: 'ev-b' },
  { factId: 'fact-a', factRef: 'f1', domain: 'funding', subject: 'BTC', metric: 'funding-rate-percent', value: 0.01, unit: 'percent', observedAt: null, asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', sourceId: 's', sourceLabel: 's', evidenceRefId: 'ev-a' }
]
const evidenceRefs = [
  { evidenceRefId: 'ev-a', sourceId: 's', sourceLabel: 's' },
  { evidenceRefId: 'ev-b', sourceId: 's', sourceLabel: 's' }
]

function contentOf(messages: ReturnType<typeof buildAnalysisTaskMessages>): string {
  return messages.map(message => message.content).join('\n')
}

describe('analysisTaskMessage new profiles', () => {
  it('uses the injected outputContract and fact handles, not the old 13-key schema', () => {
    const messages = buildAnalysisTaskMessages({
      task: {
        role: 'scheduledOpen',
        profileId: 'daily-strategy',
        asOf: '2026-12-26T00:00:00.000Z',
        dataCutoff: '2026-12-26T00:00:00.000Z',
        language: 'zh-CN',
        trigger: 'schedule.daily.open'
      },
      facts,
      evidenceRefs,
      outputContract: 'ONLY_STRATEGY_CALL_CONTRACT',
      sections: [{ id: 'guide', text: 'GUIDE_TEXT' }]
    } as never)
    const content = contentOf(messages)
    expect(content).toContain('ONLY_STRATEGY_CALL_CONTRACT')
    expect(content).toContain('GUIDE_TEXT')
    expect(content).toContain('"factRef":"f1"')
    expect(content).toContain('"factRef":"f2"')
    expect(content).toContain('"evidenceRef":"e1"')
    expect(content).not.toContain('sessionPlan')
    expect(content).not.toContain('knownFacts')
  })

  it('renders the meta watchable-readings fact as a top-level input list, not as a citable fact', () => {
    const withMeta = [
      ...facts,
      { factId: 'z-meta', domain: 'meta', subject: 'system', metric: 'watchable-readings', value: JSON.stringify([{ capability: 'sentiment', metric: 'fear-greed-index', subject: 'market', period: '1d' }]), unit: null, observedAt: '2026-12-26T00:00:00.000Z', asOf: '2026-12-26T00:00:00.000Z', freshness: 'fresh', comparability: 'comparable', sourceId: 'market-open', sourceLabel: 'market-open', evidenceRefId: null }
    ]
    const messages = buildAnalysisTaskMessages({
      task: {
        role: 'scheduledOpen',
        profileId: 'daily-strategy',
        asOf: '2026-12-26T00:00:00.000Z',
        language: 'zh-CN',
        trigger: 'schedule.daily.open'
      },
      facts: withMeta,
      evidenceRefs,
      outputContract: 'CONTRACT'
    } as never)
    const content = contentOf(messages)
    expect(content).toContain('"watchableReadings":[{"capability":"sentiment","metric":"fear-greed-index","subject":"market","period":"1d"}]')
    expect(content).not.toContain('"metric":"watchable-readings"')
    expect(content).toContain('"factRef":"f1"')
  })

  it('routes the intraday trigger to the new-profile branch too', () => {
    const messages = buildAnalysisTaskMessages({
      task: {
        role: 'scheduledOpen',
        asOf: '2026-12-26T00:00:00.000Z',
        language: 'zh-CN',
        trigger: 'market-open.intraday-review'
      },
      facts,
      evidenceRefs,
      outputContract: 'INTRADAY_CONTRACT'
    } as never)
    const content = contentOf(messages)
    expect(content).toContain('INTRADAY_CONTRACT')
    expect(content).not.toContain('sessionPlan')
  })
})
