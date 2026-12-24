import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const BASE = join(process.cwd(), 'products/crypto/desktop/pages/intelligence')

describe('旧抽屉删除后工作台无未用参数与过时注释（2026-12-25）', () => {
  it('MarketAnalysisAgentWorkspace 不再带无人使用的 language 与旧「选中舆情」描述', () => {
    const workspace = readFileSync(join(BASE, 'MarketAnalysisAgentWorkspace.tsx'), 'utf8')
    expect(workspace).not.toContain('language?')
    expect(workspace).not.toContain('language = ')
    expect(workspace).not.toContain('news selection feeds')
    expect(workspace).toContain('NewsSentimentFeature')
  })

  it('布局不再向工作台透传 locale，调用点也不再传', () => {
    const layout = readFileSync(join(BASE, 'MarketAnalysisDashboardLayout.tsx'), 'utf8')
    expect(layout).not.toContain('language={locale')
    const page = readFileSync(join(BASE, 'index.tsx'), 'utf8')
    expect(page).not.toContain('text={text}\n          locale={language}')
  })
})

describe('旧 AI 解读文案已从产品文案表清理（2026-12-25）', () => {
  it('productText.ts 不再引入/保留 mi.aiInterpretation 与 dashboard.newsInterpretationResult', () => {
    const source = readFileSync(join(process.cwd(), 'products/crypto/desktop/shared/i18n/productText.ts'), 'utf8')
    expect(source).not.toContain('aiInterpretationCopy')
    expect(source).not.toContain('analysisNewsInterpretationResultText')
    expect(source).not.toContain('mi: { aiInterpretation')
    expect(source).not.toContain('newsInterpretationResult:')
    expect(source).toContain('newsInterpretationTemplate')
    expect(source).toContain('newsSentiment')
  })

  it('工作台 newsHost 注释不再描述已删的选中舆情形状态', () => {
    const workspace = readFileSync(join(BASE, 'MarketAnalysisAgentWorkspace.tsx'), 'utf8')
    expect(workspace).not.toContain('选中舆情')
  })
})
