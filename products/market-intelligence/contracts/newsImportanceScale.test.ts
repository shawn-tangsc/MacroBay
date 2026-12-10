import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  NEWS_IMPORTANCE_CONSUMERS_NOTE,
  NEWS_IMPORTANCE_CRITERIA,
  NEWS_IMPORTANCE_EXCLUSION,
  NEWS_IMPORTANCE_SCALE
} from './newsImportanceScale'

/**
 * 重要性 = 新闻重量（用户 2026-12-09 纠正），2026-12-10 再定：**它只是记录字段，不是新闻线准入闸**。
 *
 * 准入看本地小模型的 `deep_read`；推送看 `deep_read` 与市场影响。这个文件守两件事：
 * ① 标尺本身不许被删（热点线还在打分，下游生肖要读这个字段）；
 * ② 新闻线路径不许再出现「按重要性设闸」的实现——同一个决定只许有一处。
 */
describe('新闻重要性（权重）定义', () => {
  it('keeps a five-step scale anchored on how heavy the story is', () => {
    expect(Object.keys(NEWS_IMPORTANCE_SCALE)).toHaveLength(5)
    // 「绝对量级」「罕见程度」这些判据是它与「市场影响」分开的依据，删掉就退化成对加密的影响范围。
    expect(NEWS_IMPORTANCE_CRITERIA.join('|')).toContain('罕见程度')
    expect(NEWS_IMPORTANCE_CRITERIA.join('|')).toContain('绝对量级')
  })

  it('keeps "does it affect BTC/ETH" out of this question', () => {
    expect(NEWS_IMPORTANCE_EXCLUSION).toContain('市场影响')
    expect(NEWS_IMPORTANCE_EXCLUSION).toContain('另一个维度')
  })

  it('says downstream roles read importance, not market impact', () => {
    expect(NEWS_IMPORTANCE_CONSUMERS_NOTE).toContain('importance')
    expect(NEWS_IMPORTANCE_CONSUMERS_NOTE).toContain('marketImpact')
  })

  it('has no gate left in the news line: nothing decides admission from importance', () => {
    // 反向守卫：`deservesInterpretation` / `deservesPhonePush` / 两个阈值曾经住在这里，
    // 而新闻线真正在用的是 `deep_read`。谁把闸加回来（或让新闻线再 import 一次），这条就红。
    const admissions = [
      'service/intelligence/analysis/newsSentimentTriggerPolicy.ts',
      'service/intelligence/analysis/analysisModuleGates.ts',
      'service/intelligence/signals/newsSentimentSignals.ts',
      'service/intelligence/news-sentiment/newsSentimentRecordBuilder.ts'
    ]
    for (const relative of admissions) {
      const source = readFileSync(join(import.meta.dirname, '..', relative), 'utf8')
      expect(source, `${relative} still gates on importance`).not.toContain('deservesInterpretation')
      expect(source, `${relative} still reads NEWS_IMPORTANCE_GATE`).not.toContain('NEWS_IMPORTANCE_GATE')
    }
    // 契约里也不许留着这两个函数：留着就还有人会读。
    const contract = readFileSync(join(import.meta.dirname, 'newsImportanceScale.ts'), 'utf8')
    expect(contract).not.toContain('export function deservesInterpretation')
    expect(contract).not.toContain('export function deservesPhonePush')
  })
})
