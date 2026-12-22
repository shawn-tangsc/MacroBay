import type { ReactElement } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { SurfaceHost, type SurfaceLoaders } from './SurfaceHost'
import type { CapabilitySurfaceHostState } from './useCapabilitySurfaceHost'

/**
 * 能力 surface 抽屉的共用宿主：殿与首页入口都只渲染这一只，装载/失败/错误边界复用 `SurfaceHost`。
 */
export function CapabilitySurfaceHost(props: Readonly<{
  surface: CapabilitySurfaceHostState | null
  language: AppLanguage
  onClose: () => void
  loaders?: SurfaceLoaders
}>): ReactElement | null {
  const { surface, language, onClose, loaders } = props
  if (surface === null) return null
  return (
    <SurfaceHost
      surface={surface.declaration}
      language={language}
      onClose={onClose}
      {...(surface.returnFocusTo === null ? {} : { returnFocusTo: surface.returnFocusTo })}
      {...(loaders === undefined ? {} : { loaders })}
    />
  )
}
