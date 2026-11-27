import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createProductAgentSeed as createMacroSeed, MACRO_EVENT_ANALYST_AGENT_ID } from './macroEventAnalyst'
import { createProductAgentSeed as createNewsSeed, NEWS_SENTIMENT_ANALYST_AGENT_ID } from './newsSentimentAnalyst'

/**
 * 两个内置分析助手（用户 2026-11-27 定）。
 *
 * 四条判据：**建得出来**、**技能名解析得到文件**、**instructions 里没有模板长文**、
 * **技能清单各挂自己那份**。
 *
 * 第三条最容易静默退化：把五段话术/七步推理抄进 instructions 之后，助手照样能跑，但同一套写法
 * 就有了两份，改一份另一份不报错——读者会同时看到两种「标准写法」。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')

const seeds = [
  { name: '宏观事件分析师', id: MACRO_EVENT_ANALYST_AGENT_ID, skillId: 'macro-event-analysis-skill-v1', dir: 'macro-event-analysis', create: createMacroSeed },
  { name: '舆情分析师', id: NEWS_SENTIMENT_ANALYST_AGENT_ID, skillId: 'news-sentiment-analysis-skill-v1', dir: 'news-sentiment-analysis', create: createNewsSeed }
] as const

describe('内置分析助手', () => {
  it('builds both assistants with their own id, name and model fallback', () => {
    for (const entry of seeds) {
      const seed = entry.create([], { language: 'zh-CN' })
      expect(seed.agents!).toHaveLength(1)
      const agent = seed.agents![0]!
      expect(agent.id).toBe(entry.id)
      expect(agent.name).toBe(entry.name)
      expect(agent.description!.length).toBeGreaterThan(0)
      // 没有可用 provider 时不许空着：给一个明确的「未选择模型」，读者下次知道要配什么。
      expect(agent.model).toBe('unconfigured:default-chat-model')
      expect(agent.modelName).toBe('未选择模型')
      // 英文界面下名称也得是英文：两语言各一份，不做运行时翻译。
      expect(entry.create([], { language: 'en-US' }).agents![0]!.name).not.toBe(agent.name)
    }
  })

  it('resolves each skill id to a skill file that exists', () => {
    for (const entry of seeds) {
      expect(entry.skillId).toBe(`${entry.dir}-skill-v1`)
      const file = join(SKILLS_DIR, entry.dir, 'SKILL.md')
      expect(existsSync(file), `missing ${file}`).toBe(true)
      expect(readFileSync(file, 'utf8').trim().length).toBeGreaterThan(0)
    }
  })

  it('keeps the five-paragraph template out of instructions', () => {
    for (const entry of seeds) {
      const instructions = entry.create([], { language: 'zh-CN' }).agents![0]!.instructions ?? ''
      // 一句话：指过去就行。长文里的这些词一个都不许出现在 instructions 里。
      for (const marker of ['五段', '判断前提', '因果链', '数据缺口', '情景与后续关注', '禁令', '正例', '反例']) {
        expect(instructions, `${entry.id} instructions contains ${marker}`).not.toContain(marker)
      }
      // 一句指向 skill：短到不会成为第二份规则。
      expect(instructions.length).toBeLessThan(120)
      expect(instructions).toContain(entry.dir)
    }
  })

  it('mounts each assistant on its own skill, and only that one', () => {
    for (const entry of seeds) {
      const seed = entry.create([], { language: 'zh-CN' })
      expect(seed.agentSkills!.map((skill) => [skill.agentId, skill.skillId])).toEqual([[entry.id, entry.skillId]])
      // 只读产品工具包：分析助手不写库。
      expect(seed.agentProductToolPackages!.map((pack) => [pack.agentId, pack.permissionMode])).toEqual([[entry.id, 'allow-read-only']])
    }
  })
})