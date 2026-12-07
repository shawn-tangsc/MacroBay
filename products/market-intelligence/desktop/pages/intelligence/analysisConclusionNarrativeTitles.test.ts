import { describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import {
  capitalProfile,
  calendarEventProfile,
  fearGreedProfile,
  marketStateProfile,
  positioningProfile,
  sessionOpenProfile,
  type SessionProfile
} from '../../../service/intelligence/analysis/analysisSessionProfiles'
import { sessionNarrativeTitlesOf, withoutRepeatedLeadingTitle, type SessionNarrativeTitles } from './analysisConclusionNarrativeTitles'

/**
 * 四段小标题按档取（用户 2026-12-07 11:3x：子鼠的卡片上出现了「过去 8 小时」）。
 *
 * 三条反向：
 * ① 子鼠那档的标题里出现盘口措辞（「过去 8 小时」「后面 8 小时预期」「原因」）→ 红；
 * ② 两档共用同一句标题（「操作建议」这类通用段除外）→ 红——那是标题串档，读者会读成结巴；
 * ③ 六档里有一档没有自己的标题（落到盘口那套）→ 红。
 */
const PROFILES: readonly SessionProfile[] = [
  sessionOpenProfile, marketStateProfile, fearGreedProfile, positioningProfile, capitalProfile, calendarEventProfile
]

const SESSION_OPEN_WORDING = ['过去 8 小时', '后面 8 小时预期', '原因'] as const

function titlesOf(profile: SessionProfile | undefined, language: 'zh-CN' | 'en-US'): SessionNarrativeTitles {
  return sessionNarrativeTitlesOf(profile?.narrative.labels, productText[language].pages.intelligence.portal.analysisWorkspace)
}

describe('四段小标题按档取', () => {
  it('gives every profile its own labels instead of falling back to the session open', () => {
    for (const profile of PROFILES) {
      const titles = titlesOf(profile, 'zh-CN')
      const fallback = titlesOf(undefined, 'zh-CN')
      // 盘口那档本来就等于兜底；其余五档不许等于它。
      if (profile.id === 'session-open') {
        expect(titles).toEqual(fallback)
        continue
      }
      expect(titles, `${profile.id} 落回了盘口那套标题`).not.toEqual(fallback)
    }
  })

  it('never puts the session-open wording on another profile', () => {
    for (const profile of PROFILES) {
      if (profile.id === 'session-open') continue
      const titles = titlesOf(profile, 'zh-CN')
      for (const wording of SESSION_OPEN_WORDING) {
        expect([titles.previous, titles.judgement, titles.expectation], `${profile.id} 出现了「${wording}」`).not.toContain(wording)
      }
    }
  })

  /**
   * ②：两档的**四段标题整体相同** = 串档（读者会读到「这一档也是过去 8 小时」）。
   *
   * 逐句比对不做：第三段「背离与接下来」在恐惧贪婪与资金面是同一句话（两档都在讲背离之后看什么），
   * 那句共用是文案本身的意思，不是串档；串档的样子是**整组**一样。
   */
  it('gives every profile a different set of titles', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const seen = new Map<string, string>()
      for (const profile of PROFILES) {
        const titles = titlesOf(profile, language)
        const signature = [titles.previous, titles.judgement, titles.expectation, titles.plan].join('|')
        const owner = seen.get(signature)
        expect(owner, `${language}: ${profile.id} 与 ${owner} 的四段标题完全一样`).toBeUndefined()
        seen.set(signature, profile.id)
      }
    }
  })

  it('keeps the historical fallback for records written before the column existed', () => {
    // 旧记录没有 kind：不猜、不标注，按盘口那套显示（历史不改写）。
    expect(sessionNarrativeTitlesOf(undefined, productText['zh-CN'].pages.intelligence.portal.analysisWorkspace).previous).toBe('过去 8 小时')
  })
})

describe('正文不许把小标题再说一遍', () => {
  it('strips a leading repeat of its own title', () => {
    // 2026-12-07 真机：「谁在一起动 / 谁在一起动只有加密这两条线有读数」。
    expect(withoutRepeatedLeadingTitle('谁在一起动 谁在一起动只有加密这两条线有读数', '谁在一起动'))
      .toBe('谁在一起动只有加密这两条线有读数')
    expect(withoutRepeatedLeadingTitle('共振的结构与来路：这是币内共振', '共振的结构与来路')).toBe('这是币内共振')
  })

  it('leaves text that does not repeat the title alone', () => {
    expect(withoutRepeatedLeadingTitle('BTC 与 ETH 同向，美元走平', '谁在一起动')).toBe('BTC 与 ETH 同向，美元走平')
  })

  it('never turns a section into an empty sentence', () => {
    // 整段就是标题、或剥完只剩标点：保留原文——宁可重复一次，也不留空段。
    expect(withoutRepeatedLeadingTitle('谁在一起动', '谁在一起动')).toBe('谁在一起动')
    expect(withoutRepeatedLeadingTitle('谁在一起动：', '谁在一起动')).toBe('谁在一起动：')
  })
})
