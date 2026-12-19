import { describe, expect, it } from 'vitest'

import { SIGNAL_SEVERITY_LABELS, signalSeverityLabelOf } from '@capabilities/briefing/browser'

/**
 * 严重度的人话名（2026-12-13）：守三件事——
 * 1. 键**正好**是闭集三档（多一档少一档都红）；
 * 2. 两语各一份，没有「中文有、英文漏」；
 * 3. 认不出的值返回 `undefined`，不回落原码上屏。
 */
describe('signalSeverityLabels：三档人话名', () => {
  it('键集正好是 high/medium/low', () => {
    expect(Object.keys(SIGNAL_SEVERITY_LABELS).sort()).toEqual(['high', 'low', 'medium'])
  })

  it('两语每个值都非空', () => {
    for (const severity of ['high', 'medium', 'low'] as const) {
      expect(signalSeverityLabelOf(severity, 'zh-CN')).toBeTruthy()
      expect(signalSeverityLabelOf(severity, 'en-US')).toBeTruthy()
    }
    expect(signalSeverityLabelOf('high', 'zh-CN')).toBe('高')
    expect(signalSeverityLabelOf('medium', 'en-US')).toBe('Medium')
  })

  it('认不出的值返回 undefined，不回落原码', () => {
    expect(signalSeverityLabelOf('critical', 'zh-CN')).toBeUndefined()
    expect(signalSeverityLabelOf('', 'zh-CN')).toBeUndefined()
    expect(signalSeverityLabelOf(undefined, 'zh-CN')).toBeUndefined()
  })
})
