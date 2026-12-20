import { describe, expect, it } from 'vitest'

import {
  ANALYSIS_MANUAL_MODULE_IDS,
  ANALYSIS_RUN_TARGET_KEYS,
  ANALYSIS_WEEKLY_REGIME_RUN_TARGET,
  analysisRunTargetModuleId,
  isAnalysisManualModuleId,
  isAnalysisManualRunTarget,
  type AnalysisRunTargetKey
} from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'
import { sessionProfileIdForRun, sessionProfileIdOf } from '../service/intelligence/analysis-runtime/analysisSessionProfiles'
import { marketStateWeeklyTriggerKey } from '@capabilities/market-watch'

/**
 * 「立即分析」的链路下拉（用户 2026-12-07 09:5x；2026-12-13 加子鼠周档）：点立即分析要能选跑哪一档。
 *
 * 三条反向判据（Chief 2026-12-07 10:0x 定的）都在这里钉住：
 * ① 选了寅虎却跑了盘口 → 红（角色与档位配置必须就是寅虎那一套）；
 * ② 默认项（不带模块）行为变了 → 红；
 * ③ 下拉里出现辰龙/申猴 → 红（这两个不能空跑）。
 *
 * 周档那一项（Chief 2026-12-13 定）另有两条：
 * ④ 它必须走**周档**那一套题面（`market-state-weekly`），不许落回盘中六问；
 * ⑤ 它带的那枚值只是「运行形状」，不许被当成模块 id（否则别处会把它当模块用）。
 */
const WEEKLY_TRIGGER_KEY = marketStateWeeklyTriggerKey(new Date('2026-12-13T04:00:00.000Z'))

const PROFILE_BY_TARGET: Readonly<Record<AnalysisRunTargetKey, string>> = Object.freeze({
  'market-state': 'market-state',
  'market-state-weekly': 'market-state-weekly',
  'fear-greed': 'fear-greed',
  capital: 'capital',
  'open-interest': 'positioning',
  // 酉鸡是盘口那一档：不带模块，与加下拉之前完全一致。
  scheduledOpen: 'session-open'
})

describe('立即分析的链路下拉', () => {
  it('offers exactly the chains that can run with nothing bound', () => {
    expect([...ANALYSIS_RUN_TARGET_KEYS]).toEqual([
      'market-state', 'market-state-weekly', 'fear-greed', 'capital', 'open-interest', 'scheduledOpen'
    ])
  })

  it('never offers 辰龙 or 申猴: neither can run empty', () => {
    // 辰龙要绑一场具体发布（eventKey + scheduledAt），申猴按新闻条目触发——空跑都没有意义。
    for (const forbidden of ['macro-calendar', 'news-sentiment']) {
      expect(ANALYSIS_RUN_TARGET_KEYS as readonly string[], forbidden).not.toContain(forbidden)
      expect(ANALYSIS_MANUAL_MODULE_IDS as readonly string[], forbidden).not.toContain(forbidden)
    }
  })

  it('keeps the default target byte-identical: 酉鸡 carries no module', () => {
    expect(analysisRunTargetModuleId('scheduledOpen')).toBeUndefined()
    for (const target of ANALYSIS_RUN_TARGET_KEYS) {
      if (target === 'scheduledOpen') continue
      expect(analysisRunTargetModuleId(target), target).toBe(target)
    }
    // 模块档都在模块 id 白名单里；周档那一项只在「运行白名单」里，不是模块 id。
    for (const target of ['market-state', 'fear-greed', 'capital', 'open-interest'] as const) {
      expect(isAnalysisManualModuleId(target), target).toBe(true)
    }
    expect(isAnalysisManualModuleId(ANALYSIS_WEEKLY_REGIME_RUN_TARGET)).toBe(false)
    expect(isAnalysisManualRunTarget(ANALYSIS_WEEKLY_REGIME_RUN_TARGET)).toBe(true)
    // 宏观页「叫辰龙解读」仍走同一个白名单；没进下拉的模块 id 也不许被顺手放进来。
    expect(isAnalysisManualModuleId('ust-rates')).toBe(true)
    expect(isAnalysisManualModuleId('etf-flows')).toBe(false)
    expect(isAnalysisManualModuleId('funding-rate')).toBe(false)
  })

  /** ①：「选了寅虎却跑了盘口」——角色与档位配置都必须派生出寅虎那一套。 */
  it('runs the chain the reader picked, never the session-open one', () => {
    for (const target of ANALYSIS_RUN_TARGET_KEYS) {
      if (target === ANALYSIS_WEEKLY_REGIME_RUN_TARGET) continue
      const moduleId = analysisRunTargetModuleId(target)
      const role = dshAnalysisRoleForTrigger('manual.refresh', moduleId ?? null)
      expect(role, target).toBeDefined()
      expect(role!.zodiacKey, target).toBe(target)
      const profileId = sessionProfileIdOf(role!.zodiacKey)
      expect(profileId, target).toBe(PROFILE_BY_TARGET[target])
      if (target !== 'scheduledOpen') {
        // 反向那句：模块档绝不许落到盘口那一套问题上。
        expect(profileId, target).not.toBe('session-open')
      }
    }
  })

  /**
   * ④ 周档那一项：它的触发键是本周的周档键、模块仍是 `market-state`，档位是**周档题面**。
   * 把触发键改回 `manual.refresh`（也就是落回盘中那条路）→ 档位变成 `market-state`，这条红。
   */
  it('routes the weekly row to the weekly profile, never back to the intraday one', () => {
    // 与定时周档逐字同一组入参（键 / 模块）：手动与定时必须落在同一套题面上。
    const role = dshAnalysisRoleForTrigger(WEEKLY_TRIGGER_KEY, 'market-state')
    expect(role?.zodiacKey).toBe('market-state')
    expect(sessionProfileIdForRun({ triggerKey: WEEKLY_TRIGGER_KEY, zodiacKey: 'market-state' })).toBe('market-state-weekly')
    // 反向：同一只子鼠换回手动键，就只可能是盘中那份（题面随触发键走，不随生肖走）。
    expect(sessionProfileIdForRun({ triggerKey: 'manual.refresh', zodiacKey: 'market-state' })).toBe('market-state')
    // 周档那一枚运行形状**认得不出**作者：它不是模块 id，谁把它当模块用都会落成「来源未知」。
    expect(dshAnalysisRoleForTrigger('manual.refresh', ANALYSIS_WEEKLY_REGIME_RUN_TARGET)).toBeUndefined()
  })
})
