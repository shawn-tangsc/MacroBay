import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { intelligenceAgentRoles } from './roles'

/**
 * 申猴的职责必须写全（用户 2026-12-10：「申猴应该还有定时抓热点的工作，不是只有分析的工作」）。
 *
 * 此前角色描述只有一句「看六源新闻的极性与强度」，热点巡榜这件事**压根没写进它的角色**——
 * 实际跑的是采集作业顺手叫它，不是它自己的工作节奏。于是「定时巡热点」在系统里等于没发生。
 *
 * 两条职责与一条边界，角色描述与技能文档必须同时写着；删掉任何一条就红。
 */
const SKILL_PATH = join(process.cwd(), 'capabilities/intelligence/skills/news-sentiment-analysis/SKILL.md')

describe('申猴的职责（角色 + 技能文档）', () => {
  const role = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'news-sentiment')
  const fetchRole = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'deputy-monkey-fetch')
  const digestRole = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'deputy-monkey-digest')
  const newsARole = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'deputy-monkey-news-a')
  const newsBRole = intelligenceAgentRoles.find(candidate => candidate.zodiacKey === 'deputy-monkey-news-b')
  const skill = readFileSync(SKILL_PATH, 'utf8')

  it('申猴 is duty editor; 白尾/朱尾 are dedicated news authors; 青尾/墨尾 main duties first', () => {
    expect(role).toBeDefined()
    expect(fetchRole).toBeDefined()
    expect(digestRole).toBeDefined()
    expect(newsARole).toBeDefined()
    expect(newsBRole).toBeDefined()
    expect(role!.description).toContain('值班编辑')
    expect(role!.description).toContain('作者池')
    expect(role!.description).not.toContain('定时巡热点')
    expect(fetchRole!.description).toContain('定时巡热点')
    expect(fetchRole!.description).toContain('主责优先')
    expect(fetchRole!.description).not.toContain('会不会影响价格交易')
    expect(digestRole!.description).toContain('博主帖')
    expect(digestRole!.description).toContain('主责优先')
    expect(digestRole!.description).not.toContain('会不会影响价格交易')
    expect(newsARole!.title).toBe('白尾 · 新闻分析')
    expect(newsBRole!.title).toBe('朱尾 · 新闻分析')
    expect(newsARole!.ownerAgentId).toBe('zodiac-monkey')
    expect(newsBRole!.ownerAgentId).toBe('zodiac-monkey')
    // 抓取不归它：这是边界，不是措辞——写反了会让人把采集也塞给它。
    expect(role!.description).toContain('抓取不归它')
  })

  it('tells the skill what to look at when patrolling, and what counts as worth reading', () => {
    expect(skill).toContain('作者池')
    expect(skill).toContain('主责优先')
    expect(skill).toContain('定时巡热点')
    expect(skill).toContain('值得深读')
    for (const field of ['新进榜', '掉榜', '浏览数跃升']) expect(skill, field).toContain(field)
    // 30 分钟一轮是节奏，写死在这里，改节奏必须同时改文档。
    expect(skill).toContain('30 分钟')
  })

  it('keeps "值得发帖" separate from "值得深读"', () => {
    expect(skill).toContain('值得发帖')
    // 两个判据不同：深读看重要性，发帖还要看在上升期且与市场有关。
    expect(skill).toContain('上升期')
  })

  it('S10 role copy: no stale 六源 / local-model judgement wording; local model only translates titles', () => {
    expect(role!.description).not.toContain('六源')
    expect(role!.description).not.toContain('本地模型判')
    expect(role!.description).toContain('本地模型只做中文标题翻译')
    expect(role!.description).toContain('X 长文')
  })
})
