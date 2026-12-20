import { describe, expect, it } from 'vitest'

import { crossAssetReadingStoryIds } from '@capabilities/market-watch/browser'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '@products/market-intelligence/catalogs/notificationEventKeys'
import { marketStateRegimeChangedNotificationEvent } from '@capabilities/market-watch/capability.manifest'
import { readingScenarioIds } from '../service/intelligence/signals/marketStateReadingChange'

/**
 * 盘中环境通知的声明（用户 2026-12-13 放行；需求稿 183 / 方案 184）。
 *
 * 四条要守的：id 全仓只有一个写法（带 `-d`）；第二行五个变体与跨资产判读的五个档一一对应
 * （读同一份句子表，不复制）；去重键与信号同形（`<ruleId>:<判读>@<拍桶>`，轻通知与重分析共用）；
 * 不写 `dailyLimit`（本批不加限额）。
 */
const declaration = marketStateRegimeChangedNotificationEvent

describe('market-state.regime-changed 声明', () => {
  it('id 只有一个写法：market-intelligence.market-state.regime-changed', () => {
    expect(declaration.id).toBe('market-intelligence.market-state.regime-changed')
    expect(declaration.id).toBe(MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.marketStateRegimeChanged)
  })

  it('第二行：五个变体与判读的五个档一一对应（同一份句子表）', () => {
    const variants = Object.keys(declaration.bodyKeyByVariant ?? {}).sort()
    expect(variants).toEqual([...crossAssetReadingStoryIds].sort())
    expect([...readingScenarioIds].sort()).toEqual([...crossAssetReadingStoryIds].sort())
  })

  it('去重键与信号同形：<ruleId>:<判读>@<拍桶>', () => {
    const bucket = '2026-12-12T06:15:00.000Z'
    const template = declaration.dedupeKeyTemplate
    expect(template).toBeDefined()
    const filled = (template as string)
      .replace('{ruleId}', 'reading-flip')
      .replace('{reading}', 'risk-off')
      .replace('{bucket}', bucket)
    // 与信号侧 `readingChangeDedupeKey` 的拼法逐字一致（轻通知与重分析共用同一个事件 id）。
    expect(filled).toBe(`reading-flip:risk-off@${bucket}`)
  })

  it('不写每日上限：本批不加限额，缺省＝不限', () => {
    // `dailyLimit` 字段已随额度退役从声明类型删除（平台设置 b233a9e74）：类型上写不出，
    // 声明里也就没有这一位。断言形式改为「声明里不含任何 <…Limit> 尾巴」以外的字段都不许加。
    expect(Object.keys(declaration).some((key) => key.endsWith('Limit'))).toBe(false)
  })
})
