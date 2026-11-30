import { describe, expect, it } from 'vitest'

import { moduleSignalPolicy } from '../../../contracts/moduleSignal'
import {
  analysisPosterBadgeFor, analysisPosterModuleBadges, analysisPosterNonModuleBadges, analysisPosterNonModuleKeys
} from './analysisPosterBadges'

/**
 * 徽记表与模块闭集必须**完全相等**（缺一红、多一红）。
 *
 * 少一枚的表现是那条线的帖子顶着一个空框或错徽记，而界面上没人会报错；多一枚则是加模块时
 * 顺手留下的死档。两边都只能靠这条守卫挡。
 */
describe('analysis poster badges', () => {
  it('covers the module closed set exactly, both directions', () => {
    expect(Object.keys(analysisPosterModuleBadges).sort()).toEqual([...moduleSignalPolicy.modules].sort())
  })

  it('has the three non-module triggers, so the table is twelve entries in total', () => {
    expect([...analysisPosterNonModuleKeys].sort()).toEqual(['readerRerun', 'scheduledOpen', 'unknown'])
    expect(Object.keys(analysisPosterModuleBadges).length + Object.keys(analysisPosterNonModuleBadges).length).toBe(12)
  })

  it('splits shapes by how the run was started', () => {
    for (const badge of Object.values(analysisPosterModuleBadges)) expect(badge.shape).toBe('circle')
    expect(analysisPosterNonModuleBadges.scheduledOpen.shape).toBe('square')
    expect(analysisPosterNonModuleBadges.readerRerun.shape).toBe('square')
    // 虚线本身就表达「判不出来」，不是「没有」。
    expect(analysisPosterNonModuleBadges.unknown.shape).toBe('dashed')
  })

  it('gives every source its own animal — no two entries share one', () => {
    const all = [...Object.values(analysisPosterModuleBadges), ...Object.values(analysisPosterNonModuleBadges)]
    expect(new Set(all.map((badge) => badge.emoji)).size).toBe(all.length)
  })

  it('names a color token instead of a color value', () => {
    const all = [...Object.values(analysisPosterModuleBadges), ...Object.values(analysisPosterNonModuleBadges)]
    for (const badge of all) {
      expect(badge.colorToken, badge.emoji).toMatch(/^--[a-z0-9-]+$/)
      // 组件里不允许出现色值：token 名是唯一合法的写法。
      expect(badge.colorToken).not.toMatch(/#[0-9a-f]{3,8}/i)
    }
  })

  it('falls back to the unknown badge instead of guessing a module', () => {
    expect(analysisPosterBadgeFor({ moduleId: 'market-state' }).emoji).toBe('🐭')
    expect(analysisPosterBadgeFor({ category: 'scheduledOpen' }).emoji).toBe('🐴')
    expect(analysisPosterBadgeFor({ moduleId: 'not-a-module' }).emoji).toBe('🐮')
    expect(analysisPosterBadgeFor({}).emoji).toBe('🐮')
  })
})
