import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { renderAnalystSharedWritingRules } from '@capabilities/briefing/browser'
import { buildSessionQuestionMessage } from '@platform/ai/analysis-run/prompt/sessionDialogueMessages'
import { calendarEventQuestions } from '@capabilities/event-watch/browser'
import type { SessionOpenQuestion } from '@capabilities/shared-contracts'
import { sessionOpenQuestions } from '@capabilities/market-open'
import { SESSION_PROFILES } from '../catalogs/agentRoleCatalog'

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
        const messages = buildSessionQuestionMessage({ question, language })
        for (const message of messages) expect(message.content, `${question.id}:${language}`).not.toMatch(FORBIDDEN)
      }
    }
  })

  it('渲染契约里明写了这条禁令（唯一来源，各档同一份）', () => {
    // 2026-12-09：这段从「共用写规则」收成「渲染契约」，分析方式归各角色 skill；
    // 「不写对提问与流程的自指」属**读者看不懂**那类红线，仍留在这里（不是文风规定）。
    const rules = renderAnalystSharedWritingRules()
    expect(rules).toContain('不写对提问与流程的自指')
    expect(rules).toContain('不叙述取证过程与来源归类')
  })
})

/**
 * 拼装出来的提示片段与缺口句（2026-12-07 真机：正文里冒「这一问」）：这两处不在题面常量里，
 * 而是运行时代码里拼的，所以按**源码里非注释行**扫一遍——注释里留词没关系，发给模型的字符串不行。
 */
describe('运行时代码拼出来的句子也不许自指', () => {
  const sourceOf = (name: string): string =>
    readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
      .split('\n')
      .filter(line => !/^\s*(\*|\/\*|\/\/)/u.test(line))
      .join('\n')

  it('dialogue run and record never emit 「这一问」 in code, only in comments', () => {
    for (const file of ['../../../platform/ai/analysis-run/run/sessionDialogueRun.ts', '../catalogs/analysisSessionDialogueRecord.ts']) {
      expect(sourceOf(file), file).not.toMatch(/这一问/u)
    }
  })
})

/**
 * 技能文档里不许再出现「把指标罗列一遍」式的写法要求（用户 2026-12-07：正文一条条念指标）。
 * 这是**我们自己的文案**守卫，不是对模型输出做词表校验。
 */
describe('技能文档不许要求罗列指标', () => {
  const skill = readFileSync(new URL('../../../capabilities/macro-research/skills/macro-event-analysis/SKILL.md', import.meta.url), 'utf8')

  it('does not ask for a metric-by-metric listing any more', () => {
    for (const banned of ['对比预期与前值', '五段顺序']) {
      expect(skill, banned).not.toContain(banned)
    }
    // 四段口径在技能里真的写着（反过来也要有：改了标题没同步技能同样不对）。
    for (const heading of ['这场发布', '关键变量', '传导与定价', '情景与动作']) {
      expect(skill, heading).toContain(heading)
    }
    // 「这场发布」最多两句这条死规定也必须在。
    expect(skill).toContain('最多两句')
  })
})
