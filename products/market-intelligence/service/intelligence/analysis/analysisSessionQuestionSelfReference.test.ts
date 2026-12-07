import { describe, expect, it } from 'vitest'

import { renderAnalystSharedWritingRules } from '../../../contracts/analystSharedWriting'
import { buildSessionOpenQuestionMessage, calendarEventQuestions, sessionOpenQuestions, type SessionOpenQuestion } from './analysisSessionDialoguePrototype'
import { SESSION_PROFILES } from './analysisSessionProfiles'

/**
 * 模型输入的文案守卫（Chief 2026-12-07）：题面自己在用「这一问」，模型就照着复述，读者看到
 * 「这一问对应的其实是……」。**这是对模型输入的字面守卫，不是对模型输出做词表校验**——
 * 输出仍然只查事实与结构（仓规第 7 条）。
 *
 * 判据：两张题面集合（盘口五问、发布七问）以及各档配置的题面，渲染出去的语言里都不许出现
 * 对提问/流程的自指。
 */
const FORBIDDEN = /这一问|本题|这一题|这一层|this question/iu

const allQuestionCopies = (): readonly Readonly<{ id: string; text: string }>[] => {
  const rows: { id: string; text: string }[] = []
  const push = (questions: readonly SessionOpenQuestion[]): void => {
    for (const question of questions) {
      rows.push({ id: question.id, text: question.zh })
      rows.push({ id: question.id, text: question.en })
    }
  }
  push(sessionOpenQuestions)
  push(calendarEventQuestions)
  for (const profile of Object.values(SESSION_PROFILES)) {
    for (const question of profile.questions) {
      rows.push({ id: `${profile.id}:${question.id}`, text: question.zh })
      rows.push({ id: `${profile.id}:${question.id}`, text: question.en })
    }
  }
  return rows
}

describe('题面不许对读者说「这一问」', () => {
  it('两张题面集合与各档配置里都没有自指（模型输入文案）', () => {
    for (const row of allQuestionCopies()) {
      expect(row.text, row.id).not.toMatch(FORBIDDEN)
    }
  })

  it('拼好的问题消息里也没有自指——模型读到的是「这次」，不是「这一问」', () => {
    for (const question of [...sessionOpenQuestions, ...calendarEventQuestions]) {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const messages = buildSessionOpenQuestionMessage({ question, language })
        for (const message of messages) expect(message.content, `${question.id}:${language}`).not.toMatch(FORBIDDEN)
      }
    }
  })

  it('共用写法里明写了这条禁令（唯一来源，各档同一份）', () => {
    const rules = renderAnalystSharedWritingRules()
    expect(rules).toContain('不写对提问与流程的自指')
    expect(rules).toContain('不叙述取证过程与来源归类')
  })
})
