import { describe, expect, it } from 'vitest'

import { renderAnalysisProfileSection } from './profileSection'

describe('platform analysis profile section', () => {
  it('renders the selected profile text in its own section', () => {
    const text = renderAnalysisProfileSection({ id: 'session-open', text: '先看盘口。' })
    expect(text).toContain('本次导读（session-open）')
    expect(text).toContain('先看盘口。')
    expect(text).toContain('**第一句要短**')
  })

  it('fails closed when the profile or its text is empty', () => {
    expect(() => renderAnalysisProfileSection({ id: ' ', text: '正文' })).toThrow('analysis-profile-text-missing')
    expect(() => renderAnalysisProfileSection({ id: 'profile', text: '  ' })).toThrow('analysis-profile-text-missing')
  })
})
