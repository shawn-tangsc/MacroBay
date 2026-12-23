import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 2026-12-24 用户定：申猴是金融快讯编辑，管新闻 / 热点 / 博主帖三块；
 * 本地模型只做中文标题翻译；热点与博主帖也要判「会不会影响价格交易」并给辰龙 lead 线索。
 * 技能文档是模型真正读到的口径，这里守住三块与新边界都在、旧的「本地模型先判」不在。
 */
const SKILL = readFileSync(
  join(process.cwd(), 'capabilities/intelligence/skills/news-sentiment-analysis/SKILL.md'),
  'utf8'
)

describe('申猴技能文档 · 三块数据与交接', () => {
  it('covers news, hot topics and blogger posts with one trade-impact question', () => {
    expect(SKILL).toContain('金融快讯编辑')
    expect(SKILL).toContain('新闻（重点舆情）')
    expect(SKILL).toContain('热点追踪')
    expect(SKILL).toContain('博主帖')
    expect(SKILL).toContain('会不会影响价格交易')
    expect(SKILL).toContain('`lead`')
    expect(SKILL).toContain('`event`')
  })

  it('states the confirmation classes and the in-pool instruments', () => {
    for (const word of ['official', 'multi-source', 'rumor']) expect(SKILL, word).toContain(word)
    for (const symbol of ['BTC', 'ETH', 'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'QQQ', 'SPY']) {
      expect(SKILL, symbol).toContain(symbol)
    }
  })

  it('says local models only translate titles — no classification / scoring handed to them', () => {
    expect(SKILL).toContain('只做中文标题翻译')
    expect(SKILL).not.toContain('本地评分模型给的话题重要性')
    expect(SKILL).not.toContain('判据由本地模型先给')
  })

  it('keeps 巳蛇 material supply separate from the 辰龙 lead decision', () => {
    // 用户 2026-12-24：博主帖全量给巳蛇；lead 判定只决定给不给辰龙，不筛掉给巳蛇的一路。
    expect(SKILL).toContain('不筛给巳蛇这一路')
    expect(SKILL).toContain('全量')
    expect(SKILL).toContain('@handle')
    expect(SKILL).toContain('原帖链接')
  })
})
