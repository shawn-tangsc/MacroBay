import { useEffect, useRef, useState, type ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import dogHeadUrl from './assets/dog-head.png'
import dragonHeroUrl from './assets/dragon-hero.webp'
import dragonUiUrl from './assets/dragon-ui.png'
import goatHeadUrl from './assets/goat-head.png'
import monkeyHeadUrl from './assets/monkey-head.png'
import oxHeadUrl from './assets/ox-head.png'
import ratHeadUrl from './assets/rat-head.png'
import tigerHeadUrl from './assets/tiger-head.png'
import { startDragonWorkbenchLiveData } from './dragonWorkbenchLiveData'
import { DRAGON_WORKBENCH_STATIC_HTML } from './dragonWorkbenchStaticHtml'
import {
  mountDragonWorkbenchStaticController,
  type DragonWorkbenchDetail,
  type DragonWorkbenchStaticHandle
} from './dragonWorkbenchStaticController'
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
 * 抽屉正文保持设计稿不变，外层的遮罩 / 面板 / 标题栏 / 关闭键 / Esc / 回焦用平台 `SideDrawer`。
 */
export function DragonWorkbenchStaticView(): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<DragonWorkbenchStaticHandle | null>(null)
  const active = usePageActive()
  const [detail, setDetail] = useState<DragonWorkbenchDetail | null>(null)

  useEffect(() => {
    const node = rootRef.current
    if (node === null) return undefined
    // 静态 HTML 里的相对 assets 路径在应用路由下解析不到；用打包后的资源地址替换头像与立绘。
    const mark = node.querySelector<HTMLImageElement>('img.mark')
    if (mark !== null) mark.src = dragonUiUrl
    const hero = node.querySelector<HTMLImageElement>('img.hero')
    if (hero !== null) hero.src = dragonHeroUrl
    // 事件队列两列用丑牛 / 申猴官方立绘裁出的头部头像（只要一小块，不把整张立绘缩小）。
    const ox = node.querySelector<HTMLImageElement>('img[data-agent-avatar="ox"]')
    if (ox !== null) ox.src = oxHeadUrl
    const monkey = node.querySelector<HTMLImageElement>('img[data-agent-avatar="monkey"]')
    if (monkey !== null) monkey.src = monkeyHeadUrl
    const controller = mountDragonWorkbenchStaticController(node, {
      openDetail: (next) => { setDetail(next) },
      avatarUrl: (key) => ({ rat: ratHeadUrl, dog: dogHeadUrl, tiger: tigerHeadUrl, goat: goatHeadUrl })[key]
    })
    controllerRef.current = controller
    controller.setActive(active)
    const stopLiveData = startDragonWorkbenchLiveData(node)
    return () => {
      stopLiveData()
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
    <div ref={rootRef} className="dragon-wb" data-dragon-workbench="static">
      <div className="dragon-wb__static" dangerouslySetInnerHTML={{ __html: DRAGON_WORKBENCH_STATIC_HTML }} />
      {detail === null ? null : (
        <SideDrawer
          title={detail.title}
          placement="left"
          widthPx={560}
          onClose={() => { setDetail(null) }}
          returnFocusTo={detail.trigger}
          actions={<span className="tag gold">辰龙 · 事件驱动策略师</span>}
        >
          <div className="drawer-body" dangerouslySetInnerHTML={{ __html: detail.bodyHtml }} />
        </SideDrawer>
      )}
    </div>
  )
}
