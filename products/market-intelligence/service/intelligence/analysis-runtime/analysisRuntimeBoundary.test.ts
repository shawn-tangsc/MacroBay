import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const SERVICE_ROOT = join(process.cwd(), 'products/market-intelligence/service')
const ANALYSIS_DIR = join(SERVICE_ROOT, 'intelligence/analysis')

function productionFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      out.push(...productionFiles(full))
    } else if (full.endsWith('.ts') && !full.includes('.test.')) {
      out.push(full)
    }
  }
  return out
}

/** §4.1.15 ③：四件删除后产品 service 生产源码不得再出现旧提示词/旧线/旧驱动符号。 */
describe('B4-3 analysis runtime boundary', () => {
  const patterns: ReadonlyArray<Readonly<{ label: string; re: RegExp }>> = [
    { label: 'analysisModelPrompt|buildAnalysisMessages', re: /\b(?:analysisModelPrompt|buildAnalysisMessages)\b/u },
    { label: 'marketAnalysisLine|analysisLineRegistry|lineFor(', re: /\b(?:marketAnalysisLine|analysisLineRegistry)\b|lineFor\(/u },
    { label: 'analysisOrchestrator|ProductAnalysisDriver|AnalysisRunDriver', re: /\banalysisOrchestrator\b|\b(?:ProductAnalysisDriver|AnalysisRunDriver)\b/u }
  ]

  it('finds no legacy prompt/line/orchestrator symbols in product service production code', () => {
    const offenders: string[] = []
    for (const file of productionFiles(SERVICE_ROOT)) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of patterns) {
        if (pattern.re.test(source)) offenders.push(`${file}: ${pattern.label}`)
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('keeps the deleted four (five files) absent under analysis/', () => {
    for (const name of [
      'analysisModelPrompt.ts',
      'marketAnalysisLine.ts',
      'analysisLineRegistry.ts',
      'analysisOrchestrator.ts',
      'analysisOrchestratorDeps.ts'
    ]) {
      expect(existsSync(join(ANALYSIS_DIR, name)), name).toBe(false)
    }
  })
})
