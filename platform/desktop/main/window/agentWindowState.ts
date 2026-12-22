import type { WindowPlacement } from '../../../settings/schema/appSettings'

export const AGENT_WINDOW_DEFAULT_WIDTH = 1180
export const AGENT_WINDOW_DEFAULT_HEIGHT = 812
export const AGENT_WINDOW_MIN_WIDTH = 900
export const AGENT_WINDOW_MIN_HEIGHT = 600
export const AGENT_WINDOW_SAVE_DEBOUNCE_MS = 500

export const MAIN_WINDOW_DEFAULT_WIDTH = 1280
export const MAIN_WINDOW_DEFAULT_HEIGHT = 820
export const MAIN_WINDOW_MIN_WIDTH = 960
export const MAIN_WINDOW_MIN_HEIGHT = 600

export type AgentWindowBounds = Readonly<{ x: number; y: number; width: number; height: number }>
export type AgentWindowWorkArea = Readonly<{ id?: number; x: number; y: number; width: number; height: number }>

export type WindowPlacementProfile = Readonly<{
  defaultWidth: number
  defaultHeight: number
  minWidth: number
  minHeight: number
}>

export type ResolvedAgentWindowPlacement = Readonly<{
  bounds: AgentWindowBounds
  maximized: boolean
  /** 该屏允许的最小尺寸（小于默认最小尺寸时收到工作区，工厂的 minWidth/minHeight 必须用同一份）。 */
  minWidth: number
  minHeight: number
}>

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function minSizeOf(area: AgentWindowWorkArea, profile: WindowPlacementProfile): { minWidth: number; minHeight: number } {
  return {
    minWidth: Math.min(profile.minWidth, Math.round(area.width)),
    minHeight: Math.min(profile.minHeight, Math.round(area.height))
  }
}

function fitSize(
  width: number,
  height: number,
  area: AgentWindowWorkArea,
  profile: WindowPlacementProfile
): { width: number; height: number } {
  const { minWidth, minHeight } = minSizeOf(area, profile)
  return {
    width: clamp(Math.round(width), minWidth, Math.max(minWidth, Math.round(area.width))),
    height: clamp(Math.round(height), minHeight, Math.max(minHeight, Math.round(area.height)))
  }
}

function centered(area: AgentWindowWorkArea, width: number, height: number): AgentWindowBounds {
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height
  }
}

function overlapArea(a: AgentWindowWorkArea, b: AgentWindowWorkArea): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/**
 * 把上次保存的位置尺寸夹回可见工作区：
 * - 没存过：默认尺寸在主屏工作区居中；
 * - 存过：选与保存矩形重叠面积最大的那块屏（多屏也能回到原来那块），尺寸夹到不超过工作区、不小于最小尺寸，
 *   位置夹进该工作区；
 * - 保存的矩形与所有屏都不相交（拔掉副屏/改分辨率）：放弃原坐标，按保存尺寸在主屏居中。
 */
export function resolveWindowPlacement(
  saved: WindowPlacement | null,
  workAreas: readonly AgentWindowWorkArea[],
  primary: AgentWindowWorkArea,
  profile: WindowPlacementProfile
): ResolvedAgentWindowPlacement {
  if (saved === null) {
    const size = fitSize(profile.defaultWidth, profile.defaultHeight, primary, profile)
    return { bounds: centered(primary, size.width, size.height), maximized: false, ...minSizeOf(primary, profile) }
  }
  const savedRect = { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
  let target: AgentWindowWorkArea | null = null
  if (saved.displayId !== undefined) {
    target = workAreas.find((area) => area.id === saved.displayId) ?? null
  }
  if (target === null) {
    let best = 0
    for (const area of workAreas) {
      const overlap = overlapArea(savedRect, area)
      if (overlap > best) {
        best = overlap
        target = area
      }
    }
  }
  if (target === null) {
    const size = fitSize(saved.width, saved.height, primary, profile)
    return { bounds: centered(primary, size.width, size.height), maximized: saved.maximized, ...minSizeOf(primary, profile) }
  }
  const size = fitSize(saved.width, saved.height, target, profile)
  return {
    bounds: {
      x: clamp(Math.round(saved.x), Math.round(target.x), Math.round(target.x + target.width - size.width)),
      y: clamp(Math.round(saved.y), Math.round(target.y), Math.round(target.y + target.height - size.height)),
      width: size.width,
      height: size.height
    },
    maximized: saved.maximized,
    ...minSizeOf(target, profile)
  }
}

const AGENT_WINDOW_PROFILE: WindowPlacementProfile = {
  defaultWidth: AGENT_WINDOW_DEFAULT_WIDTH,
  defaultHeight: AGENT_WINDOW_DEFAULT_HEIGHT,
  minWidth: AGENT_WINDOW_MIN_WIDTH,
  minHeight: AGENT_WINDOW_MIN_HEIGHT
}

export const MAIN_WINDOW_PROFILE: WindowPlacementProfile = {
  defaultWidth: MAIN_WINDOW_DEFAULT_WIDTH,
  defaultHeight: MAIN_WINDOW_DEFAULT_HEIGHT,
  minWidth: MAIN_WINDOW_MIN_WIDTH,
  minHeight: MAIN_WINDOW_MIN_HEIGHT
}

export function resolveAgentWindowPlacement(
  saved: WindowPlacement | null,
  workAreas: readonly AgentWindowWorkArea[],
  primary: AgentWindowWorkArea
): ResolvedAgentWindowPlacement {
  return resolveWindowPlacement(saved, workAreas, primary, AGENT_WINDOW_PROFILE)
}
