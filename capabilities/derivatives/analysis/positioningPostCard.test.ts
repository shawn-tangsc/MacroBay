import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'

import { POSITIONING_OUTPUT_CONTRACT, validatePositioningOutput } from './positioningBase'

/**
 * 戌狗两档（`open-interest` / `funding-rate`）的输出可选 `postCard`：
 * 存在=分析师决定送进观点池，缺席或空=不送；只查形状，不设字数/措辞门禁；旧输出照读。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const snapshot = read<EvidenceSnapshot>('snapshot.json')
const runFixture = read<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
}>('run.json')
const validateFixture = read<{
  cases: readonly Readonly<{ name: string; raw: string }>[]
}>('validateOutput.json')

const acceptedRaw = validateFixture.cases.find(item => item.name === 'accepted-open-interest')!.raw

const runContext = (): AnalysisRunContext => ({
  run: runFixture.run as never,
  now: String(runFixture.run.queuedAt),
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => runFixture.proseLanguage
})

const validate = async (output: unknown) => validatePositioningOutput({
  ...runContext(),
  snapshot,
  output
} as never)

describe('derivatives 输出可选 postCard（观点卡）', () => {
  it('缺省不报错，合法 postCard 通过并保留在已校验输出里', async () => {
    const accepted = JSON.parse(acceptedRaw) as Record<string, unknown>
    const without = await validate(accepted)
    expect(without.ok).toBe(true)
    if (without.ok) expect((without.output as Record<string, unknown>).postCard).toBeUndefined()

    const output = { ...accepted, postCard: { text: '永续持仓与资金费率同向，方向按震荡，管到下一次资金费率结算。' } }
    const verdict = await validate(output)
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect((verdict.output as Record<string, unknown>).postCard).toEqual({
        text: '永续持仓与资金费率同向，方向按震荡，管到下一次资金费率结算。'
      })
    }
  })

  it('空 postCard 按不送忽略，非字符串 / 非对象 / 多余键按形状拒', async () => {
    const accepted = JSON.parse(acceptedRaw) as Record<string, unknown>
    for (const empty of [{ text: '' }, { text: '   ' }, {}, null]) {
      const verdict = await validate({ ...accepted, postCard: empty })
      expect(verdict.ok).toBe(true)
      if (verdict.ok) expect((verdict.output as Record<string, unknown>).postCard).toBeUndefined()
    }
    for (const bad of ['一段文字', 42, { text: 123 }, { text: 'x', extra: true }, { body: 'x' }]) {
      const verdict = await validate({ ...accepted, postCard: bad })
      expect(verdict).toMatchObject({
        ok: false,
        errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
        detailCode: 'shape:postCard'
      })
    }
  })

  it('输出契约写明可选 postCard 的形状与「存在=送、缺席=不送」', () => {
    expect(POSITIONING_OUTPUT_CONTRACT).toContain('postCard')
    expect(POSITIONING_OUTPUT_CONTRACT).toContain('不设字数')
  })
})
