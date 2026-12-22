import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { analysisFailureDetailCodes } from '@platform/ai/analysis-run/run/failureDetail'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'
import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { briefingAnalysisVocabulary, MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { sentimentAnalysisVocabulary } from '@capabilities/sentiment/browser'
import { eventWatchAnalysisVocabulary } from '@capabilities/event-watch/browser'
import { fundsLedgerAnalysisVocabulary } from '@capabilities/funds-ledger/browser'
import { derivativesAnalysisVocabulary } from '@capabilities/derivatives/browser'
import { marketStateRuleNames, marketWatchAnalysisVocabulary } from '@capabilities/market-watch/browser'
import { intelligenceAnalysisVocabulary } from '@capabilities/intelligence/browser'
import { macroResearchAnalysisVocabulary } from './analysisVocabulary'

/**
 * skill 文本会**原样进模型上下文**，所以里面不许出现失败原因码。
 *
 * 理由不是「不好看」：模型会照抄它读到的标识符，码名一旦进了正文，读者看到的就是机器码；
 * 而且我们删掉某条判据之后，skill 里那句「按缺口发（`some-code`）」还会继续教模型执行一个
 * 已经不存在的规则（2026-12-09 删掉的那条「动作段带数字就丢段」就是这样）。
 *
 * 判据用的是**契约里的来源数据**（失败细节码、校验规则码、错误码、各能力公开词表片段、规则名表），
 * 不是手写词表——枚举加一条，这条守卫自动把新码也覆盖住。
 *
 * 只查失败码：产物名（如发布评审）、角色名、集成参数名（如凭据引用）都不在枚举里，保留。
 *
 * 位置（2026-12-21，G20 产品 skills 目录清零后迁入）：它要合并各能力公开的词表片段并读
 * briefing / market-watch 的码表；按 G7 的 dependsOn，macro-research 是同时依赖这些能力的包，
 * 放这里不用改任何 manifest。放平台会违反「平台不 import 能力包」，放其它能力会缺 dependsOn 或成环。
 */
const SKILLS_ROOTS = [
  join(__dirname, '../../../platform/ai/agent/skills'),
  join(__dirname, '../../../capabilities/data-sources/skills/intelligence-ops'),
  join(__dirname, '../../../capabilities/market-watch/analysis/profiles'),
  join(__dirname, '../../../capabilities/macro-research/analysis/profiles'),
  join(__dirname, '../../../capabilities/sentiment/analysis/profiles'),
  join(__dirname, '../../../capabilities/funds-ledger/analysis/profiles'),
  join(__dirname, '../../../capabilities/derivatives/analysis/profiles'),
  join(__dirname, '../../../capabilities/intelligence/analysis/profiles'),
  join(__dirname, '../../../capabilities/event-watch/analysis/profiles'),
  join(__dirname, '../../../capabilities/market-open/analysis/profiles'),
  join(__dirname, '../../../platform/ai/analysis-run/profiles')
]

function skillFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    const stats = statSync(path)
    if (stats.isDirectory()) return skillFiles(path)
    return entry.endsWith('.md') ? [path] : []
  })
}

/** 与产品装配同一份合并：各能力公开片段 → 一张 metric 键表。 */
const analysisModelVocabulary = mergeAnalysisModelVocabulary(
  briefingAnalysisVocabulary,
  sentimentAnalysisVocabulary,
  eventWatchAnalysisVocabulary,
  macroResearchAnalysisVocabulary,
  fundsLedgerAnalysisVocabulary,
  derivativesAnalysisVocabulary,
  marketWatchAnalysisVocabulary,
  intelligenceAnalysisVocabulary
)

const failureCodes: readonly string[] = [
  ...analysisFailureDetailCodes,
  ...Object.values(analysisValidationRules),
  ...Object.values(MARKET_ANALYSIS_ERROR_CODES)
].filter((code: string) => code.includes('-'))

/**
 * 度量名与触发理由码：同一条道理，它们进 skill 就会被模型照抄到正文里
 * （「`price-return-8h` +0.4%」「`schedule-reserve-exhausted`」读者都看不懂）。
 *
 * 枚举照样取自契约里的来源数据：词表的 metric 键、规则名表里的 `reasonCode`。
 */
const metricAndReasonCodes: readonly string[] = [
  ...Object.keys(analysisModelVocabulary.metric),
  ...Object.values(marketStateRuleNames).map(name => name.reasonCode)
].filter((code: string) => code.includes('-'))

describe('skill 文本里不许出现失败原因码', () => {
  it('carries no failure code from the contracts, in any skill file', () => {
    const offenders: string[] = []
    for (const file of SKILLS_ROOTS.flatMap((root) => skillFiles(root))) {
      const text = readFileSync(file, 'utf8')
      for (const code of [...failureCodes, ...metricAndReasonCodes]) {
        // 整词匹配：`http-4xx` 不该因为别的词里含这几个字母而误伤，也不该漏掉代码块里的写法。
        const pattern = new RegExp(`(?<![a-z0-9-])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`, 'u')
        if (pattern.test(text)) offenders.push(`${file.split('/skills/')[1]} → ${code}`)
      }
    }
    // 报错只说文件与码，不贴整段（贴出来等于又示范一次）。
    expect(offenders).toEqual([])
  })

  it('covers the enumerations it claims to (so the guard cannot go quietly empty)', () => {
    // 枚举读空了这条守卫会永远绿：断言它至少覆盖到已知那几类。
    expect(failureCodes.length).toBeGreaterThan(10)
    expect(failureCodes).toContain('network-not-ready')
    expect(failureCodes.some(code => code === 'timeout' || code.startsWith('http-'))).toBe(true)
    // 度量名与理由码这两档也要真的读到东西，否则扩了这一档等于没扩。
    expect(metricAndReasonCodes.length).toBeGreaterThan(20)
    expect(metricAndReasonCodes).toContain('price-return-8h')
    expect(metricAndReasonCodes).toContain('market-state-sharp-move')
  })
})
