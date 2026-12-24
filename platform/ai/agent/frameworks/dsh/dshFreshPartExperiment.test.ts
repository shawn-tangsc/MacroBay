import { describe, expect, it } from 'vitest'

import {
  FRESH_PART_BEFORE_TASK_ENV,
  FRESH_PART_NEWS_EXPERIMENT_ENV,
  freshPartBeforeRunEnabled,
  newsFreshPartEnabled
} from './dshFreshPartExperiment.ts'

describe('任务前换段的整体回滚开关', () => {
  it('默认开；只有显式关闭值才关', () => {
    expect(freshPartBeforeRunEnabled({})).toBe(true)
    for (const value of ['0', 'false', 'FALSE', 'no', 'off', ' off ']) {
      expect(freshPartBeforeRunEnabled({ [FRESH_PART_BEFORE_TASK_ENV]: value })).toBe(false)
    }
    for (const value of ['1', 'true', 'yes', 'on']) {
      expect(freshPartBeforeRunEnabled({ [FRESH_PART_BEFORE_TASK_ENV]: value })).toBe(true)
    }
  })

  it('兼容旧新闻线开关：显式关闭仍可整体回滚', () => {
    expect(freshPartBeforeRunEnabled({ [FRESH_PART_NEWS_EXPERIMENT_ENV]: '0' })).toBe(false)
    expect(newsFreshPartEnabled({})).toBe(true)
    expect(newsFreshPartEnabled({ [FRESH_PART_NEWS_EXPERIMENT_ENV]: 'off' })).toBe(false)
  })

  it('旧的「写完一单后换段」实验开关不再影响任务前换段判定', () => {
    expect(freshPartBeforeRunEnabled({ MACROBAY_FRESH_PART_AFTER_WRITE: '1' })).toBe(true)
    expect(freshPartBeforeRunEnabled({ MACROBAY_FRESH_PART_AFTER_WRITE: '0' })).toBe(true)
  })
})
