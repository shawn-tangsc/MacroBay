import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ANALYST_SHARED_WRITING_RULES, renderAnalystSharedWritingBlock } from '../../contracts/analystSharedWriting'
import { createProductAgentSeed as createCryptoSeed } from './cryptoMarketAnalyst'
import { createProductAgentSeed as createMacroSeed } from './macroEventAnalyst'
import { createProductAgentSeed as createNewsSeed } from './newsSentimentAnalyst'

/**
 * 共用写规则**只有一份**（#124，用户 2026-11-27 定）。
 *
 * 原来每个分析助手把「三档方向、动作三件套、缺口三态、不写内部话、六块标题」复制进自己的
 * `SKILL.md`，而守卫只比对第一份——新增的两份等于没有守卫，随时可以漂移，且不会有任何用例报错。
 *
 * 现在比的是**全部分析助手**：每条规则必须原样出现在每个助手的 instructions 里，且**任何
 * `SKILL.md` 里都不许再出现一份副本**。以后加第四个模块助手，只要进下面这张表就跑得上。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')

const analysts = [
  { id: 'crypto-market-analyst', create: createCryptoSeed },
  { id: 'macro-event-analyst', create: createMacroSeed },
  { id: 'news-sentiment-analyst', create: createNewsSeed }
] as const

/** 每个助手对应的那几份 skill 文件（都是静态文本，复制过一次就会留下痕迹）。 */
const SKILL_FILES = ['market-analysis', 'macro-event-analysis', 'news-sentiment-analysis'].map((dir) => ({
  dir,
  path: join(SKILLS_DIR, dir, 'SKILL.md')
}))

describe('共用写规则的对齐守卫（全部分析助手）', () => {
  it('ships the rules to every analyst agent, in both languages, verbatim', () => {
    const block = renderAnalystSharedWritingBlock()
    for (const analyst of analysts) {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const instructions = analyst.create([], { language }).agents![0]!.instructions ?? ''
        expect(instructions, `${analyst.id} (${language}) dropped the shared writing rules`).toContain(block)
        // 每条规则都要真的在里面：整段被替换成一个空标题也算「包含」。
        for (const rule of ANALYST_SHARED_WRITING_RULES) expect(instructions).toContain(rule.text)
      }
    }
  })

  it('never tells the model to lay the page out — no folding, no markup, no raw machine times', () => {
    // 用户 2026-12-05 真机：正文里出现了 `<details><summary>`。根因是共用写法把「折叠」写给了模型。
    // 三条判据都不读句子：规则里不许出现「折叠」这个词、不许出现任何 HTML 标签形态；
    // 六块那一条只说「六个小标题、按这个顺序」；内部码与原始时刻由「不写内部话」那一句管住。
    const block = renderAnalystSharedWritingBlock()
    expect(block).not.toContain('折叠')
    expect(block).not.toMatch(/<\/?[a-zA-Z][^<>]*>/u)
    const sixBlocks = ANALYST_SHARED_WRITING_RULES.find((rule) => rule.id === 'six-blocks')!
    expect(sixBlocks.text).toContain('六个小标题按此顺序')
    expect(sixBlocks.text).not.toContain('<')
    const noInternalTalk = ANALYST_SHARED_WRITING_RULES.find((rule) => rule.id === 'no-internal-talk')!
    expect(noInternalTalk.text).toContain('内部原因码')
    expect(noInternalTalk.text).toContain('原始机器时刻')
    // skill 里也不许再写「折叠」：模型读得到的地方说错一次，规则就白改了。
    for (const file of SKILL_FILES) {
      const skill = readFileSync(file.path, 'utf8')
      expect(skill, file.dir).not.toContain('折叠')
    }
  })

  it('keeps the rule ids unique and non-empty', () => {
    const ids = ANALYST_SHARED_WRITING_RULES.map((rule) => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const rule of ANALYST_SHARED_WRITING_RULES) {
      expect(rule.id.trim()).not.toBe('')
      expect(rule.text.trim()).not.toBe('')
    }
  })

  it('leaves no second copy of the rules inside any skill file', () => {
    for (const file of SKILL_FILES) {
      const skill = readFileSync(file.path, 'utf8')
      for (const rule of ANALYST_SHARED_WRITING_RULES) {
        // 规则正文只许住在代码里。skill 里出现它，就是又复制了一份——改代码不会改到它。
        expect(skill, `${file.dir}/SKILL.md still copies "${rule.id}"`).not.toContain(rule.text)
      }
    }
  })

  it('points every skill at the instructions instead of restating them', () => {
    for (const file of SKILL_FILES) {
      const skill = readFileSync(file.path, 'utf8')
      // 两份新 skill 带一句引用；市场分析那份保留自己的五条硬规则声明（另一份契约，未变）。
      const points = skill.includes('见 agent instructions') || skill.includes('shared-analysis-rules')
      expect(points, `${file.dir}/SKILL.md neither references the instructions nor its own shared block`).toBe(true)
    }
  })
})