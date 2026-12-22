import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'

import { Bot } from 'lucide-react'
import { LoadingSpinner } from '../loading'

import { getAgentDockSnapshot, selectAgentDockContent, subscribeAgentDockContent } from './agentDockRegistry'

import './agentDock.css'

/**
 * 全局 Agent 停靠位：右下角那颗圆钮。
 *
 * Owner: platform/ui/components/agent-dock。规格与边界：
 * `docs-private/10-development/global-agent-dock-decision-2026-12-06.md`、`docs/development/agent-dock.md`。
 *
 * ## 它只是一颗钮
 *
 * 点下去**开什么由注册方决定**（`onActivate`）——用户 2026-12-05 定的是 DSH 旁路抽屉整页视图，
 * 不是 MacroBay 里那个旧会话面板。所以宿主不持有任何面板、不画任何内容：它只负责这颗钮的
 * 几何与交互（拖动与钳制、两档尺寸、触摸、可访问名），以及「谁的内容」的选择。
 *
 * 面板的开关与焦点归打开它的那一层（例如旁路抽屉：它关掉时按 `data-agent-floating-button`
 * 回焦这颗钮）。宿主因此没有开合状态，也就没有「开着不渲染圆钮」这回事。
 *
 * ## 没有注册 = 什么都不渲染
 *
 * 产品没装、没启用、没注册动作，这里就返回 `null`：不占位、不留空壳、不渲染一颗点不动的按钮。
 *
 * ## 与模态层的分工（不是猜的，是层级事实）
 *
 * 宿主画在页面内容之上、antd 模态层（1000）**之下**：模态一开，遮罩自然盖住它、点不到，
 * 焦点也被模态的焦点陷阱收走。所以这里不监听「有没有模态打开」，也不要求调用点传
 * `suppressed`——把 z 放在正确的那一层，让位是结构性的。
 */

/**
 * 两档尺寸与页面边距（界面设计 2026-12-06 定的档位）。
 *
 * **两档是同一颗钮，只是小一号**：默认位都在右下角、都能拖、都按视口钳制。窄档没有「底部居中
 * 的第二种形态」——那是产品侧那颗胶囊，正在被拆掉；这里再摆一颗就是两个入口。
 */
export const AGENT_DOCK_TIERS = {
  wide: { size: 56, margin: 16 },
  narrow: { size: 44, margin: 12 }
} as const

/** 位移小于这个数就算「没拖」，松手仍然算一次点击。 */
const DRAG_THRESHOLD = 3

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum))
}

function currentViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 }
  return { width: window.innerWidth, height: window.innerHeight }
}

/**
 * 右下默认位。**带下限**：视口比钮还小时夹回边距上，绝不返回负坐标（否则整颗钮跑到屏幕外，
 * 看起来就是「消失了」）。
 */
function defaultPosition(tier: { size: number; margin: number }, viewport: { width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.max(tier.margin, viewport.width - tier.size - tier.margin),
    y: Math.max(tier.margin, viewport.height - tier.size - tier.margin)
  }
}

/**
 * 视口尺寸，并在窗口变化时更新。
 *
 * 没有它的时候：**拖过一次**钮的坐标就被钉在 state 里，用户从宽屏拖到窄屏、或把窗口缩小，
 * 那个坐标还停在原位——钮被留在可视区之外，看起来就是「消失了，刷新一下才回来」
 * （用户 2026-12-06 真机）。位置是相对视口的，所以视口一变就必须重新夹。
 */
function useViewportSize(): { width: number; height: number } {
  const [viewport, setViewport] = useState(currentViewport)
  useEffect(() => {
    const onResize = (): void => setViewport(currentViewport())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return viewport
}

export type AgentDockHostProps = Readonly<{
  /**
   * 当前页所属产品（内置页传 `null`）。宿主拿它挑那一份注册内容——
   * 「两个产品都注册」时只显示当前页这份，不叠加。
   */
  activeProductId: string | null
  /** 窄档（44px）。由壳层按页面容器宽度判，宿主不读媒体查询。 */
  compact?: boolean
  /**
   * 另一个面正占着整屏（例如由这颗钮打开的抽屉自己开着）：这颗钮先让开。
   * 由调用方给事实，宿主不猜——它不知道屏上还有谁。
   */
  suppressed?: boolean
  /**
   * 「有新东西」的**边沿**信号：调用方每发生一次就 +1（不是「当前有多少」）。
   *
   * 宿主只在它**变化**时浮一次，`0 → 1` 与 `3 → 4` 同样算一次；值不变就什么都不做——
   * 「未读一直 > 0」期间反复触发会让钮一直抖（用户 2026-12-06 的规格：同一时刻只跑一个动效）。
   */
  activityToken?: number
}>

export function AgentDockHost({ activeProductId, compact = false, suppressed = false, activityToken = 0 }: AgentDockHostProps): ReactElement | null {
  const entries = useSyncExternalStore(subscribeAgentDockContent, getAgentDockSnapshot, getAgentDockSnapshot)
  const content = selectAgentDockContent(entries, activeProductId)

  /**
   * `null` = 还没拖过，位置就是**当前档的默认位**（右下角）。存成 null 而不是存一个数，
   * 是因为宽窄两档尺寸与边距都不同：存下来的数换档后会越界。拖动不持久化（界面设计定），
   * 组件不写 storage——刷新即回默认位。
   */
  const viewportSize = useViewportSize()
  const tier = compact ? AGENT_DOCK_TIERS.narrow : AGENT_DOCK_TIERS.wide
  const [draggedTo, setDraggedTo] = useState<{ x: number; y: number } | null>(null)
  /** 图片图标加载失败：退回线性图标，不许留一个空圆。 */
  const [iconFailed, setIconFailed] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const dragged = useRef(false)
  const grab = useRef<{ dx: number; dy: number } | null>(null)

  const productId = content?.productId ?? null
  // 换产品就回到默认位：上一份内容被拖到哪儿，与这一份无关。
  useEffect(() => {
    setDraggedTo(null)
    setIconFailed(false)
  }, [productId])

  /**
   * 「有新东西」浮一次：只在 token **变化**时置位（边沿），`animationend` 再清掉。
   * 留着 `data-pulse` 不清就是「永远在浮」，和「未读 > 0 就反复触发」一样错。
   */
  const [pulsing, setPulsing] = useState(false)
  const lastToken = useRef(activityToken)
  useEffect(() => {
    if (activityToken === lastToken.current) return
    lastToken.current = activityToken
    if (activityToken <= 0) return
    setPulsing(true)
  }, [activityToken])

  /*
    视口或档位一变，就把「拖过的那个坐标」重新夹进新视口——用**新档**的 size/margin，
    否则 56 的坐标套到 44 上会露出去一点点。夹不进去（视口比钮还小）就退回默认位（null）。
    拖动仍然不持久化：这里只在运行期纠正，不写 storage。
  */
  useEffect(() => {
    setDraggedTo((previous) => {
      if (previous === null) return null
      const maxX = viewportSize.width - tier.size - tier.margin
      const maxY = viewportSize.height - tier.size - tier.margin
      if (maxX < tier.margin || maxY < tier.margin) return null
      return {
        x: clamp(previous.x, tier.margin, maxX),
        y: clamp(previous.y, tier.margin, maxY)
      }
    })
  }, [viewportSize.width, viewportSize.height, tier.size, tier.margin])

  // 挂在 `null` 之前也要先把 hooks 跑完，所以这一条放在所有 hook 之后。
  if (content === null || suppressed) return null

  const position = draggedTo ?? defaultPosition(tier, viewportSize)
  const status = content.status ?? 'idle'

  const label = content.resolveText(content.labelKey)
  const move = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const held = grab.current
    if (!held) return
    const next = {
      x: clamp(event.clientX - held.dx, tier.margin, viewportSize.width - tier.size - tier.margin),
      y: clamp(event.clientY - held.dy, tier.margin, viewportSize.height - tier.size - tier.margin)
    }
    if (Math.abs(next.x - position.x) > DRAG_THRESHOLD || Math.abs(next.y - position.y) > DRAG_THRESHOLD) {
      dragged.current = true
    }
    setDraggedTo(next)
  }

  return (
    <button
      aria-label={label}
      className="agent-dock__button"
      /* 四态形态：idle 不输出属性；starting/open/failed 由样式区分（不只靠颜色：环形与忙碌指示）。 */
      data-state={status === 'idle' ? undefined : status}
      aria-busy={status === 'starting' ? true : undefined}
      /* 规格：只在「有新东西」时浮一次，`animationend` 立刻清掉（留尾态即红）。 */
      data-pulse={pulsing ? '' : undefined}
      onAnimationEnd={() => setPulsing(false)}
      /* 外壳的嵌入页关掉时按这个属性回焦（`DshDrawer`），用例也拿它当锚点。
         它归平台组件输出，产品不再自己带——所以只要渲染了停靠位，它就一定在。 */
      data-agent-floating-button=""
      onClick={() => {
        if (dragged.current) {
          dragged.current = false
          return
        }
        content.onActivate()
      }}
      onPointerCancel={(event) => {
        grab.current = null
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      }}
      onPointerDown={(event) => {
        grab.current = { dx: event.clientX - position.x, dy: event.clientY - position.y }
        dragged.current = false
        /*
          指针捕获：不捕获时 `pointermove` 只在这颗钮**底下**才收得到，鼠标一快就滑出这 56px 的圆、
          事件流断掉，钮落在后面追——「要拖得很慢才动」就是这个（2026-12-06 真机）。
          捕获之后整段拖动都归它，指针跑多快都不丢。
        */
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerMove={move}
      onPointerUp={(event) => {
        grab.current = null
        // 捕获要显式释放，否则这颗钮会一直攥着后续的指针事件。
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      }}
      ref={button}
      style={{
        left: position.x,
        top: position.y,
        /* 尺寸与触摸行为写在行内：它们是两档的**契约**（56/44），而行内值是测试环境里
           唯一读得到的（外部样式表在 happy-dom 里不参与计算）。 */
        width: tier.size,
        height: tier.size,
        /* 触摸拖动不能被浏览器当成滚页面——两档都要。 */
        touchAction: 'none'
      }}
      type="button">
      {/*
        图标由产品交上来：可以是一张图（头像），也可以是一个图标组件。尺寸归宿主（外框就是 56/44），
        产品只交图、不交尺寸。图片加载失败退回线性图标——`onErrorCapture` 才能接住子 `img` 的
        错误事件（error 不冒泡，但 React 在捕获阶段是能收到的）。
      */}
      <span className="agent-dock__icon" onErrorCapture={() => setIconFailed(true)}>
        {iconFailed || content.icon === undefined ? <Bot aria-hidden="true" size={compact ? 18 : 20} /> : content.icon}
      </span>
      {status === 'starting' ? (
        <span aria-hidden="true" className="agent-dock__busy">
          <LoadingSpinner size="sm" />
        </span>
      ) : null}
    </button>
  )
}
