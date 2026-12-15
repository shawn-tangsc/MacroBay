import { describe, expect, it } from 'vitest'

import { notificationCopy } from '../../i18n/notificationCopy'
import type { NotificationContentByLanguage, NotificationRecord } from '../contracts/notificationContracts'
import { createNotificationCopyPort } from '../contracts/notificationCopyPort'
import type { NotificationDiagnosticsEntry } from '../contracts/notificationDiagnostics'
import { formatPushText } from '../delivery/channelPushPort'
import { createNotificationDelivery } from './notificationRuntimeDelivery'

/**
 * 「这句只用于校验与留档，不上屏」（用户 2026-12-14）。
 *
 * 平台要求成品三段齐（`reason` 空串 → `copy-missing` 整条拒收），而有些生产者写那句理由只是
 * 为了补足形状——自动触发的分析结论不需要告诉读者「你正在等」。生产者用**声明**说「internal」，
 * 平台据此不印它；句子照交、照落库、中心里仍可读。判据是声明，不许比对句子内容。
 *
 * 三段链路，缺一条这个功能就是假的：
 * 1. 落库时声明不丢（`normalizeRendered`）→ 否则重投那次会把它重新印出来；
 * 2. 投递内容带上 `reasonInternal`（`resolveContent`）；
 * 3. 手机正文跳过它（`formatPushText`），而中心那句照旧。
 */
const clock = { now: () => new Date('2026-12-14T12:00:00.000Z'), timeZone: () => 'UTC' }

function renderedWith(kind?: 'internal'): NotificationContentByLanguage {
  return {
    'zh-CN': { title: '🐵 申猴 · 重点舆情', body: '正文一段。', reason: '这条提醒来自你正在等的这次分析。', ...(kind === undefined ? {} : { reasonKind: kind }) },
    'en-US': { title: '🐵 Monkey · Key sentiment', body: 'One paragraph.', reason: 'This alert comes from the run you were waiting for.', ...(kind === undefined ? {} : { reasonKind: kind }) }
  }
}

function record(rendered: NotificationContentByLanguage): NotificationRecord {
  return {
    id: 'record-internal-1',
    owner: 'market-intelligence',
    sourceId: 'market-intelligence.analysis',
    eventTypeId: 'market-intelligence.analysis.conclusion',
    productId: 'market-intelligence',
    delivery: {},
    severity: 'info',
    priority: 'normal',
    channels: ['center', 'channel'],
    state: 'unread',
    actions: [],
    occurrenceCount: 1,
    rendered,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z'
  } as unknown as NotificationRecord
}

function harness() {
  const diagnostics: NotificationDiagnosticsEntry[] = []
  const delivery = createNotificationDelivery({
    clock,
    now: () => '2026-12-14T12:00:00.000Z',
    diagnostics: (entry) => diagnostics.push(entry),
    copy: createNotificationCopyPort({ platform: notificationCopy, products: undefined })
  })
  return { delivery, diagnostics }
}

describe('a reason declared internal is recorded but never printed on the phone', () => {
  it('carries the declaration from the stored record into the delivery content', async () => {
    const { delivery } = harness()
    const content = await delivery.resolveContent(record(renderedWith('internal')), 'zh-CN')
    expect(content.reasonInternal).toBe(true)
    // 句子本身还在：校验、留档、中心里那句「为什么推了」都靠它。
    expect(content.reason).toBe('这条提醒来自你正在等的这次分析。')
    // 手机正文不印它。
    expect(formatPushText(content)).toBe('🐵 申猴 · 重点舆情\n\n正文一段。')
  })

  it('leaves an undeclared reason on the phone, because other lines rely on it', async () => {
    const { delivery } = harness()
    const content = await delivery.resolveContent(record(renderedWith()), 'zh-CN')
    expect(content.reasonInternal).toBeUndefined()
    expect(formatPushText(content)).toContain('这条提醒来自你正在等的这次分析。')
  })
})
