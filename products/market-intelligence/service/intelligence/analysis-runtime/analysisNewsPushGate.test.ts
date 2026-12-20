import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { newsPushGateOf } from '@capabilities/intelligence'

/**
 * 判读推送门槛（用户 2026-12-13：一条新闻最多一条推送，唯一路径是申猴判读）。
 *
 * 守三件能反向变红的事：
 * 1. 三字段缺 → `magnitude-absent`（不是「不够格」：不知道与没过闸要分开查）；
 * 2. 没过闸 → `gate-not-met`；分数够但 `sensitivity` 为低也不推；
 * 3. 阈值只有一处：这个文件里不许出现 3 / 7 / 9 的字面比较。
 */
describe('newsPushGateOf', () => {
  it('三字段缺 / 量级不是 1–10 整数：magnitude-absent', () => {
    expect(newsPushGateOf(undefined)).toEqual({ push: false, reason: 'magnitude-absent' })
    expect(newsPushGateOf({ sensitivity: 'high' })).toEqual({ push: false, reason: 'magnitude-absent' })
    expect(newsPushGateOf({ magnitude: 7.5, sensitivity: 'high' })).toEqual({ push: false, reason: 'magnitude-absent' })
    expect(newsPushGateOf({ magnitude: 0, sensitivity: 'high' })).toEqual({ push: false, reason: 'magnitude-absent' })
  })

  it('有量级但没过闸：gate-not-met（含「重大但市场无感」）', () => {
    expect(newsPushGateOf({ score: 17, magnitude: 6,sensitivity: 'high' })).toEqual({ push: false, reason: 'gate-not-met' })
    expect(newsPushGateOf({ score: 24, magnitude: 7,sensitivity: 'low' })).toEqual({ push: false, reason: 'gate-not-met' })
  })

  it('重大以上且市场敏感度为高或中：推', () => {
    expect(newsPushGateOf({ score: 24, magnitude: 7,sensitivity: 'high' })).toEqual({ push: true })
    expect(newsPushGateOf({ score: 24, magnitude: 7,sensitivity: 'medium' })).toEqual({ push: true })
    expect(newsPushGateOf({ score: 30, magnitude: 10,sensitivity: 'high' })).toEqual({ push: true })
  })

  it('阈值不在这个文件里另写一份', () => {
    const source = readFileSync(join(__dirname, '../../../../../capabilities/intelligence/analysis/analysisNewsPushGate.ts'), 'utf8')
    expect(source).not.toMatch(/>=\s*[379]\b/u)
    expect(source).not.toMatch(/===?\s*'high'/u)
  })
})

describe('判读推送的去重键（用户 2026-12-13：统一 eventGroupId）', () => {
  it('新闻线的推送桶是事件组，不是 storyKey、不是 runId', () => {
    const source = readFileSync(join(__dirname, '../../../../../capabilities/intelligence/analysis/newsAnalysisLine.ts'), 'utf8')
    expect(source).toContain('bucket: run.eventGroupId')
    expect(source).not.toMatch(/bucket:\s*(?:storyKey|run\.id)/u)
  })
})
