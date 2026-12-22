import { describe, expect, it } from 'vitest'

import {
  AVAILABILITY_VALUES,
  CONNECTION_FAILURE_CODES,
  CONNECTION_STATUS_VALUES,
  EXCHANGE_LIST_CATEGORY_VALUES,
  INCOME_ASSIGNMENT_STATUS_VALUES,
  PERMISSION_ITEM_STATUS_VALUES,
  PORTFOLIO_AVAILABILITY_VALUES,
  REASON_CODES,
  RECONSTRUCTION_STATUS_VALUES,
  RELIABILITY_VALUES,
  REVIEW_COMPLETENESS_VALUES,
  REVIEW_FAILURE_CODES,
  REVIEW_FRESHNESS_VALUES,
  REVIEW_STATE_VALUES,
  REVIEW_STATUS_VALUES,
  STREAM_STATUS_VALUES,
  SYNC_POLICY_VALUES,
  SYNC_STATUS_VALUES,
  TOTAL_AVAILABILITY_VALUES,
  TRADE_STATUS_VALUES
} from './states'

/**
 * 闭集契约守卫（技术设计 §4.1）：状态与原因码只能来自这份表。
 * 改名、加值、删值都要在这里显式改一次，防止读侧/文案各写一套自由文本。
 */
describe('retrospect 闭集状态与原因码', () => {
  it('状态闭集逐项对齐技术设计 §4.1', () => {
    expect(CONNECTION_STATUS_VALUES).toEqual(['not-configured', 'disabled', 'testing', 'ready', 'failed'])
    expect(CONNECTION_FAILURE_CODES).toEqual([
      'invalid-credentials', 'permission-insufficient', 'ip-not-allowlisted',
      'network-error', 'exchange-unavailable', 'rate-limited', 'unknown'
    ])
    expect(PERMISSION_ITEM_STATUS_VALUES).toEqual(['available', 'missing-permission', 'check-failed', 'unchecked'])
    expect(SYNC_STATUS_VALUES).toEqual(['disabled', 'idle', 'syncing', 'healthy', 'degraded', 'blocked'])
    expect(STREAM_STATUS_VALUES).toEqual(['disabled', 'connecting', 'live', 'reconnecting', 'blocked'])
    expect(AVAILABILITY_VALUES).toEqual(['available', 'missing', 'unavailable', 'not-applicable'])
    expect(PORTFOLIO_AVAILABILITY_VALUES).toEqual(['never-synced', 'syncing', 'fresh', 'stale', 'partial', 'unavailable'])
    expect(TOTAL_AVAILABILITY_VALUES).toEqual(['complete', 'partial', 'unavailable'])
    expect(TRADE_STATUS_VALUES).toEqual(['open', 'closed', 'needs-review'])
    expect(RECONSTRUCTION_STATUS_VALUES).toEqual(['ok', 'needs-review'])
    expect(RELIABILITY_VALUES).toEqual(['confirmed', 'estimated', 'incomplete', 'needs-review'])
    expect(INCOME_ASSIGNMENT_STATUS_VALUES).toEqual(['assigned', 'unassigned'])
    expect(REVIEW_STATUS_VALUES).toEqual(['running', 'succeeded', 'failed'])
    expect(REVIEW_FRESHNESS_VALUES).toEqual(['current', 'stale'])
    expect(REVIEW_COMPLETENESS_VALUES).toEqual(['complete', 'partial', 'unknown'])
    expect(REVIEW_STATE_VALUES).toEqual(['concluded', 'partial', 'needs-review', 'unavailable'])
    expect(EXCHANGE_LIST_CATEGORY_VALUES).toEqual(['implemented', 'pending'])
    expect(SYNC_POLICY_VALUES).toEqual(['manual', 'balanced', 'realtime'])
    expect(REVIEW_FAILURE_CODES).toEqual(['model-failed', 'shape-invalid', 'cancelled'])
  })

  it('原因码闭集无重复，且包含技术设计与午马设计稿点名的码', () => {
    expect(new Set(REASON_CODES).size).toBe(REASON_CODES.length)
    for (const code of [
      'no-connection', 'not-enabled', 'invalid-credentials', 'permission-insufficient',
      'ip-not-allowlisted', 'not-yet-synced', 'sync-in-progress', 'stale-snapshot',
      'partial-accounts', 'stream-disconnected', 'rate-limited', 'network-error',
      'exchange-unavailable', 'history-window-truncated', 'instrument-metadata-unavailable',
      'unsupported-income-type', 'no-matching-trade', 'multiple-candidates',
      'realized-pnl-divergence', 'missing-execution', 'unassigned-income', 'missing-field',
      'source-unreadable', 'unpriced-asset', 'unsupported-market', 'wallet-unavailable',
      'review-input-changed', 'model-failed', 'review-freshness',
      'exchange-not-implemented', 'connection-limit-reached', 'secret-vault-unavailable',
      'no-open-lifecycle', 'multiple-candidate-trades', 'no-reducing-execution-match',
      'multiple-reducing-event-matches', 'write-permission-detected'
      , 'mixed-settlement-unit'
    ]) {
      expect(REASON_CODES, `原因码缺 ${code}`).toContain(code)
    }
  })
})
