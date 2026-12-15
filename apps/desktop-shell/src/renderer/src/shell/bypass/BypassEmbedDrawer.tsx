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
 * ① **这一档没有开合过渡**（`motion={false}`）：面板一打开就在终值位置，所以等**一帧布局**就量，
 *    不需要「矩形稳定两帧」也不需要任何时限兜底——那些都是给动画留的，留着就是「还有动画」的证据。
 *    为什么必须无过渡：里面是原生子视图，它跟不上 HTML 过渡；有过渡就只能靠「等多久」去赌。
 * ② **关之前先藏**：`onClose` 里先把宿主置为不持有 → Surface 报 0×0（主进程 `setVisible(false)`），
 *    再关。等关完再藏，视图会跟着收起的面板停在半空。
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

/**
 * 面板打开后等**一帧**再挂视图：这一帧只是让浏览器完成这次布局（面板已是终值尺寸/位置，
 * 没有过渡要等）。到此为止——不再有「稳定两帧」「800ms 兜底」这类给动画留的判据。
 */
export const BYPASS_DRAWER_LAYOUT_FRAMES = 1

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

  // ① 打开后等一帧布局就挂（这一档没有过渡，见头注；不再有稳定帧/时限兜底）。
  useEffect(() => {
    if (!open) {
      setSettled(false)
      return
    }
    let frame = 0
    let framesLeft = BYPASS_DRAWER_LAYOUT_FRAMES
    const tick = (): void => {
      framesLeft -= 1
      if (framesLeft > 0) {
        frame = requestAnimationFrame(tick)
        return
      }
      setSettled(true)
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

  /**
   * 打开前的焦点。关掉时浮钮**可能根本不存在**（产品没装、窄档、或这一页没有停靠位），
   * 那时原来的 `?.focus()` 是静默失败——焦点落回 `body`，键盘读者得从头再走一遍。
   * 所以记下触发它的那个元素，浮钮缺席时回它。
   */
  const triggerRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!open) return
    const active = typeof document === 'undefined' ? null : document.activeElement
    triggerRef.current = active instanceof HTMLElement ? active : null
  }, [open])

  const close = useCallback(() => {
    // 视图先藏、面板后收，才不会跟着滑出的面板停在半空（整页形态下没有聚焦样式要撤）。
    void window.platform.bypassEmbed.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    setSettled(false)
    onClose()
    // ③ 焦点回那枚浮钮：它是打开这一层的入口，关掉后就该回那儿，不是 body。
    //    浮钮不存在时退回触发元素——两种都要落到一个真实可聚焦的节点上。
    const trigger = triggerRef.current
    queueMicrotask(() => {
      const dockButton = document.querySelector<HTMLElement>('[data-agent-floating-button]')
      if (dockButton !== null) {
        dockButton.focus()
        return
      }
      if (trigger !== null && trigger.isConnected) trigger.focus()
    })
  }, [onClose])

  return (
    <Drawer
      className="bypass-embed-drawer"
      bodyClassName="bypass-embed-drawer__body"
      contentPadding="flush"
      // 里面是一整页，窄档会换成它自己的另一种排版（它自己的断点 684）——所以给宽的那一档。
      mode="modal"
      // 里面挂原生子视图：HTML 过渡它跟不了，且坐标必须在终值上——所以这一档直接关掉过渡。
      motion={false}
      size="full"
      open={open}
      onClose={close}
      resolveText={(key) => (key === BYPASS_DRAWER_TITLE_KEY ? platformText[language].nav.bypass : '')}
      titleKey={BYPASS_DRAWER_TITLE_KEY}
    >
      <div className="bypass-embed-drawer__fill" ref={fillRef}>
        <BypassEmbedSurface className="bypass-embed-drawer__surface" hosting={hosting} language={language} owner="drawer" />
      </div>
    </Drawer>
  )
}
