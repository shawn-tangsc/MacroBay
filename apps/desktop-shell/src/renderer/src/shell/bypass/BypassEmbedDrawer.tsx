import { useCallback, useEffect, useRef, useState } from 'react'

import type { ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { platformText } from '../../i18n/platformText'
import { BypassEmbedSurface } from './BypassEmbedSurface'
import { claimBypassEmbedHost, releaseBypassEmbedHost, requestBypassEmbedDrawer } from './bypassEmbedOwnership'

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
/**
 * 「停稳」不许只看两帧相同：antd 的抽屉是**下一帧才开始**位移的，头两帧矩形还在起点（窗口外），
 * 会立刻被判成稳定 → 在动画起点就 attach（2026-12-05 真机 x=1080 就是这么来的）。
 * 所以再要一个最短等待：短于它，一律不算停稳。350 覆盖 antd 默认 0.3s 的开合时长。
 */
export const BYPASS_DRAWER_SETTLE_MIN_MS = 350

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
   * **用户 2026-12-05 定：抽屉里给整页 DSH，不做聚焦模式**（不去藏它的侧栏）。
   *
   * 所以这里**不再调用** `bypassEmbed.focus(...)`；通道与内核仍留在主进程（已验证、将来要
   * 「只显示会话」时还能用），只是当前没有调用者。看到这段别以为是漏了——恢复只需在下面
   * 打开/关闭两处各加一次 `focus(true/false)`。
   */

  /**
   * 抽屉一开就先登记「抽屉要开」——比抢持有权早一步。
   * 页签看到这个信号就不再认领、也不再挂 Surface，于是它那一路的 0×0 从源头消失
   * （2026-12-05 真机：页签每 4 秒报一次 0×0，把抽屉的视图反复藏掉）。
   */
  useEffect(() => {
    requestBypassEmbedDrawer(open)
    return () => {
      // 关到底才撤销：关闭动画期间页签也不许回来抢。
      requestBypassEmbedDrawer(false)
    }
  }, [open])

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
      const elapsed = performance.now() - startedAt
      if (elapsed < BYPASS_DRAWER_SETTLE_MIN_MS) {
        frame = requestAnimationFrame(tick)
        return
      }
      if (stable >= BYPASS_DRAWER_SETTLE_FRAMES || elapsed > BYPASS_DRAWER_SETTLE_LIMIT_MS) {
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
    return () => {
      setHosting(false)
      releaseBypassEmbedHost('drawer')
    }
  }, [settled])

  const close = useCallback(() => {
    // 视图先藏、面板后收，才不会跟着滑出的面板停在半空（整页形态下没有聚焦样式要撤）。
    void window.platform.bypassEmbed.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    setSettled(false)
    onClose()
    // ③ 焦点回那枚浮钮：它是打开这一层的入口，关掉后就该回那儿，不是 body。
    queueMicrotask(() => {
      document.querySelector<HTMLElement>('[data-agent-floating-button]')?.focus()
    })
  }, [onClose])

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
        <BypassEmbedSurface className="bypass-embed-drawer__surface" hosting={hosting} language={language} role="drawer" />
      </div>
    </Drawer>
  )
}
