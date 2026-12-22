import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseTreasuryFiscalDataPayload, readTreasuryTgaCloses } from './treasuryFiscalDataParser'

const ENDPOINTS = [
  {
    key: 'US_TGA_BALANCE',
    metricName: 'Treasury General Account Balance',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'usd',
    path: 'v1/accounting/dts/operating_cash_balance',
    fields: ['record_date', 'account_type', 'open_today_bal', 'close_today_bal'],
    filters: ['account_type:eq:Treasury General Account (TGA) Closing Balance'],
    sort: '-record_date',
    pageSize: 400,
    valueField: 'close_today_bal'
  }
] as const

const config = {
  sourceId: 'treasury-fiscal-data',
  sourceName: 'Treasury Fiscal Data',
  sourceGroup: 'macro-regulation',
  adapterType: 'rest-api-poller',
  executionMode: 'polling',
  enabled: true,
  category: 'macro',
  trustLevel: 'high',
  language: 'en',
  collectionPreset: 'balanced',
  desiredRuntimeState: 'polling',
  parserStrategy: 'treasury-fiscal-data-v1',
  noisePolicy: 'balanced',
  scopePolicy: 'all',
  rawArchiveEnabled: true,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: true,
  adapterConfig: { treasuryEndpoints: ENDPOINTS }
} as const

/**
 * 夹具是 2026-12-13 从 Fiscal Data 真实回包存下来的（见文件内的 meta 与 record_date）。
 * 前两份是同一个端点的真实窗口：`close_today_bal` 全是字符串 "null"，收盘值在
 * `open_today_bal`——这不是夹具造的形状，是数据集从 2022-04-18 起的真实形状。
 */
describe('parseTreasuryFiscalDataPayload', () => {
  it('reads the real DTS window: closing value in open_today_bal, converted to USD', () => {
    const drafts = parseTreasuryFiscalDataPayload(loadFixture('treasury-tga-rising-sample.json'), config, 'US_TGA_BALANCE')
    expect(drafts[0]?.metricKey).toBe('US_TGA_BALANCE')
    // 最新一行 2026-12-07 = 885747（百万美元）→ 885,747,000,000 USD。
    expect(drafts[0]?.actual).toBe(885_747_000_000)
    expect(drafts[0]?.previous).toBe(871_712_000_000)
    expect(drafts[0]?.unit).toBe('usd')
    expect(drafts[0]?.period).toBe('2026-12-07')
    expect(drafts[0]?.surpriseDirection).toBe('up')
    expect(drafts[0]?.rawValueJson).toContain('"sourceUnit":"millions-usd"')
    expect(drafts[0]?.rawValueJson).toContain('"proxy":true')
  })

  it('parses a falling TGA balance with down surprise direction', () => {
    const drafts = parseTreasuryFiscalDataPayload(loadFixture('treasury-tga-falling-sample.json'), config, 'US_TGA_BALANCE')
    expect(drafts[0]?.actual).toBe(805_541_000_000)
    expect(drafts[0]?.previous).toBe(823_025_000_000)
    expect(drafts[0]?.surpriseDirection).toBe('down')
  })

  it('keeps the closing rows only, in date order, one per day', () => {
    const closes = readTreasuryTgaCloses(loadFixture('treasury-tga-falling-sample.json'))
    expect(closes.map((row) => row.recordDate)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'])
    expect(closes.at(-1)?.value).toBe(805_541_000_000)
  })

  it('throws on empty filtered result sets (no report returned at all)', () => {
    expect(() =>
      parseTreasuryFiscalDataPayload(loadFixture('treasury-empty-filtered-sample.json'), config, 'US_TGA_BALANCE')
    ).toThrow(/empty filtered result set/)
  })

  it('throws when the report has rows but no TGA closing row: missing, never zero', () => {
    const noClosing = {
      data: [
        { record_date: '2026-12-10', account_type: 'Treasury General Account (TGA) Opening Balance', open_today_bal: '823025', close_today_bal: 'null' },
        { record_date: '2026-12-10', account_type: 'Total TGA Deposits (Table II)', open_today_bal: '301840', close_today_bal: 'null' }
      ],
      meta: { count: 2 }
    }
    expect(() => parseTreasuryFiscalDataPayload(noClosing, config, 'US_TGA_BALANCE'))
      .toThrow(/no TGA closing balance rows/)
  })

  it('drops a closing row whose balance is literally null instead of recording 0', () => {
    const nullBalance = {
      data: [{ record_date: '2026-12-10', account_type: 'Treasury General Account (TGA) Closing Balance', open_today_bal: 'null', close_today_bal: 'null' }],
      meta: { count: 1 }
    }
    expect(readTreasuryTgaCloses(nullBalance)).toEqual([])
    expect(() => parseTreasuryFiscalDataPayload(nullBalance, config, 'US_TGA_BALANCE'))
      .toThrow(/no TGA closing balance rows/)
  })
})

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(path.join(__dirname, '../fixtures', name), 'utf8'))
}
