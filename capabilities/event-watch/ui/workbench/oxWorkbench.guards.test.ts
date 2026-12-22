import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { oxWorkbenchText } from '../../i18n/oxWorkbenchText'
import { eventWatchCapabilityManifest } from '../../capability.manifest'
import { oxWorkbenchCalendarEvents, oxWorkbenchEventGroups } from './oxWorkbenchData'

const DIR = join(process.cwd(), 'capabilities/event-watch/ui/workbench')

describe('丑牛 · 事件工作台：形状与口径', () => {
  it('两语文案键集与数组长度一致', () => {
    const zh = oxWorkbenchText['zh-CN']
    const en = oxWorkbenchText['en-US']
    const shape = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(shape)
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, shape((value as Record<string, unknown>)[key])]))
      }
      return typeof value
    }
    expect(shape(zh)).toEqual(shape(en))
    expect(zh.queue.rows).toHaveLength(6)
    expect(zh.queue.rows.slice(4).every((row) => row.day === 'tomorrow')).toBe(true)
    expect(Number(zh.queue.rows[4]!.t.replace(':', ''))).toBeLessThan(Number(zh.queue.rows[5]!.t.replace(':', '')))
  })

  it('当日事件清单是 12-23 的发布日（PCE / GDP / 个人收支），日历今天仍是 12-22', () => {
    expect(oxWorkbenchText['zh-CN'].events.title).toContain('2026-12-23')
    expect(oxWorkbenchText['zh-CN'].calendar.todayDay).toBe(22)
    const names = oxWorkbenchEventGroups.flatMap((group) => group.rows.map((row) => row.n))
    expect(names).toContain('核心 PCE 月率')
    expect(names).toContain('GDP 年化季率')
    expect(names).toContain('个人收入')
    expect(names).toContain('个人支出')
    expect(oxWorkbenchEventGroups.every((group) => group.title.length > 0)).toBe(true)
    expect(oxWorkbenchCalendarEvents[23]?.length).toBe(4)
  })

  it('主页动效与巳蛇/申猴一致：粒子网、beam、圈速、减少动效与停动都在', () => {
    const css = readFileSync(join(DIR, 'oxWorkbench.css'), 'utf8')
    expect(css).toContain('.ox-workbench .stage-canvas')
    expect(css).toContain('.ox-workbench .holo .beam')
    expect(css).toContain('ox-wb-breathe 4.2s')
    expect(css).toContain('ox-wb-beamPulse 1.6s')
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('ox-wb-paused')
    expect(css).not.toMatch(/(^|[^.])\.ox-workbench\s+\/\*/u)
  })

  it('页签页与 full 抽屉共用内容，事件详情复用产品 CalendarInspector', () => {
    const surface = eventWatchCapabilityManifest.surfaces.find((entry) => entry.id === 'ox-workbench')
    expect(surface).toMatchObject({ kind: 'drawer', primary: true, component: './ui/workbench/OxWorkbenchSurface' })
    const surfaceSource = readFileSync(join(DIR, 'OxWorkbenchSurface.tsx'), 'utf8')
    expect(surfaceSource).toContain('mode="modal"')
    expect(surfaceSource).toContain('size="full"')
    expect(surfaceSource).toContain('OxWorkbenchScreen')
    const drawerSource = readFileSync(join(DIR, 'OxWorkbenchEventDrawer.tsx'), 'utf8')
    expect(drawerSource).toContain('CalendarInspector')
    expect(drawerSource).toContain('MarketCalendarInspector')
    // 不另写关闭/遮罩：这两件事归平台 Drawer 与日历抽屉壳
    expect(drawerSource).not.toContain('edd-')
  })
})
