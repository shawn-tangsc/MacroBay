import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { PLATFORM_NOTIFICATION_EVENTS } from '@platform/notifications/contracts/platformNotificationEvents'

import { marketIntelligenceProductNotifications } from '@products/generated/productNotificationCatalogs'

/**
 * 「不要有任何额度」的守卫（用户 2026-12-13，第二次明确）。
 *
 * 通知线曾经有三处按条数挡的声明：频道日额度 `channelDailyLimit`（舆情提醒 10）、
 * 事件日上限 `dailyLimit`（分析失败 4、市场状态 15/12、平台的连续失败与放弃 2）。
 * 现在**一条都不许留**：频次靠去重键（同一条故事/同一条腿/同一条运行各一个键）表达，
 * 不靠配额。平台机制还在（`notificationSubmitQuota`），但生产声明里不许再出现数字——
 * 这条守卫就是让「谁哪天顺手补一个数」当场红。
 *
 * 注意：这不是「机制没了」，而是「声明里不许有」。机制要留着，它的用例还在测它；
 * 真要给某条事件重新加额度，先改这条用例并在群里说清理由。
 */
type CountCapDeclaration = {
  readonly id: string
  readonly dailyLimit?: number
  readonly channelDailyLimit?: number
}

function countCapped(events: readonly CountCapDeclaration[]): Array<{ id: string; field: string; value: number }> {
  return events.flatMap((event) => [
    ...(event.dailyLimit === undefined ? [] : [{ id: event.id, field: 'dailyLimit', value: event.dailyLimit }]),
    ...(event.channelDailyLimit === undefined ? [] : [{ id: event.id, field: 'channelDailyLimit', value: event.channelDailyLimit }])
  ])
}

/** 递归列出目录下的 .ts 源码（跳过测试、node_modules 与生成物）。 */
function sourceFiles(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(directory, entry)
    const stats = statSync(full)
    if (stats.isDirectory()) {
      sourceFiles(full, out)
      continue
    }
    if (!entry.endsWith('.ts') || entry.endsWith('.test.ts')) continue
    out.push(full)
  }
  return out
}

describe('the retired per-day phone cap is gone from the source', () => {
  it('leaves no mention of the identifier in platform or product sources', () => {
    // 扫平台通知目录与情报模块源码：额度那枚字段与它的校验、透传、判定都删掉了（2026-12-13 退役）。
    // 这条守的是「删干净」——留下一个没人读的字段名，下一个人就会以为它还有用。
    const roots = [resolve(process.cwd(), 'platform/notifications'), resolve(process.cwd(), 'products/market-intelligence')]
    const offenders = roots
      .flatMap((root) => sourceFiles(root))
      .filter((file) => readFileSync(file, 'utf8').includes('channelDailyLimit'))
    expect(offenders).toEqual([])
  })
})

describe('the retired per-day limit and its rejection code are gone from the platform', () => {
  it('leaves no production mention of the cap or of its rejection code', () => {
    // 声明字段、装配期校验、提交计划里的判定、拒绝码与折叠原因全部退役（2026-12-13）。
    // 平台目录必须一份不剩：留一个字符串，下一个人就会以为这条还能用。
    const root = resolve(process.cwd(), 'platform/notifications')
    const offenders = sourceFiles(root).flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      return ['dailyLimit', 'daily-limit-reached']
        .filter((token) => text.includes(token))
        .map((token) => `${file} → ${token}`)
    })
    expect(offenders).toEqual([])
  })
})

describe('no notification declaration caps how many can be sent', () => {
  it('keeps every platform declaration free of count caps', () => {
    expect(countCapped(PLATFORM_NOTIFICATION_EVENTS)).toEqual([])
  })

  it('keeps every market-intelligence declaration free of count caps', () => {
    const events = marketIntelligenceProductNotifications.events as readonly CountCapDeclaration[]
    // 空表会让上面那条断言假绿（没有声明当然没有上限），所以先钉住这条产品确实在声明事件。
    expect(events.length).toBeGreaterThan(0)
    expect(countCapped(events)).toEqual([])
  })
})
