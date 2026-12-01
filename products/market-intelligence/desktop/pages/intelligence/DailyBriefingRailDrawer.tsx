import { useEffect, useRef, type ReactNode } from 'react'
import { PanelLeft, X } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'

import { leftDrawerWheelAction } from './dailyBriefingRailDrawerGesture'

/**
 * 日报页的左抽屉：期次列表搬进这里（用户 2026-12-01：窄档上下堆叠不行，要左侧抽屉）。
 *
 * 三个入口与「AI 分析与舆情」抽屉同一套手感（那是平台的既有实现，不是新发明）：
 * 1. **把手**——主入口，也是唯一能被看见的入口：真 `<button>` + 可访问名、竖直居中、悬停变亮、
 *    键盘可聚焦。两个档位都渲染（宽档也允许把列表临时收起看全幅）。
 * 2. **触控板两指往右滑**——方向镜像自右抽屉；阈值与占比用它的同一份常量（见 `dailyBriefingRailDrawer.ts`）。
 * 3. **指针从左缘拖**——起手区 0–24px，与右抽屉同值。
 *
 * 关闭：Esc、点遮罩、反向滑。关闭后焦点回到把手——不然键盘读者会掉到 body。
 *
 * 遮罩只在窄档：宽档下正文是压缩让位（列表收起、正文占回那一栏），不是模态盖住。
 */
const RAIL_DRAWER_CLOSE_KEY = 'pages.intelligence.portal.dashboard.dailyBriefing.railDrawerClose'

export function DailyBriefingRailDrawer({ children, narrow, onOpenChange, open, text }: Readonly<{
  /** 期次列表（照搬，不在这里重新设计）。 */
  children: ReactNode
  /** 窄档（≤1084）才有遮罩；宽档是让位不是模态。 */
  narrow: boolean
  onOpenChange: (open: boolean) => void
  open: boolean
  text: Readonly<{ openLabel: string; title: string; closeLabel: string }>
}>): React.ReactElement {
  const gripRef = useRef<HTMLButtonElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(open)

  // 焦点跟着抽屉走：开着时进抽屉（关闭键），关掉时回把手。键盘读者不会掉到 body。
  useEffect(() => {
    if (open) closeRef.current?.focus()
    else if (wasOpen.current) gripRef.current?.focus()
    wasOpen.current = open
  }, [open])

  // Esc 关闭。只在开着时挂监听，关着时不吞键。
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onOpenChange(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  // 触控板两指横扫：方向镜像（往右开）。阈值与占比来自右抽屉那一份常量。
  useEffect(() => {
    let session: import('./analysisDrawerDrag').WheelSession | undefined
    const onWheel = (event: WheelEvent): void => {
      if (startsInHorizontalScroller(event.target)) { session = undefined; return }
      const decision = leftDrawerWheelAction(session, { deltaX: event.deltaX, deltaY: event.deltaY, now: Date.now(), open })
      session = decision.session
      if (decision.action === 'none') return
      // 到阈值这一发才拦：之前不拦，页面照常滚。
      event.preventDefault()
      session = undefined
      onOpenChange(decision.action === 'open')
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [open, onOpenChange])

  return <>
    {/* 把手：可发现的主入口，**左侧垂直居中的悬浮 icon**（用户 2026-12-02：不要那根条，要一枚浮着的图标）。
        悬浮在内容之上，不占布局、不撑行、不横贯；两档都渲染。 */}
    <button
      aria-expanded={open}
      aria-label={text.openLabel}
      className="mi-daily-briefing__rail-grip"
      data-briefing-rail-grip="true"
      inert={open}
      onClick={() => onOpenChange(true)}
      ref={gripRef}
      type="button"
    ><PanelLeft aria-hidden="true" size={13} strokeWidth={1.9} /></button>
    {open && narrow
      ? <div aria-hidden="true" className="mi-daily-briefing__rail-scrim" data-briefing-rail-scrim="true" onClick={() => onOpenChange(false)} />
      : null}
    {/* 抽屉**常在树上**：期次列表住在这里，所以列表不必在两个家之间来回挂。
        **关闭的语义按档位分开**（界面设计 2026-12-01）：宽档关着的时候它就是页面上的左栏——看得见、
        点得到、Tab 进得去、读屏念得出；窄档关着的时候它在左缘外，整个不可达。
        一个 `inert={!open}` 通吃两档，会让宽档那一栏「看得见却点不到」——那是主路径（挑往期）。 */}
    <aside
      {...(open ? { 'aria-labelledby': 'mi-briefing-rail-title', role: 'dialog' } : {})}
      {...(!open && narrow ? { 'aria-hidden': 'true' as const } : {})}
      className="mi-daily-briefing__rail-drawer"
      data-briefing-rail-drawer="true"
      data-open={open}
      data-tier={narrow ? 'narrow' : 'wide'}
      /* 不可达只在「关着且窄档」时成立；开着两档都可交互，宽档关着也可交互。
         窄档不写 `aria-modal`：遮罩是页面内的 `absolute; inset: 0`，盖不住左侧 52px 图标栏，
         那排图标仍可点——写 `aria-modal` 就是承诺「外面全不可达」，与事实相反（与 AI 抽屉一致，靠 inert 划界）。 */
      inert={!open && narrow}
    >
      {open ? <header className="mi-daily-briefing__rail-drawer-head">
        <h2 id="mi-briefing-rail-title">{text.title}</h2>
        {/* 读屏名走文案表那一句：解析器必须按**键**返回（零参解析器是门禁明令禁止的形状）。 */}
        <IconButton
          ariaLabelKey={RAIL_DRAWER_CLOSE_KEY}
          icon={X}
          onSelect={() => onOpenChange(false)}
          ref={closeRef}
          resolveText={(key) => (key === RAIL_DRAWER_CLOSE_KEY ? text.closeLabel : '')}
          size="md"
        />
      </header> : null}
      <div className="mi-daily-briefing__rail-drawer-body">{children}</div>
    </aside>
  </>
}

/** 起点在横向可滚容器里：那一片自己管横滑，整段不抢（与右抽屉同一条排除）。 */
function startsInHorizontalScroller(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null
  while (node) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflowX = window.getComputedStyle(node).overflowX
      if (overflowX === 'auto' || overflowX === 'scroll') return true
    }
    node = node.parentElement
  }
  return false
}
