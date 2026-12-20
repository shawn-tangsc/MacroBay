import { describe, expect, it } from 'vitest'

import {
  analysisConclusionPushBadges, analysisConclusionPushEligible, analysisConclusionPushPolicy
} from '../notifications/analysisConclusionPush'
import { sourceAgentIdOfRun } from '../analysis-runtime/marketRuntimeLine'

/**
 * 辰龙的自动结论要能进推送（2026-12-10 真机核出「18 条结论推送没有一条来自辰龙」）。
 *
 * 这条钉三样：信号键达门槛、署名落 `zodiac-dragon`、标题第一行是「🐉 辰龙 · 宏观研究所」；
 * 手动那条仍不推（口径不变）。
 */
describe('宏观发布信号的结论推送', () => {
  it('is eligible for the two release keys, and never for a manual run', () => {
    for (const key of ['signal.macro-calendar.release-initial', 'signal.macro-calendar.release-review']) {
      expect(analysisConclusionPushEligible({ triggerKey: key }), key).toBe(true)
      // 账本里写的是信号达门槛那两个码（`requestSignalAnalysis`），也必须过。
      expect(analysisConclusionPushEligible({ triggerKey: key, reasonCode: 'signal-medium-triggered' }), key).toBe(true)
      expect(analysisConclusionPushEligible({ triggerKey: key, reasonCode: 'signal-high-triggered' }), key).toBe(true)
    }
    expect(analysisConclusionPushEligible({ triggerKey: 'manual.refresh' })).toBe(false)
  })

  it('names the author as 丑牛, by module when the run has no bot, and by bot when it has one', () => {
    // 2026-12-10：日历发布解读从辰龙移交丑牛（用户 2026-12 定），推送署名与回复落点一起换。
    expect(sourceAgentIdOfRun({ moduleId: 'macro-calendar' })).toBe('zodiac-ox')
    // 有作者 bot 时以 bot 为准（花名册反查）；反查不到才退回模块。
    expect(sourceAgentIdOfRun({ authorBotId: 'session-ox', moduleId: 'macro-calendar' }, () => 'calendarBroadcast')).toBe('calendarBroadcast')
    expect(sourceAgentIdOfRun({ authorBotId: 'session-unknown', moduleId: 'macro-calendar' }, () => undefined)).toBe('zodiac-ox')
  })

  it('renders the first line as the ox badge plus the release category', () => {
    const badge = analysisConclusionPushBadges['macro-calendar']
    const copy = analysisConclusionPushPolicy.renderedCopy['zh-CN']
    const title = `${badge.emoji} ${badge.zodiac['zh-CN']}${copy.separator}${copy.titleByCategory.macroRelease}`
    expect(title).toBe('🐂 丑牛 · 宏观发布')
  })
})
