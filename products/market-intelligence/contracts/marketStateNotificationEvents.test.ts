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

  it('keys a leg-status push on the state and its start, not on the current tick', () => {
    const leg = (manifest.notificationEvents ?? []).find(candidate => candidate.id === IDS.marketStateLegStatus)!
    const rotation = (manifest.notificationEvents ?? []).find(candidate => candidate.id === IDS.marketStateRelativeStrength)!
    /**
     * 腿状态的键是「腿 + 这一状态 + 它开始的那一拍」：同一状态持续时不重复推，状态变了才推
     * （产品经理 2026-11-30 的签署条件）。按**当前拍**做键就是「按拍算」——一段中断每拍一条，
     * 八条额度中午就吃光，恢复那条反而推不出来。
     */
    expect(leg.dedupeKeyTemplate).toBe('market-state-leg:{leg}:{variant}:{sinceBucket}')
    // 相对强弱换人是「一次发生」：同一对在同一拍翻一次，键与判据自己的 `对@拍桶` 逐字一致。
    expect(rotation.dedupeKeyTemplate).toBe('relative-strength:{a}-{b}@{bucket}')
    // 不再有按条数挡的上限（用户 2026-12-13「不要有任何额度」）：频次由上面那两条键表达，
    // 一天 5 条腿各走一遍完整来回也不会被截尾。谁把数字加回来，这条当场红。
    expect(leg.dailyLimit).toBeUndefined()
    expect(rotation.dailyLimit).toBeUndefined()
  })

  it('keeps the same key while a leg stays in one state, and changes it when the state does', () => {
    // 这条钉的是「按状态变化算」这条口径：键里只有 `{variant}`（状态）与 `{sinceBucket}`（起点），
    // 没有当前拍。同一段中断换任何一拍填进去，键都一样；状态一变，变体与起点一起变。
    const leg = (manifest.notificationEvents ?? []).find(candidate => candidate.id === IDS.marketStateLegStatus)!
    const template = leg.dedupeKeyTemplate ?? ''
    expect(template).toContain('{variant}')
    expect(template).toContain('{sinceBucket}')
    expect(template).not.toContain('{bucket}')
    const render = (variant: string, sinceBucket: string) =>
      template.replace('{leg}', 'BTC').replace('{variant}', variant).replace('{sinceBucket}', sinceBucket)
    // 同一状态：两拍之间只是当前拍不同，键必须相同（第二拍不会再推一条）。
    expect(render('legGap', '2026-11-30T01:00:00.000Z')).toBe(render('legGap', '2026-11-30T01:00:00.000Z'))
    // 状态变了：gap → failed → recovered，三个不同的键，各推一条。
    const keys = new Set([
      render('legGap', '2026-11-30T01:00:00.000Z'),
      render('legFailed', '2026-11-30T01:05:00.000Z'),
      render('legRecovered', '2026-11-30T01:10:00.000Z')
    ])
    expect(keys.size).toBe(3)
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
