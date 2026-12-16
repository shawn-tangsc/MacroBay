import { describe, expect, it } from 'vitest'

import { MAIN_WINDOW_PROFILE, resolveAgentWindowPlacement, resolveWindowPlacement } from './agentWindowState'

const primary = { x: 0, y: 0, width: 1440, height: 900 }

describe('独立 Agent 窗口的位置尺寸恢复', () => {
  it('没存过：默认尺寸在主屏工作区居中', () => {
    const resolved = resolveAgentWindowPlacement(null, [primary], primary)
    expect(resolved).toEqual({
      bounds: { x: 130, y: 44, width: 1180, height: 812 },
      maximized: false,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('存过的合法位置原样恢复', () => {
    const saved = { x: 200, y: 100, width: 1000, height: 700, maximized: false }
    expect(resolveAgentWindowPlacement(saved, [primary], primary)).toEqual({
      bounds: { x: 200, y: 100, width: 1000, height: 700 },
      maximized: false,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('部分越界：尺寸不超过工作区、位置夹回工作区', () => {
    const saved = { x: 1200, y: 500, width: 1000, height: 700, maximized: false }
    expect(resolveAgentWindowPlacement(saved, [primary], primary)).toEqual({
      bounds: { x: 440, y: 200, width: 1000, height: 700 },
      maximized: false,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('完全越界（旧副屏被拔掉）：放弃原坐标，按原尺寸在主屏居中', () => {
    const saved = { x: 5000, y: 5000, width: 1000, height: 700, maximized: true }
    expect(resolveAgentWindowPlacement(saved, [primary], primary)).toEqual({
      bounds: { x: 220, y: 100, width: 1000, height: 700 },
      maximized: true,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('多屏：回到保存矩形所在的那块屏，不强行挪回主屏', () => {
    const secondary = { x: 1440, y: 0, width: 1920, height: 1080 }
    const saved = { x: 2000, y: 200, width: 1000, height: 700, maximized: false }
    expect(resolveAgentWindowPlacement(saved, [primary, secondary], primary)).toEqual({
      bounds: { x: 2000, y: 200, width: 1000, height: 700 },
      maximized: false,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('保存了 displayId 时按那块屏恢复，即使最大化前的普通坐标落在别的屏', () => {
    const primaryArea = { id: 1, x: 0, y: 0, width: 1728, height: 1024 }
    const leftPortrait = { id: 2, x: -1080, y: -1080, width: 1080, height: 1920 }
    const saved = { x: 200, y: 38, width: 1080, height: 1024, maximized: true, displayId: 2 }
    expect(resolveAgentWindowPlacement(saved, [primaryArea, leftPortrait], primaryArea)).toEqual({
      bounds: { x: -1080, y: -184, width: 1080, height: 1024 },
      maximized: true,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('保存的 displayId 已不存在（屏被拔掉）时退回按坐标重叠选屏', () => {
    const primaryArea = { id: 1, x: 0, y: 0, width: 1728, height: 1024 }
    const saved = { x: 200, y: 38, width: 1080, height: 1024, maximized: false, displayId: 99 }
    expect(resolveAgentWindowPlacement(saved, [primaryArea], primaryArea).bounds).toEqual({
      x: 200,
      y: 0,
      width: 1080,
      height: 1024
    })
  })

  it('副屏在主屏左侧（负坐标）时仍按那块屏的坐标夹取', () => {
    const left = { x: -1920, y: 0, width: 1920, height: 1080 }
    const saved = { x: -2200, y: 200, width: 1000, height: 700, maximized: false }
    expect(resolveAgentWindowPlacement(saved, [primary, left], primary)).toEqual({
      bounds: { x: -1920, y: 200, width: 1000, height: 700 },
      maximized: false,
      minWidth: 900,
      minHeight: 600
    })
  })

  it('保存尺寸小于最小尺寸时回到最小尺寸；大于工作区时夹到工作区', () => {
    const savedSmall = { x: 100, y: 100, width: 500, height: 400, maximized: false }
    expect(resolveAgentWindowPlacement(savedSmall, [primary], primary).bounds).toMatchObject({
      width: 900,
      height: 600
    })
    const savedHuge = { x: 0, y: 0, width: 4000, height: 3000, maximized: false }
    expect(resolveAgentWindowPlacement(savedHuge, [primary], primary).bounds).toMatchObject({
      x: 0,
      y: 0,
      width: 1440,
      height: 900
    })
  })

  it('工作区比最小尺寸还小：不产生负坐标，尺寸收到工作区', () => {
    const tiny = { x: 10, y: 20, width: 700, height: 500 }
    const resolvedTiny = resolveAgentWindowPlacement(null, [tiny], tiny)
    expect(resolvedTiny.bounds).toEqual({ x: 10, y: 20, width: 700, height: 500 })
    expect({ minWidth: resolvedTiny.minWidth, minHeight: resolvedTiny.minHeight }).toEqual({ minWidth: 700, minHeight: 500 })
    const saved = { x: 9999, y: 9999, width: 1180, height: 812, maximized: false }
    const resolvedSaved = resolveAgentWindowPlacement(saved, [tiny], tiny)
    expect(resolvedSaved.bounds).toEqual({ x: 10, y: 20, width: 700, height: 500 })
    expect({ minWidth: resolvedSaved.minWidth, minHeight: resolvedSaved.minHeight }).toEqual({ minWidth: 700, minHeight: 500 })
  })
})

describe('主窗位置尺寸恢复（与独立窗口共用同一套夹取逻辑）', () => {
  it('默认 1280×820 在主屏居中；最小尺寸 960×600', () => {
    expect(resolveWindowPlacement(null, [primary], primary, MAIN_WINDOW_PROFILE)).toEqual({
      bounds: { x: 80, y: 40, width: 1280, height: 820 },
      maximized: false,
      minWidth: 960,
      minHeight: 600
    })
  })

  it('主窗越界后夹回工作区并保留最大化状态', () => {
    const saved = { x: 1300, y: 800, width: 1400, height: 900, maximized: true }
    expect(resolveWindowPlacement(saved, [primary], primary, MAIN_WINDOW_PROFILE)).toEqual({
      bounds: { x: 40, y: 0, width: 1400, height: 900 },
      maximized: true,
      minWidth: 960,
      minHeight: 600
    })
  })
})
