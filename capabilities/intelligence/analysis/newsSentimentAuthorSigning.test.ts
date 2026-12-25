import { describe, expect, it } from 'vitest'

import { buildNewsSentimentPrompt } from './newsSentimentBase'

function promptOf(run: Record<string, unknown>): ReturnType<typeof buildNewsSentimentPrompt> {
  return buildNewsSentimentPrompt({
    run: { id: 'run-1', analysisKind: 'news', moduleId: 'news-sentiment', triggerKey: 'signal.news-sentiment.strong-story', ...run },
    getLanguage: async () => 'zh-CN'
  } as never)
}

describe('新闻分析提示词署名按实际作者', () => {
  it('bound 白尾/朱尾 writes their own signing role; old run without binding keeps 申猴', async () => {
    const white = await promptOf({ assignedAuthorAgentId: 'zodiac-monkey-news-a' })
    expect(white.sections.find((section) => section.id === 'profile')?.text).toContain('署名角色：zodiac-monkey-news-a（白尾 · 新闻分析）')
    const zhu = await promptOf({ assignedAuthorAgentId: 'zodiac-monkey-news-b' })
    expect(zhu.sections.find((section) => section.id === 'profile')?.text).toContain('署名角色：zodiac-monkey-news-b（朱尾 · 新闻分析）')
    const legacy = await promptOf({})
    expect(legacy.sections.find((section) => section.id === 'profile')?.text).toContain('署名角色：zodiac-monkey（申猴 · 情报黑市）')
    const backfilled = await promptOf({ assignedAuthorAgentId: 'zodiac-monkey' })
    expect(backfilled.sections.find((section) => section.id === 'profile')?.text).toContain('署名角色：zodiac-monkey（申猴 · 情报黑市）')
    await expect(promptOf({ assignedAuthorAgentId: null })).rejects.toThrow('analysis-author-not-registered')
  })
})
