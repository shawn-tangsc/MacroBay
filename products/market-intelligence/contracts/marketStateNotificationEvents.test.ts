import { describe, expect, it } from 'vitest'

import { marketIntelligenceProductManifest as manifest } from '../product.manifest'
import { marketIntelligenceNotificationCopy } from '../desktop/shared/i18n/text/notifications'
import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS,
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from './notificationEventKeys'
import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS as approvals } from './notificationApprovals'

/**
 * 市场状态的两个通知事件：**声明在、批准行在、两语文案在、键都能解析**。
 *
 * 四件事分开断言，因为它们坏掉的方式不同：声明没了事件发不出去；批准行没了装配期直接拒；
 * 文案缺一条读者收到空行；键解析不出来则整条通知落兜底句。任何一处单看都是绿的。
 *
 * 批准值来自情报模块产品经理 2026-11-30 的签署（腿状态只批中心、换人批中心 + 手机）——
 * 这里只**读**批准文件比对，不另立一份期望值表（那是签署表那份测试的事）。
 */
const EVENTS = [
  {
    id: IDS.marketStateLegStatus,
    variants: ['legGap', 'legFailed', 'legRecovered'],
    approved: ['center'],
    requested: [] as string[]
  },
  {
    id: IDS.marketStateRelativeStrength,
    variants: ['leaderChange', 'btcEth'],
    approved: ['center', 'channel'],
    requested: ['channel']
  }
] as const

describe('market-state notification events', () => {
  it('declares both events with the signed request values', () => {
    for (const event of EVENTS) {
      const declared = (manifest.notificationEvents ?? []).find(candidate => candidate.id === event.id)
      expect(declared, event.id).toBeDefined()
      expect(declared!.category).toBe('reminder')
      expect(declared!.requiresUserAction).toBe(false)
      expect([...declared!.requestedDisruptionLevels]).toEqual([...event.requested])
      expect(declared!.dedupeUnit).toBe('occurrence')
      // `notificationEvent()` 把变体名折成文案键表：这里的键就是声明里的变体名。
      expect(Object.keys(declared!.bodyKeyByVariant ?? {}).sort()).toEqual([...event.variants].sort())
      // 申请 ⊆ 批准：申请了没批等于放行一个读者永远收不到的档。
      for (const level of declared!.requestedDisruptionLevels) expect(event.approved).toContain(level)
    }
  })

  it('keys the dedupe on the scan tick bucket, not a 15-minute wall clock', () => {
    const leg = (manifest.notificationEvents ?? []).find(candidate => candidate.id === IDS.marketStateLegStatus)!
    const rotation = (manifest.notificationEvents ?? []).find(candidate => candidate.id === IDS.marketStateRelativeStrength)!
    // 键形状与判据产出口逐字一致：`腿@拍桶`、`对@拍桶`（a7b842c43：拍桶是 5 分钟网格上的扫描拍）。
    expect(leg.dedupeKeyTemplate).toBe('market-state-leg:{leg}:{bucket}')
    expect(rotation.dedupeKeyTemplate).toBe('relative-strength:{a}-{b}@{bucket}')
    expect(leg.dailyLimit).toBe(8)
    expect(rotation.dailyLimit).toBe(12)
  })

  it('carries the approval row the product manager signed', () => {
    for (const event of EVENTS) {
      const row = approvals[event.id]
      expect(row, event.id).toBeDefined()
      expect([...row!.approvedDisruptionLevels].sort()).toEqual([...event.approved].sort())
      expect(row!.approvedBypassQuietHours).toBe(false)
      // 没有「市场状态整条线」的读者开关，就不许凭空造一个组。
      expect(row!.surfaceGroup).toBeUndefined()
    }
    // 腿状态不发手机：这条是签署里唯一改过的一档，单独钉一次。
    expect(approvals[IDS.marketStateLegStatus]!.approvedDisruptionLevels).not.toContain('channel')
  })

  it('has every copy key in both languages, resolvable through the generated names', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const table = marketIntelligenceNotificationCopy[locale]
      for (const event of EVENTS) {
        const keys = [
          notificationEventTitleKey(event.id),
          notificationEventReasonKey(event.id),
          ...event.variants.map(variant => notificationEventBodyKey(event.id, variant))
        ]
        for (const key of keys) {
          expect(table[key], `${locale}:${key}`).toBeTypeOf('string')
          expect(table[key]!.length).toBeGreaterThan(0)
        }
      }
    }
  })
})
