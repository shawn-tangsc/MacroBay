import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * intelligence 临时件到期清单的棘轮（B4/A9 收尾）。
 *
 * 判据：
 * 1. 本地消费的产品转发壳已删（11 个）；
 * 2. 共享装配/产品读模型消费的壳仍存在且指向能力入口（5 个，到期随共享装配收口删除）；
 * 3. 真实实现已归能力包，产品旧路径只留薄壳/薄装配；
 * 4. 产品剩余适配器与阻塞项（newsSentimentPortAdapters）明确留产品；README 登记齐。
 */
const ROOT = join(import.meta.dirname, '../..')
const read = (relative: string): string => readFileSync(join(ROOT, relative), 'utf8')

const DELETED_SHELLS = [
  'products/market-intelligence/desktop/pages/intelligence/zodiacHall/newsAnalysisDetail/NewsAnalysisDetailContent.tsx',
  'products/market-intelligence/desktop/pages/intelligence/zodiacHall/newsAnalysisDetail/NewsAnalysisDetailSlot.tsx',
  'products/market-intelligence/desktop/pages/intelligence/zodiacHall/newsAnalysisDetail/NewsAnalysisScoringBlock.tsx',
  'products/market-intelligence/desktop/pages/intelligence/zodiacHall/tokenCount.ts',
  'products/market-intelligence/desktop/shared/ipc/newsInterpretationClient.ts',
  'products/market-intelligence/desktop/shared/ipc/newsSentimentClient.ts',
  'products/market-intelligence/desktop/shared/i18n/newsInterpretationResultCopy.ts',
  'products/market-intelligence/desktop/shared/i18n/text/analysisTimelineFailureReasons.ts',
  'products/market-intelligence/service/intelligence/askbot/newsWorkflow.ts',
  'products/market-intelligence/service/intelligence/monkey-work/monkeyNewsWorkStore.ts',
  'products/market-intelligence/service/intelligence/jobs/newsInterpretationPreparationPorts.ts'
] as const

const SHARED_SHELLS = [
  'products/market-intelligence/service/intelligence/jobs/newsInterpretationGroupEnsurer.ts',
  'products/market-intelligence/service/intelligence/public-query/sentimentFactProjection.ts',
  'products/market-intelligence/desktop/shared/i18n/text/pages/analysisNewsInterpretationResult.ts'
] as const

const CAPABILITY_IMPLEMENTATIONS = [
  'capabilities/intelligence/news-sentiment/newsSentimentQuery.ts',
  'capabilities/intelligence/news-sentiment/newsSentimentScoringService.ts',
  'capabilities/intelligence/news-sentiment/newsSentimentServices.ts',
  'capabilities/intelligence/news-sentiment/postNewsReadPort.ts',
  'capabilities/intelligence/store/monkeyNewsWorkStore.ts',
  'capabilities/intelligence/askbot/newsWorkflow.ts'
] as const

const PRODUCT_THIN_PATHS = [
  'products/market-intelligence/service/intelligence/news-sentiment/newsSentimentQuery.ts',
  'products/market-intelligence/service/intelligence/news-sentiment/newsSentimentScoringService.ts',
  'products/market-intelligence/service/intelligence/news-sentiment/newsSentimentServices.ts',
  'products/market-intelligence/service/intelligence/askbot/postNewsReadAdapter.ts'
] as const

describe('intelligence 临时件与到期登记', () => {
  it('本地消费的 11 个产品转发壳已删除', () => {
    for (const file of DELETED_SHELLS) {
      expect(existsSync(join(ROOT, file)), file).toBe(false)
    }
  })

  it('共享装配/产品读模型消费的 5 个壳仍在且指向能力入口', () => {
    for (const file of SHARED_SHELLS) {
      expect(existsSync(join(ROOT, file)), file).toBe(true)
      const source = read(file)
      expect(source, file).toContain('转发壳')
      expect(source, file).toMatch(/@capabilities\/(?:intelligence|sentiment)/u)
    }
  })

  it('真实实现已归能力包，产品旧路径只留薄壳/薄装配', () => {
    for (const file of CAPABILITY_IMPLEMENTATIONS) {
      expect(existsSync(join(ROOT, file)), file).toBe(true)
    }
    for (const file of PRODUCT_THIN_PATHS) {
      const source = read(file)
      expect(source, file).toContain('@capabilities/intelligence')
      expect(source, file).not.toContain('news_material')
      expect(source, file).not.toContain('DatabaseSync')
    }
  })

  it('产品适配器 newsSentimentPortAdapters 仍留产品（源覆盖构建未落能力包）', () => {
    const adapter = 'products/market-intelligence/service/intelligence/news-sentiment/newsSentimentPortAdapters.ts'
    expect(existsSync(join(ROOT, adapter)), adapter).toBe(true)
    expect(read(adapter)).toContain('buildSourceCoverageAsOf')
  })

  it('README 登记了剩余项、阻塞与到期条件', () => {
    const readme = read('capabilities/intelligence/README.md')
    for (const token of ['仍留产品侧', '收尾核对', 'B4/A9 续收', 'newsSentimentPortAdapters', 'postNewsReadAdapter', 'expiryRegister.test.ts']) {
      expect(readme, `README 缺 ${token}`).toContain(token)
    }
  })

  it('S2 切前实跑 golden 夹具齐，README 与到期登记钉住 W2 内容 provider', () => {
    const goldenDir = 'capabilities/intelligence/analysis/__fixtures__/golden'
    for (const name of ['input', 'messages', 'validate', 'persist', 'notices', 'workRecord', 'validationRow', 'snapshot']) {
      expect(existsSync(join(ROOT, goldenDir, `${name}.golden.json`)), `${name}.golden.json`).toBe(true)
    }
    const readme = read('capabilities/intelligence/README.md')
    for (const token of [
      'S2 切前准备', 'input.golden.json', 'messages.golden.json', 'workRecord.golden.json', 'newsGolden.test.ts',
      'W2 工作记录内容', 'newsWorkLogRunContentProvider', 'buildNewsWorkRecord', 'intelligenceRuntime.ts'
    ]) {
      expect(readme, `README 缺 ${token}`).toContain(token)
    }
    expect(read('capabilities/intelligence/analysis/hooks.ts')).toContain('buildWorkRecord: buildNewsWorkRecord')
    expect(read('capabilities/intelligence/store/workLogNewsContent.ts')).toContain('newsWorkLogRunContentProvider')
    expect(existsSync(join(ROOT, 'capabilities/intelligence/analysis/newsWorkRecord.ts'))).toBe(true)
  })
})
