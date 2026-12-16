import type { AgentWindowPlacement } from '../../../settings/schema/appSettings'

export const AGENT_WINDOW_DEFAULT_WIDTH = 1180
export const AGENT_WINDOW_DEFAULT_HEIGHT = 812
export const AGENT_WINDOW_MIN_WIDTH = 900
export const AGENT_WINDOW_MIN_HEIGHT = 600
export const AGENT_WINDOW_SAVE_DEBOUNCE_MS = 500

export type AgentWindowBounds = Readonly<{ x: number; y: number; width: number; height: number }>
export type AgentWindowWorkArea = Readonly<{ x: number; y: number; width: number; height: number }>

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

function minSizeOf(area: AgentWindowWorkArea): { minWidth: number; minHeight: number } {
  return {
    minWidth: Math.min(AGENT_WINDOW_MIN_WIDTH, Math.round(area.width)),
    minHeight: Math.min(AGENT_WINDOW_MIN_HEIGHT, Math.round(area.height))
  }
}

function fitSize(width: number, height: number, area: AgentWindowWorkArea): { width: number; height: number } {
  const { minWidth, minHeight } = minSizeOf(area)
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
 * 把上次保存的位置尺寸夹回可见工作区（方案 §3.2）：
 * - 没存过：默认尺寸在主屏工作区居中；
 * - 存过：选与保存矩形重叠面积最大的那块屏（多屏也能回到原来那块），尺寸夹到不超过工作区、不小于最小尺寸，
 *   位置夹进该工作区；
 * - 保存的矩形与所有屏都不相交（拔掉副屏/改分辨率）：放弃原坐标，按保存尺寸在主屏居中。
 */
export function resolveAgentWindowPlacement(
  saved: AgentWindowPlacement | null,
  workAreas: readonly AgentWindowWorkArea[],
  primary: AgentWindowWorkArea
): ResolvedAgentWindowPlacement {
  if (saved === null) {
    const size = fitSize(AGENT_WINDOW_DEFAULT_WIDTH, AGENT_WINDOW_DEFAULT_HEIGHT, primary)
    return { bounds: centered(primary, size.width, size.height), maximized: false, ...minSizeOf(primary) }
  }
  const savedRect = { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
  let target: AgentWindowWorkArea | null = null
  let best = 0
  for (const area of workAreas) {
    const overlap = overlapArea(savedRect, area)
    if (overlap > best) {
      best = overlap
      target = area
    }
  }
  if (target === null) {
    const size = fitSize(saved.width, saved.height, primary)
    return { bounds: centered(primary, size.width, size.height), maximized: saved.maximized, ...minSizeOf(primary) }
  }
  const size = fitSize(saved.width, saved.height, target)
  return {
    bounds: {
      x: clamp(Math.round(saved.x), Math.round(target.x), Math.round(target.x + target.width - size.width)),
      y: clamp(Math.round(saved.y), Math.round(target.y), Math.round(target.y + target.height - size.height)),
      width: size.width,
      height: size.height
    },
    maximized: saved.maximized,
    ...minSizeOf(target)
  }
}
