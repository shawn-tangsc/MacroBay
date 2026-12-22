import { useCallback, useState } from 'react'

import { registerCapabilitySurfacesPort } from '@platform/agent-hall/contracts/capabilitySurfaces'
import {
  currentHallSurfacesPort,
  hallSurfaceEntryOf,
  type HallSurfaceDeclaration
} from '@platform/agent-hall/contracts/surfaces'

/**
 * 壳内按能力打开 surface 抽屉的单一份解析 + 宿主状态。
 *
 * 渲染层本就该在启动装配时注册能力 surface 端口；若所在进程尚未注册，这里按生成的
 * 能力注册表补一次（幂等，已注册绝不覆盖）。殿头 `AgentHallContainer` 与首页入口
 * `AppShellView` 共用本 hook，避免各自维护一份「声明 → 抽屉」状态。
 */
export type CapabilitySurfaceHostState = Readonly<{
  declaration: HallSurfaceDeclaration
  returnFocusTo: HTMLElement | null
}>

function ensureCapabilitySurfacesPort(): void {
  if (currentHallSurfacesPort() !== undefined) return
  registerCapabilitySurfacesPort()
}

export function useCapabilitySurfaceHost(): Readonly<{
  surface: CapabilitySurfaceHostState | null
  openSurface: (declaration: HallSurfaceDeclaration, trigger?: HTMLElement | null) => void
  openCapabilitySurface: (capabilityId: string, trigger?: HTMLElement | null) => boolean
  closeSurface: () => void
}> {
  ensureCapabilitySurfacesPort()
  const [surface, setSurface] = useState<CapabilitySurfaceHostState | null>(null)
  const openSurface = useCallback((declaration: HallSurfaceDeclaration, trigger?: HTMLElement | null): void => {
    setSurface({ declaration, returnFocusTo: trigger ?? null })
  }, [])
  const openCapabilitySurface = useCallback((capabilityId: string, trigger?: HTMLElement | null): boolean => {
    const entry = hallSurfaceEntryOf(capabilityId)
    if (entry.state !== 'open') return false
    setSurface({ declaration: entry.surface, returnFocusTo: trigger ?? null })
    return true
  }, [])
  const closeSurface = useCallback(() => { setSurface(null) }, [])
  return { surface, openSurface, openCapabilitySurface, closeSurface }
}
