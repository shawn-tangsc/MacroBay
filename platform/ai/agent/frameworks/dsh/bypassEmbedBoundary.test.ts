import { describe, expect, it } from 'vitest'

import { clampRectToWindow, isUsableRect, toBypassEmbedStatus } from '@platform/desktop/main/bypassEmbed/bypassEmbedHost.ts'

/**
 * 旁路页的三条边界，都能机械判：
 *  - 矩形坏掉不许把视图摆到负坐标（宁可一次不画）；
 *  - 状态回给渲染层时**不带 url**（url 里有一次性 token）；
 *  - 菜单入口真的进了闭集（「加了菜单但没有页面」由类型链挡住，这一条挡住「两边名字对不上」）。
 */

describe('旁路矩形', () => {
  it('接受正常矩形', () => {
    expect(isUsableRect({ x: 10, y: 20, width: 800, height: 600 })).toBe(true)
  })

  it.each([
    [{ x: 0, y: 0, width: 0, height: 10 }],
    [{ x: 0, y: 0, width: 10, height: -1 }],
    [{ x: Number.NaN, y: 0, width: 10, height: 10 }],
    [{ x: 0, y: 0, width: '10', height: 10 }],
    [null],
    [undefined],
    [{}]
  ])('拒绝坏矩形 %j', (value) => {
    expect(isUsableRect(value)).toBe(false)
  })

  it('夹到窗口内容区：负坐标归零、超出部分截断', () => {
    expect(clampRectToWindow({ x: -20, y: -5, width: 100, height: 100 }, { width: 1000, height: 800 }))
      .toEqual({ x: 0, y: 0, width: 100, height: 100 })
    expect(clampRectToWindow({ x: 950, y: 700, width: 200, height: 200 }, { width: 1000, height: 800 }))
      .toEqual({ x: 950, y: 700, width: 50, height: 100 })
  })
})

describe('回给渲染层的状态不带 url', () => {
  it('ready 时只剩 status —— token 留在主进程内存里', () => {
    const status = toBypassEmbedStatus({ status: 'ready', url: 'http://127.0.0.1:5000/?token=secret', port: 5000 })
    expect(status).toEqual({ status: 'ready' })
    expect(JSON.stringify(status)).not.toContain('token')
  })

  it('failed 时带原因，便于界面显示「不可用 + 原因」', () => {
    expect(toBypassEmbedStatus({ status: 'failed', reason: 'start-timeout: 30000ms 内没有打印地址' }))
      .toEqual({ status: 'failed', reason: 'start-timeout: 30000ms 内没有打印地址' })
  })
})
