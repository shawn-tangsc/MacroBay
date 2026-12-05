import { useCallback, useEffect, useRef, useState } from 'react'

import type { ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { platformText } from '../../i18n/platformText'
import { BypassEmbedSurface } from './BypassEmbedSurface'
import { claimBypassEmbedHost, releaseBypassEmbedHost } from './bypassEmbedOwnership'

import type { AppLanguage } from '@platform/settings/schema/appSettings'

import './bypassEmbedDrawer.css'

/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 看板上那颗智能体浮钮点开的东西：**一个右滑抽屉，里面承载「AI（直连）」那份原生视图**。
 * 不切页签、不离开看板（用户 2026-12-05 定）。
 *
 * ## 三条时序，写在实现里因为不写一定出这三种难看
 *
 * ① **滑入动画期间不挂视图**：动画里挂上去，视图已在最终位置、面板还在动，看着像「浮着的一块」。
 *    所以等 body 矩形**稳定两帧**（或 800ms 兜底）再 attach。平台 `Drawer` 不透传
 *    `afterOpenChange`，所以按矩形稳定判，不按固定时长猜——它改动画时长我们不会跟着错。
 * ② **关之前先藏**：`onClose` 里先把宿主置为不持有 → Surface 报 0×0（主进程 `setVisible(false)`），
 *    再走关闭动画。等动画结束再藏，视图会跟着滑出的面板停在半空。
 * ③ **只藏不销毁**：关掉不杀视图、不停进程；再打开秒开。
 *
 * ## 像素归属（原生视图永远压在网页上面）
 *
 * 头部（标题 + 关闭钮）与遮罩都在视图矩形之外：矩形只占 `body`，`header` 是它的兄弟节点，
 * 遮罩是 portal 最外层。`footer` 一律不给——底部按钮会正好落在视图边缘上，最容易被盖。
 *
 * ## 做不到的（别承诺）
 *
 * 视图的圆角、阴影、被抽屉边缘裁切：原生子视图不吃 HTML 裁剪。所以这个抽屉会比普通抽屉「方」。
 */

/** 平台 Drawer 的标题键：文案与左侧菜单同名（里面那一页自己会写角色名，同一屏不重复）。 */
export const BYPASS_DRAWER_TITLE_KEY = 'nav.bypass'

/** 矩形稳定判据：同一组取整坐标连续两帧不变，就认为动画停了。 */
export function rectKeyOf(rect: { x: number; y: number; width: number; height: number } | undefined): string {
  return rect === undefined
    ? ''
    : `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`
}

export const BYPASS_DRAWER_SETTLE_FRAMES = 2
export const BYPASS_DRAWER_SETTLE_LIMIT_MS = 800

export type BypassEmbedDrawerProps = {
  language: AppLanguage
  open: boolean
  onClose: () => void
}

export function BypassEmbedDrawer({ language, open, onClose }: BypassEmbedDrawerProps): ReactElement {
  const fillRef = useRef<HTMLDivElement | null>(null)
  const [settled, setSettled] = useState(false)
  const [hosting, setHosting] = useState(false)
  /**
   * 聚焦模式（只显示会话）的开关：**这里只调通道，注入/撤销在内核里**（打包线 2026-12-05）。
   *
   * 用 ref 记账是为了「每次转变只调一次」：关闭路径会先显式撤一次，随后 effect 清理还会走到
   * 同一个出口——记账之后那次就是 no-op，不会变成两次 IPC、也不会让用例数不清。
   */
  const focused = useRef(false)
  const setFocus = useCallback((next: boolean) => {
    if (focused.current === next) return
    focused.current = next
    void window.platform.bypassEmbed.focus(next).catch(() => undefined)
  }, [])

  // ① 等矩形稳定再挂视图（见头注）。关闭时立刻置 false，让 ② 的「先藏」成立。
  useEffect(() => {
    if (!open) {
      setSettled(false)
      return
    }
    let frame = 0
    let last = ''
    let stable = 0
    const startedAt = performance.now()
    const tick = (): void => {
      const key = rectKeyOf(fillRef.current?.getBoundingClientRect())
      if (key !== '' && key === last) stable += 1
      else stable = 0
      last = key
      if (stable >= BYPASS_DRAWER_SETTLE_FRAMES || performance.now() - startedAt > BYPASS_DRAWER_SETTLE_LIMIT_MS) {
        setSettled(true)
        return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [open])

  // 拿到视图的持有权（抽屉优先，可以抢占页签）；交还时只释放自己那一份。
  useEffect(() => {
    if (!settled) return
    claimBypassEmbedHost('drawer', { preempt: true })
    setHosting(true)
    // 「抽屉真正打开之后」才开聚焦（不是点击那一刻）：视图还没挂上时注入等于给页签换样式。
    setFocus(true)
    return () => {
      setHosting(false)
      releaseBypassEmbedHost('drawer')
      // 卸载或被抢占时兜底撤销；正常关闭路径已经先撤过，这里是 no-op。
      setFocus(false)
    }
  }, [settled, setFocus])

  const close = useCallback(() => {
    // 顺序：**先撤聚焦，再藏视图，最后收面板**。带着聚焦样式回去，页签那边会少一栏；
    // 而视图先藏、面板后收，才不会跟着滑出的面板停在半空。
    setFocus(false)
    void window.platform.bypassEmbed.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    setSettled(false)
    onClose()
    // ③ 焦点回那枚浮钮：它是打开这一层的入口，关掉后就该回那儿，不是 body。
    queueMicrotask(() => {
      document.querySelector<HTMLElement>('[data-agent-floating-button]')?.focus()
    })
  }, [onClose, setFocus])

  return (
    <Drawer
      className="bypass-embed-drawer"
      bodyClassName="bypass-embed-drawer__body"
      contentPadding="flush"
      // 里面是一整页，窄档会换成它自己的另一种排版（它自己的断点 684）——所以给宽的那一档。
      mode="modal"
      size="full"
      open={open}
      onClose={close}
      resolveText={(key) => (key === BYPASS_DRAWER_TITLE_KEY ? platformText[language].nav.bypass : '')}
      titleKey={BYPASS_DRAWER_TITLE_KEY}
    >
      <div className="bypass-embed-drawer__fill" ref={fillRef}>
        <BypassEmbedSurface className="bypass-embed-drawer__surface" hosting={hosting} language={language} />
      </div>
    </Drawer>
  )
}
