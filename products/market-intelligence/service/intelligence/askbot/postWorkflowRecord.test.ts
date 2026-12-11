import { describe, expect, it } from 'vitest'

import { POST_OBJECT_FALLBACK, postObjectOf } from './postWorkflowRecord'

/**
 * 对象三档（用户 2026-12-11 真机）：
 * ① 有素材标题 → `关于〈标题〉的帖子`；
 * ② 没标题但有正文 → `关于〈正文首句…〉的帖子`；
 * ③ 都没有 → `写一条帖子`（不拼「关于」）。
 * 角色名/模块名一律当没有标题——`关于〈🐒 申猴 · 重点舆情〉的帖子` 那句废话就是这么来的。
 */
const ROLE_OR_MODULE = /申猴|巳蛇|重点舆情|情报黑市|新闻编辑部|行情观察台|事件合约|合约赌坊/u

describe('帖子的对象：三档回落，绝不出现角色名', () => {
  it('① 有标题：用标题原文拼「关于〈…〉的帖子」', () => {
    const result = postObjectOf('惠誉：美联储加息暂停未必利好股市')
    expect(result.object).toBe('关于〈惠誉：美联储加息暂停未必利好股市〉的帖子')
    expect(result.objectFallback).toBeUndefined()
  })

  it('② 标题是角色名/模块名、但有正文：回落正文首句（截 40 字带省略号），且不含角色名', () => {
    const body = '惠誉在最新报告里表示，美联储暂停加息未必利好股市；2027 年的涨幅更多依赖盈利。后半句不该进对象。'
    const result = postObjectOf({ title: '🐒 申猴 · 重点舆情', body })
    expect(result.object.startsWith('关于〈')).toBe(true)
    expect(result.object).toContain('惠誉在最新报告里表示')
    expect(result.object).not.toMatch(ROLE_OR_MODULE)
    expect(result.objectFallback).toBe('material-title-is-role-name')
  })

  it('③ 标题与正文都没有：不塞假对象（空串）——「写一条帖子」是指令文本，不是对象', () => {
    expect(postObjectOf(undefined).object).toBe('')
    expect(postObjectOf(undefined).objectFallback).toBe('material-title-missing')
    expect(postObjectOf({ title: '  ', body: '   ' }).object).toBe('')
    expect(POST_OBJECT_FALLBACK).toBe('')
  })

  it('全局：任何输入下拼出来的对象都不含角色名/模块名', () => {
    const samples: Array<string | undefined | { title?: string; body?: string }> = [
      '申猴', '重点舆情', '巳蛇 · 新闻编辑部', '🐒 申猴 · 重点舆情',
      { title: '申猴' }, { title: '情报黑市' }, { title: '申猴', body: '一条真新闻的正文。' },
      { body: '没有标题时的正文首句。' }, { title: '  ', body: '有正文但标题是空白。' }
    ]
    for (const sample of samples) {
      const { object } = postObjectOf(sample)
      expect(object, JSON.stringify(sample)).not.toMatch(ROLE_OR_MODULE)
      // 没有可用对象时是空串（不塞假对象）；有对象才断言非空。
      if (object !== '') expect(object.trim().length).toBeGreaterThan(0)
    }
  })
})
