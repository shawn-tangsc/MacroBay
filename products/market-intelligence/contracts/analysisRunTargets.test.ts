import { describe, expect, it } from 'vitest'

import {
  ANALYSIS_MANUAL_MODULE_IDS,
  ANALYSIS_RUN_TARGET_KEYS,
  analysisRunTargetModuleId,
  isAnalysisManualModuleId,
  type AnalysisRunTargetKey
} from './analysisRunTargets'
import { dshAnalysisRoleForTrigger } from './analysisDshRoles'
import { sessionProfileIdOf } from '../service/intelligence/analysis/analysisSessionProfiles'

/**
 * 「立即分析」的链路下拉（用户 2026-12-07 09:5x）：点立即分析要能选跑哪一档。
 *
 * 三条反向判据（Chief 2026-12-07 10:0x 定的）都在这里钉住：
 * ① 选了寅虎却跑了盘口 → 红（角色与档位配置必须就是寅虎那一套）；
 * ② 默认项（不带模块）行为变了 → 红；
 * ③ 下拉里出现辰龙/申猴 → 红（这两个不能空跑）。
 */
const PROFILE_BY_TARGET: Readonly<Record<AnalysisRunTargetKey, string>> = Object.freeze({
  'market-state': 'market-state',
  'fear-greed': 'fear-greed',
  capital: 'capital',
  'open-interest': 'positioning',
  // 酉鸡是盘口那一档：不带模块，与加下拉之前完全一致。
  scheduledOpen: 'session-open'
})

describe('立即分析的链路下拉', () => {
  it('offers exactly the five chains that can run with nothing bound', () => {
    expect([...ANALYSIS_RUN_TARGET_KEYS]).toEqual([
      'market-state', 'fear-greed', 'capital', 'open-interest', 'scheduledOpen'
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
      expect(isAnalysisManualModuleId(target), target).toBe(true)
    }
    // 宏观页「叫辰龙解读」仍走同一个白名单；没进下拉的模块 id 也不许被顺手放进来。
    expect(isAnalysisManualModuleId('ust-rates')).toBe(true)
    expect(isAnalysisManualModuleId('etf-flows')).toBe(false)
    expect(isAnalysisManualModuleId('funding-rate')).toBe(false)
  })

  /** ①：「选了寅虎却跑了盘口」——角色与档位配置都必须派生出寅虎那一套。 */
  it('runs the chain the reader picked, never the session-open one', () => {
    for (const target of ANALYSIS_RUN_TARGET_KEYS) {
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
})
