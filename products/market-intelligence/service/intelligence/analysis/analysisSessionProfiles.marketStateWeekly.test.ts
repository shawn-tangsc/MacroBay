import { describe, expect, it } from 'vitest'

import { MARKET_STATE_WEEKLY_QUESTIONS } from './analysisSessionMarketStateWeeklyQuestions'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'

/**
 * 周档读数的清单（2026-12-14 真机 `mi-ar-3dede523`）。
 *
 * 那一份结论写着「过去三天只有加密的两条腿有数据」——可宏观那份快照里美元 7 天、
 * 黄金 24 小时与 7 天的变化都算好了，只是（① 没有词表名字 ② 周档这一问没列它们）
 * 模型一条都没拿到。这里把「外部腿的多日读数必须进这一档」钉住：删掉一条就红。
 */
describe('market-state weekly profile readings', () => {
  const question = (id: string) => marketStateWeeklyProfile.questions.find(candidate => candidate.id === id)!

  it('asks for the external legs\' multi-day windows, not only the crypto ones', () => {
    // 三个带读数的问都要能看见外部腿的多日变化：少一条，环境就只能拿加密两条腿凑。
    for (const id of ['conclusion', 'reasoning', 'expectation']) {
      expect(question(id).metrics, id).toEqual(expect.arrayContaining([
        'price-return-3d', 'dollar-index-return-7d', 'gold-return-24h', 'gold-return-7d'
      ]))
    }
  })

  it('keeps the chip from contradicting a "判不出" environment', () => {
    // 代码不改写芯片（用户 2026-12-09），所以这条一致性只能在题面写清：芯片归模型自己给。
    const answers = MARKET_STATE_WEEKLY_QUESTIONS.find(entry => entry.id === 'chip')!
    expect(answers.zh).toContain('你已经写了「判不出」')
    expect(answers.zh).toContain('必须是「暂不判断」')
    expect(answers.en).toContain('must be 暂不判断')
  })

  it('writes the readings this run did not get into dataGaps, not into an empty array', () => {
    // 2026-12-14 真机 `mi-ar-3dede523`：正文写「纳指、黄金、美元三条腿没有三天读数」，
    // 结构化缺口却是 `[]`——界面上「缺口」那一栏写着「没有缺口」，与正文相反。
    const record = dialogueRecordOf({
      profile: marketStateWeeklyProfile,
      dialogue: {
        kind: 'ok',
        narrative: { previous: '判不出——外部腿没有覆盖过去三天的读数。', judgement: '依据一。依据二。依据三。', expectation: '美元 7 天由正转负即作废。', plan: '建议：停手。' },
        sessionPlan: { suggested: '停手', avoid: '不做' },
        answers: { conclusion: '判不出。', reasoning: '依据。', expectation: '作废条件。', action: '建议：停手。', chip: '方向：暂不判断' },
        gaps: [],
        missingReadings: ['黄金 7 天变化', '黄金 24 小时变化', '美元指数 7 天变化'],
        profileId: 'market-state-weekly'
      }
    })
    const gaps = record.value.conclusion.dataGaps
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toContain('黄金 7 天变化')
    expect(gaps[0]).toContain('美元指数 7 天变化')
    // 只点名读数：不转述模型的说法，也不把内部原因码漏进来。
    expect(gaps[0]).not.toContain('slice-empty')
  })
})
