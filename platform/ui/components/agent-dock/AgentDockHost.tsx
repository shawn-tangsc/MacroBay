import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement, type ReactNode } from 'react'

import { Bot, X } from 'lucide-react'

import { ConfigProvider } from 'antd'

import { IconButton } from '../icon-button'
import { AGENT_DOCK_CLOSE_KEY, useAgentDockText } from './agentDockText'
import {
  getAgentDockSnapshot,
  selectAgentDockContent,
  subscribeAgentDockContent
} from './agentDockRegistry'

import './agentDock.css'

/**
 * 全局 Agent 停靠位：右下角那颗浮钮与它打开的面板。
 *
 * Owner: platform/ui/components/agent-dock。规格与边界：
 * `docs-private/10-development/global-agent-dock-decision-2026-12-06.md`、`docs/development/agent-dock.md`。
 *
 * ## 为什么 chrome 在平台
 *
 * 浮钮不是一颗按钮：拖动与钳制、贴边摆放、开着不渲染圆钮、关掉回焦、`aria-expanded`、
 * 与模态层的让位关系，这一整套照抄一遍就会漂。产品只把「正文 + 图标 + 读屏名」注册进来。
 *
 * ## 没有注册 = 什么都不渲染
 *
 * 停靠位是产品能力的入口，不是平台的固定装饰：产品没装、没启用、没注册，这里就返回 `null`
 * ——**不占位、不留空壳、也不渲染一颗点不动的按钮**。删除 `products/<id>` 之后平台照常启动，
 * 只是这个位置不再出现。
 *
 * ## 与模态层的分工（不是猜的，是层级事实）
 *
 * 宿主画在页面内容之上、antd 模态层（1000）**之下**：模态一开，遮罩自然盖住它、点不到，
 * 焦点也被模态的焦点陷阱收走。所以这里不监听「有没有模态打开」，也不要求调用点传
 * `suppressed`——把 z 放在正确的那一层，让位是结构性的，不是每个调用点记得做的一件事。
 *
 * ## 窄档
 *
 * 窄档的形态是底部上滑抽屉，它的高度形状（84% / 800 档 88%）是产品与界面谈过的，平台
 * `Drawer` 表达不了；按架构师 §6 的建议分两笔——本笔先落宽档。窄档这里**什么都不渲染**，
 * 免得和产品侧那一版同时出现两个入口。
 */

/** 浮钮的边长，拖动钳制要拿它当数用。 */
const BUTTON_SIZE = 56
const MARGIN = 16
/** 面板与浮钮之间的缝。 */
const PANEL_GAP = 12
/** 位移小于这个数就算「没拖」，松手仍然算一次点击。 */
const DRAG_THRESHOLD = 3

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum))
}

/**
 * 面板贴着浮钮摆，用**视口边缘**算而不是量面板自身尺寸：量出来的尺寸会随 CSS（`78vh`）漂，
 * 而代码里的常量不知道那个数——过去面板「飘在按钮外面」就是这种漂移。
 */
function panelPlacement(position: { x: number; y: number }, viewport: { width: number; height: number }): CSSProperties {
  const lowerHalf = position.y > viewport.height / 2
  const rightHalf = position.x > viewport.width / 2
  return {
    ...(lowerHalf
      ? { bottom: viewport.height - position.y + PANEL_GAP, top: 'auto' }
      : { top: position.y + BUTTON_SIZE + PANEL_GAP, bottom: 'auto' }),
    ...(rightHalf
      ? { right: viewport.width - (position.x + BUTTON_SIZE), left: 'auto' }
      : { left: position.x, right: 'auto' })
  }
}

function defaultPosition(viewport: { width: number; height: number }): { x: number; y: number } {
  return { x: viewport.width - BUTTON_SIZE - MARGIN, y: viewport.height - BUTTON_SIZE - MARGIN }
}

function currentViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 }
  return { width: window.innerWidth, height: window.innerHeight }
}

export type AgentDockHostProps = Readonly<{
  /**
   * 当前页所属产品（内置页传 `null`）。宿主拿它挑那一份注册内容——
   * 「两个产品都注册」时只显示当前页这份，不叠加。
   */
  activeProductId: string | null
  /**
   * 窄档：本笔什么都不渲染（底部抽屉留在产品侧一个版本，见文件头注）。
   * 由调用方按页面容器宽度判，宿主不读 CSS 断点——窄档是形态切换，不是藏起来。
   */
  compact?: boolean
}>

export function AgentDockHost({ activeProductId, compact = false }: AgentDockHostProps): ReactElement | null {
  const entries = useSyncExternalStore(subscribeAgentDockContent, getAgentDockSnapshot, getAgentDockSnapshot)
  const content = selectAgentDockContent(entries, activeProductId)
  const t = useAgentDockText()

  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(() => defaultPosition(currentViewport()))
  const [returnFocus, setReturnFocus] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const dragged = useRef(false)
  const grab = useRef<{ dx: number; dy: number } | null>(null)

  const productId = content?.productId ?? null

  // 换产品就收起：一个停靠位同一时刻只有一份内容，把上一份的面板留在屏幕上就是两份。
  useEffect(() => {
    setOpen(false)
  }, [productId])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // 关掉后焦点回浮钮：浮钮在开着时不渲染，所以等它回到 DOM 再聚焦。
  useEffect(() => {
    if (open || !returnFocus) return
    button.current?.focus()
    setReturnFocus(false)
  }, [open, returnFocus])

  // 挂在 `null` 之前也要先把 hooks 跑完，所以这一条放在所有 hook 之后。
  if (content === null || compact) return null

  const label = content.resolveText(content.labelKey)
  const icon: ReactNode = content.icon ?? <Bot aria-hidden="true" size={18} />
  const change = (next: boolean): void => {
    if (!next) setReturnFocus(true)
    setOpen(next)
  }
  const move = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const held = grab.current
    if (!held) return
    const viewport = currentViewport()
    const next = {
      x: clamp(event.clientX - held.dx, MARGIN, viewport.width - BUTTON_SIZE - MARGIN),
      y: clamp(event.clientY - held.dy, MARGIN, viewport.height - BUTTON_SIZE - MARGIN)
    }
    if (Math.abs(next.x - position.x) > DRAG_THRESHOLD || Math.abs(next.y - position.y) > DRAG_THRESHOLD) {
      dragged.current = true
    }
    setPosition(next)
  }

  return (
    <>
      {open ? (
        <section
          aria-label={label}
          className="agent-dock__panel"
          data-agent-dock-panel=""
          role="dialog"
          style={panelPlacement(position, currentViewport())}>
          {/* 面板浮在 antd 抽屉之上，它自己的浮层（模型菜单、提示）要再高一层，否则点在面板后面。 */}
          <ConfigProvider theme={{ token: { zIndexPopupBase: 1500 } }}>
            <header className="agent-dock__head">
              <IconButton
                ariaLabelKey={AGENT_DOCK_CLOSE_KEY}
                icon={X}
                onSelect={() => change(false)}
                resolveText={(key) => (key === AGENT_DOCK_CLOSE_KEY ? t() : key)}
                size="md"
              />
            </header>
            <div className="agent-dock__body">{content.render()}</div>
          </ConfigProvider>
        </section>
      ) : null}
      {open ? null : (
        <button
          aria-expanded={open}
          aria-label={label}
          className="agent-dock__button"
          /* 外壳的嵌入页关掉时按这个属性回焦（`BypassEmbedDrawer`），用例也拿它当锚点。
             它归平台组件输出，产品不再自己带——所以只要渲染了停靠位，它就一定在。 */
          data-agent-floating-button=""
          onClick={() => {
            if (dragged.current) {
              dragged.current = false
              return
            }
            change(!open)
          }}
          onPointerCancel={() => {
            grab.current = null
          }}
          onPointerDown={(event) => {
            grab.current = { dx: event.clientX - position.x, dy: event.clientY - position.y }
            dragged.current = false
          }}
          onPointerMove={move}
          onPointerUp={() => {
            grab.current = null
          }}
          ref={button}
          style={{ left: position.x, top: position.y }}
          type="button">
          {icon}
        </button>
      )}
    </>
  )
}
