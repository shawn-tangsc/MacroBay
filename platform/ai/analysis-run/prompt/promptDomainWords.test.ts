import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const PROMPT_DIR = join(process.cwd(), 'platform/ai/analysis-run/prompt')
const DOMAIN_WORD_PATTERN = /BTC|ETH|持仓|费率|背离|政策|舆情|日历/gu

/**
 * 还在平台提示词里、但属领域内容、等对应能力接进 `base.buildPrompt.systemRules` 的规则。
 * 清理完一项就删一项；条目过期（文件已无领域词）同样判红，防止待迁清单变成永久豁免。
 */
const PENDING_MIGRATION: Readonly<Record<string, string>> = {
  'analysisModelRepair.ts': '区间/字段修复提示含领域规则，待能力 validation/repair 承接',
  'sharedRules.ts': '两条共享规则含领域示例词（BTC/持仓），待与能力 skill 同批改成中性示例'
}

export function domainWordViolations(source: string): string[] {
  return [...new Set(source.match(DOMAIN_WORD_PATTERN) ?? [])]
}

export function promptFilesWithDomainWords(files: Readonly<Record<string, string>>): {
  unexpected: Readonly<Record<string, readonly string[]>>
  stale: readonly string[]
} {
  const unexpected: Record<string, readonly string[]> = {}
  const stale: string[] = []
  for (const [name, source] of Object.entries(files)) {
    const words = domainWordViolations(source)
    if (name in PENDING_MIGRATION) {
      if (words.length === 0) stale.push(name)
      continue
    }
    if (words.length > 0) unexpected[name] = words
  }
  return { unexpected, stale }
}

describe('platform prompt domain word guard', () => {
  it('prompt/** 非测试文件不出现领域词；仅保留已登记待迁条，过期条目也判红', () => {
    const files: Record<string, string> = {}
    for (const name of readdirSync(PROMPT_DIR)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      files[name] = readFileSync(join(PROMPT_DIR, name), 'utf8')
    }
    const result = promptFilesWithDomainWords(files)
    expect(result.unexpected).toEqual({})
    expect(result.stale).toEqual([])
  })

  it('反向夹具：非待迁文件放一个领域词即红，待迁文件清干净后条目过期也红', () => {
    expect(promptFilesWithDomainWords({ 'fresh.ts': "const text = 'BTC 下跌'" }).unexpected)
      .toEqual({ 'fresh.ts': ['BTC'] })
    expect(promptFilesWithDomainWords({ 'analysisModelRepair.ts': 'export const ok = 1' }).stale)
      .toEqual(['analysisModelRepair.ts'])
  })
})
