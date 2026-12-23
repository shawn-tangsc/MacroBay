import { useEffect, useRef, type ReactElement } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import dragonHeroUrl from './assets/dragon-hero.webp'
import dragonUiUrl from './assets/dragon-ui.png'
import { DRAGON_WORKBENCH_STATIC_HTML } from './dragonWorkbenchStaticHtml'
import { mountDragonWorkbenchStaticController, type DragonWorkbenchStaticHandle } from './dragonWorkbenchStaticController'
import './dragonWorkbench.css'
import './dragonWorkbench.sections.css'
import './dragonWorkbench.layout.css'
import './dragonWorkbench.details.css'
import './dragonWorkbench.part5.css'
import './dragonWorkbench.part6.css'
import './dragonWorkbench.part7.css'

/**
 * 辰龙工作台 · 第一阶段静态版（按 12-24 桌面设计稿 1:1）。
 * 示例内容只作版式占位，不进入接口/快照；后续逐块接真实读口。
 */
export function DragonWorkbenchStaticView(): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<DragonWorkbenchStaticHandle | null>(null)
  const active = usePageActive()

  useEffect(() => {
    const node = rootRef.current
    if (node === null) return undefined
    // 静态 HTML 里的相对 assets 路径在应用路由下解析不到；用打包后的资源地址替换头像与立绘。
    const mark = node.querySelector<HTMLImageElement>('img.mark')
    if (mark !== null) mark.src = dragonUiUrl
    const hero = node.querySelector<HTMLImageElement>('img.hero')
    if (hero !== null) hero.src = dragonHeroUrl
    const controller = mountDragonWorkbenchStaticController(node)
    controllerRef.current = controller
    controller.setActive(active)
    return () => {
      controllerRef.current = null
      controller.destroy()
    }
    // The controller owns the static DOM subtree; it mounts once and activity is forwarded by the next effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    controllerRef.current?.setActive(active)
  }, [active])

  return (
    <div
      ref={rootRef}
      className="dragon-wb"
      data-dragon-workbench="static"
      dangerouslySetInnerHTML={{ __html: DRAGON_WORKBENCH_STATIC_HTML }}
    />
  )
}
