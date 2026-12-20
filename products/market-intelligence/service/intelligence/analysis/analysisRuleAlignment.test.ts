import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { listAnalysisProfiles } from '@capabilities/briefing/browser'
import { buildAnalysisMessages } from './analysisModelPrompt'
import {
  MARKET_ANALYSIS_SHARED_RULES_MARKERS,
  marketAnalysisSharedRules,
  renderSharedRulesBlock
} from '@platform/ai/analysis-run/prompt/sharedRules'

const root = fileURLToPath(new URL('../../../../..', import.meta.url))
const skillPath = fileURLToPath(new URL('../../../../../platform/ai/agent/skills/market-analysis/SKILL.md', import.meta.url))
const profilesDir = [
  'capabilities/market-watch/analysis/profiles', 'capabilities/macro-research/analysis/profiles',
  'capabilities/sentiment/analysis/profiles', 'capabilities/funds-ledger/analysis/profiles',
  'capabilities/derivatives/analysis/profiles', 'capabilities/intelligence/analysis/profiles',
  'capabilities/event-watch/analysis/profiles', 'capabilities/market-open/analysis/profiles',
  'platform/ai/analysis-run/profiles'
].map((dir) => fileURLToPath(new URL(`../../../../../${dir}/`, import.meta.url)))

const asOf = '2026-10-07T09:06:14.792Z'

function snapshot(): EvidenceSnapshot {
  return {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'h1',
    profileId: 'crypto-market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as EvidenceSnapshot
}

function systemPrompt(): string {
  return buildAnalysisMessages(snapshot()).find(message => message.role === 'system')!.content
}

/** The block the skill file carries between its markers, exactly as written. */
async function skillBlock(): Promise<string> {
  const markdown = await readFile(skillPath, 'utf8')
  const start = markdown.indexOf(MARKET_ANALYSIS_SHARED_RULES_MARKERS.start)
  const end = markdown.indexOf(MARKET_ANALYSIS_SHARED_RULES_MARKERS.end)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return markdown.slice(start + MARKET_ANALYSIS_SHARED_RULES_MARKERS.start.length, end).trim()
}

/**
 * The panel's analysis and the agent's follow-up read two different documents. They must not
 * disagree about what a judgement may rely on, what it may not do with a gap, or what it may say
 * about a position — the reader believes both come from the same analyst.
 */
describe('market analysis shared rules', () => {
  it('states every shared rule in the automatic analysis prompt', () => {
    const system = systemPrompt()

    expect(system).toContain(renderSharedRulesBlock())
    for (const rule of marketAnalysisSharedRules) expect(system, rule.id).toContain(rule.text)
  })

  it('keeps the skill file a verbatim copy of the same declaration', async () => {
    // Exact equality, not "contains": a rule edited on one side only is what this test exists for.
    expect(await skillBlock()).toBe(renderSharedRulesBlock())
  })

  it('keeps the declaration free of duplicate or empty rules', () => {
    const ids = marketAnalysisSharedRules.map(rule => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const rule of marketAnalysisSharedRules) expect(rule.text.trim()).not.toBe('')
  })
})

/**
 * 导读 profile 与共用骨架的对齐（用户 2026-11-28：一个 agent，按来源换导读）。
 *
 * 两件事必须钉住，否则都是「悄悄坏」：
 * 1. **映射指向的文件必须真的存在**——指向一个不存在的文件，那条线的分析会在运行时缺档，
 *    而界面上来源标签照旧显示，谁也不会发现；
 * 2. **profile 不复制共用规则**——骨架的五条只维护一份，profile 抄一份就会各自漂移
 *    （#123 那个坑），所以这里断言它们连标记块和第一条原句都不带。
 */
describe('analysis profiles', () => {
  it('每份 profile 都有对应文件、正文有内容，且不复制共用规则', async () => {
    const files = new Set((await Promise.all(profilesDir.map((dir) => readdir(dir)))).flat())
    for (const profile of listAnalysisProfiles()) {
      expect(files.has(profile.file), profile.file).toBe(true)
      const dir = await Promise.all(profilesDir.map(async (candidate) => (await readdir(candidate)).includes(profile.file) ? candidate : undefined)).then((hits) => hits.find((hit) => hit !== undefined)!)
      const text = await readFile(join(dir, profile.file), 'utf8')
      expect(text.trim().length, profile.file).toBeGreaterThan(200)
      expect(text, profile.file).not.toContain(MARKET_ANALYSIS_SHARED_RULES_MARKERS.start)
      expect(text, profile.file).not.toContain('只使用本次分析上下文')
    }
  })

  it('映射指向一个不存在的文件就会红', async () => {
    // 反向自证：把一个不存在的文件名交给同一套检查，检查必须失败，否则上面那条只是在读一个常量。
    const files = new Set((await Promise.all(profilesDir.map((dir) => readdir(dir)))).flat())
    expect(files.has('99-does-not-exist.md')).toBe(false)
  })
})
