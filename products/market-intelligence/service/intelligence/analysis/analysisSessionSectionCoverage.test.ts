import { describe, expect, it } from 'vitest'

import { sessionProfileOf } from '../analysis-runtime/analysisSessionProfiles'
import { PROFILE_SECTION_KEYS, dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import type { SessionDialogueOutcome } from '../analysis-runtime/analysisSessionDialogueExecution'

/**
 * 「四段齐全」是**所有分析档的输出契约**（用户 2026-12-07 定：手动/自动都是四段，
 * 结论 / 依据 / 判断 / 操作建议，不许一句话就发布）。
 *
 * 判据只有一处：段名表 `PROFILE_SECTION_KEYS`。这一组守两件事：
 * 1. **每一档都覆盖四段**，且每段的 `from` 非空——新加一档漏一段，这里先红；
 * 2. **记录层按同一张表补具名缺口**——某段拼出来是空的，`dataGaps` 里必须点名那一段，
 *    不许正文写着「缺了」而界面上「没有缺口」。
 */
const SESSION_PROFILES = ['session-open', 'calendar-event', 'market-state', 'fear-greed', 'positioning', 'capital', 'capital-quiet'] as const

const okDialogue = (answers: Record<string, string>): Extract<SessionDialogueOutcome, { kind: 'ok' }> => ({
  kind: 'ok',
  narrative: { previous: '', judgement: '', expectation: '', plan: '' },
  sessionPlan: { suggested: '', avoid: '' },
  answers,
  gaps: [],
  profileId: 'capital'
})

describe('四段齐全：一处判据', () => {
  it('每一档配置都覆盖四段，且每段都指向至少一问', () => {
    for (const id of SESSION_PROFILES) {
      const profile = sessionProfileOf(id)
      const covered = profile.narrative.sections.map(section => section.key)
      // 少一段＝悄悄发布三段分析：这里直接点名缺哪段。
      for (const key of PROFILE_SECTION_KEYS) {
        expect(covered, `${id} 缺「${key}」`).toContain(key)
      }
      /**
       * **report-only 档**（2026-12-14「读者只看报道」，`326e10297`）：market-state 的七问是思考链，
       * 拼给读者的只有收束那一问（`previous` ← `report`），其余三段 `from` 为空是**设计结果**，
       * 档位配了 `quiet`、渲染层对空段是跳过而不是写缺口。所以有 report 的档不要求另三段各指向一问。
       */
      const reportOnly = profile.narrative.sections.some(section => section.from.includes('report'))
      for (const section of profile.narrative.sections) {
        if (reportOnly && section.key !== 'previous') continue
        expect(section.from.length, `${id}:${section.key} 没有对应哪一问`).toBeGreaterThan(0)
      }
    }
  })

  it('某段拼出来是空的：记一条点名那一段的缺口，不留空段', () => {
    // 只有「结论」有答案，其余三段没答也没走缺口分支。
    const record = dialogueRecordOf({ dialogue: okDialogue({ conclusion: '稳定币总量几乎没动。' }), profile: sessionProfileOf('capital-quiet') })
    const gaps = record.value.conclusion.dataGaps
    expect(gaps).toContain('「判断」这一段这次没有内容')
    expect(gaps).toContain('「操作建议」这一段这次没有内容')
    // 有答案的那段不记缺口。
    expect(gaps.join('')).not.toContain('「结论」这一段这次没有内容')
  })
})
