/**
 * 主窗与独立 Agent 窗口共用的位置尺寸设置：形状、归一与默认值。
 * 放在单独文件里是因为 appSettings.ts 已到体积门禁上限。
 */

/**
 * 窗口上次关闭时的位置与尺寸；`placement` 为 `null` 表示还没记过。
 */
export type WindowPlacement = {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
  /**
   * 关闭时窗口实际所在显示屏的 id。最大化窗口在 macOS 上 `getNormalBounds()` 可能返回它最大化前的
   * 旧屏坐标，所以恢复时优先按这个 id 找屏，而不是只按坐标重叠猜。
   */
  displayId?: number
}

export type AgentWindowSettings = {
  placement: WindowPlacement | null
}

export function createDefaultAgentWindowSettings(): AgentWindowSettings {
  return { placement: null }
}

function normalizeWindowPlacement(value: unknown): WindowPlacement | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  const finite = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null
  const x = finite(p.x)
  const y = finite(p.y)
  const width = finite(p.width)
  const height = finite(p.height)
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) {
    return null
  }
  const displayId = typeof p.displayId === 'number' && Number.isFinite(p.displayId) ? p.displayId : undefined
  return {
    x,
    y,
    width,
    height,
    maximized: p.maximized === true,
    ...(displayId === undefined ? {} : { displayId })
  }
}

export function normalizeAgentWindowSettings(
  value: unknown,
  defaults: AgentWindowSettings = createDefaultAgentWindowSettings()
): AgentWindowSettings {
  if (!value || typeof value !== 'object') return defaults
  const candidate = value as { placement?: unknown }
  // 始终以 defaults 回填其余字段：新增第二个字段后，一次位置保存不能把新字段抹回默认值。
  return { ...defaults, placement: normalizeWindowPlacement(candidate.placement) }
}

/** 主窗上次关闭时的位置与尺寸（与独立 Agent 窗口同一套形状与夹取逻辑）。 */
export type MainWindowSettings = {
  placement: WindowPlacement | null
}

export function createDefaultMainWindowSettings(): MainWindowSettings {
  return { placement: null }
}

export function normalizeMainWindowSettings(
  value: unknown,
  defaults: MainWindowSettings = createDefaultMainWindowSettings()
): MainWindowSettings {
  if (!value || typeof value !== 'object') return defaults
  const candidate = value as { placement?: unknown }
  return { ...defaults, placement: normalizeWindowPlacement(candidate.placement) }
}
