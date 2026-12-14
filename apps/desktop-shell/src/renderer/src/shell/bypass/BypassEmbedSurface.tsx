import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import {
  getOverlayOcclusionCount,
  subscribeOverlayOcclusion
} from '@platform/ui/shell/overlayOcclusion'
import { platformText } from '../../i18n/platformText'

import type { BypassEmbedRect, BypassEmbedStatus } from '@platform/desktop/main/bypassEmbed/bypassEmbedHost'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { getBypassEmbedHostOwner, type BypassEmbedHostOwner } from './bypassEmbedOwnership'
import { BYPASS_EMBED_LOG_PREFIX } from './bypassEmbedEvents'

import './bypassEmbedSurface.css'

/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 「AI（直连）」那一块视图的**宿主矩形 + 状态**：页签与看板抽屉共用这一份。
 *
 * 为什么抽出来：页签和抽屉做的是同一件事——量一块矩形、把它报给主进程、在视图起来之前显示
 * 「正在打开」、起不来显示错误与重试。复制一份就会有两套失败文案、两套重试语义。
 *
 * 两条硬约束（真机上踩过）：
 * - **0×0 也要报**：页签宿主把非活动页 hidden 起来（不卸载），0×0 就是「这一页现在不可见」的
 *   唯一信号；在这里 return 掉，原生子视图会一直浮在上面盖住别的页（2026-12-04）。
 * - **只隐藏、不销毁**：切走/关抽屉都只报 0×0（主进程 `setVisible(false)`），进程与会话都留着；
 *   销毁交给页面卸载。
 */

export type BypassEmbedSurfaceProps = {
  language: AppLanguage
  /**
   * 我是谁：只有**当前持有者**才允许报矩形（2026-12-05 抽屉一直转圈的那次）。
   *
   * 名字是 `owner` 不是 ARIA 那类属性（2026-12-15）：它是**持有者身份**（tab／drawer），
   * 从来不是 ARIA 角色——旧名会被手写页签扫描器当成 ARIA，也容易让下一个人以为这里该填 tabpanel。
   */
  owner: BypassEmbedHostOwner
  /** 现在是否由本宿主持有视图（所有权由 `bypassEmbedOwnership` 裁决，这里只执行）。 */
  hosting: boolean
  className?: string
}

function rectOf(element: HTMLElement): BypassEmbedRect {
  const rect = element.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

/**
 * 一次性量测：把**这条高度链**逐个祖先打出来。
 *
 * 为什么要它：2026-12-05 页签塌成一条，我在自搭页面里量到 780 就当成好了——因为复刻页
 * 没有真实链上的某一层。真机数字只有壳层里才有，所以每次 attach 打一条日志（带我们的前缀，
 * 宿主会转发进 app.log），下次再塌就能直接读到「哪一层先塌」，不用猜。
 *
 * 只读、只看 6 层、每次 attach 一条，不刷屏。
 */
export function describeLayoutChain(element: Element | null, depth = 6): string {
  const parts: string[] = []
  let node: Element | null = element
  for (let level = 0; level < depth && node !== null; level += 1) {
    const box = node.getBoundingClientRect()
    const name = node.className === '' ? node.tagName.toLowerCase() : `.${String(node.className).split(' ')[0]}`
    parts.push(`${name}=${Math.round(box.height)}`)
    node = node.parentElement
  }
  return parts.join(' < ')
}

/**
 * 一条日志把三件东西说清：这次要摆到哪（含 x/y）、此刻谁持有、整条高度链每层的实际高度。
 * 2026-12-05 两次真机定位都靠它：先看出「父级 1822、子元素 120」，再看出「页签每 4 秒发一次 0×0」。
 */
function logRect(kind: 'attach' | 'hidden' | 'bounds', element: Element | null): void {
  const box = element === null ? null : element.getBoundingClientRect()
  const rect = box === null
    ? 'x=0 y=0 0x0'
    : `x=${Math.round(box.x)} y=${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`
  console.warn(`${BYPASS_EMBED_LOG_PREFIX} rect ${kind} ${rect} owner=${String(getBypassEmbedHostOwner())} chain ${describeLayoutChain(element)}`)
}

/** 报「这块现在不可见」：0×0 是合法信号，不是「不报」。 */
function reportHidden(): void {
  logRect('hidden', null)
  void window.platform.bypassEmbed.setBounds({ x: 0, y: 0, width: 0, height: 0 })
}

export function BypassEmbedSurface({ language, owner, hosting, className }: BypassEmbedSurfaceProps): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<BypassEmbedStatus>({ status: 'starting' })

  /**
   * **只有当前持有者能报矩形，包括 0×0。**
   *
   * 2026-12-05 真机：抽屉抢占后，页签那一侧的 effect 因为 `hosting` 变 false 而重跑，顺手报了
   * 一次 0×0 —— 主进程照做 `setVisible(false)`，把抽屉刚挂上的视图藏了，用户看到一直转圈。
   * 所以判据不是「我是不是这个组件」，而是「这一刻持有者是不是我」：被抢占的一方**一律不发**。
   */
  const mayReport = useCallback(() => getBypassEmbedHostOwner() === owner, [owner])

  /**
   * **页签被隐藏时，宿主不做看不见的活**（2026-12-13：主窗渲染进程烧 CPU 那轮的同一条口径）。
   *
   * 非活动页签只是 hidden、仍然挂载，原来这里的 2 秒 `status()` 照样发：视图此刻是 0×0，
   * 读者在别的页上，问出来的结论没有任何人看得见，纯属白跑 IPC。
   * 用 ref 而不是把它写进依赖：**不能**因为这个开关变化就重新 attach/拆观察器，
   * 那会把「切了页签」变成一次视图重挂（2026-12-05 视图被反复藏掉的同类风险）。
   */
  const pageActive = usePageActive()
  const pageActiveRef = useRef(pageActive)
  pageActiveRef.current = pageActive
  /** 上一次的可见性：切回可见要认「翻转」，不能每次渲染都重挂一次视图。 */
  const wasVisible = useRef(pageActive)

  /**
   * **有我们的浮层压在内容区上面时，原生视图必须让开**（2026-12-14 用户真机：通知面板被 AI 视图盖住）。
   *
   * `WebContentsView` 是窗口的原生子视图，永远画在 DOM 之上；DOM 的抽屉/弹层压不住它。
   * 所以浮层一开就报 0×0 —— 复用主进程已落的「0×0 → 隐藏并摘出窗口」那条路，不另写一套；
   * 全部浮层关掉再按当前矩形报一次，主进程据此挂回视图。
   *
   * 用 ref 把「现在遮着吗」喂给 `reportBounds`：观察器、滚动、补测都不会在浮层开着时
   * 把视图又挂回来（否则刚藏掉的视图会被下一帧的 ResizeObserver 顶回屏上）。
   */
  const overlayCount = useSyncExternalStore(
    subscribeOverlayOcclusion, getOverlayOcclusionCount, getOverlayOcclusionCount
  )
  const occluded = useRef(overlayCount > 0)
  occluded.current = overlayCount > 0

  const reportBounds = useCallback(() => {
    // 浮层开着就不报：报了就是「挂回视图」，会把刚让开的位置又盖回去。
    if (occluded.current) return
    if (!mayReport()) return
    const element = hostRef.current
    if (element === null) return
    void window.platform.bypassEmbed.setBounds(rectOf(element))
  }, [mayReport])

  useEffect(() => {
    if (!hosting) {
      // 交还自己（还没别人接手）才需要藏；被抢占时持有权已经不是我，这一发不能打出去。
      if (mayReport()) reportHidden()
      return
    }
    const element = hostRef.current
    if (element === null) return
    let cancelled = false
    // 真机数字留痕：整条链的逐层高度 + 这次用的矩形（含 x/y）与当前持有者。
    // x/y 是 2026-12-05「视图跑到右边只露一条」那次补的：只看宽高判断不了坐标错在哪。
    logRect('attach', element)
    void window.platform.bypassEmbed
      .attach(rectOf(element))
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch(() => {
        if (!cancelled) setStatus({ status: 'failed', reason: 'bridge-unavailable' })
      })

    const observer = new ResizeObserver(() => reportBounds())
    observer.observe(element)
    window.addEventListener('resize', reportBounds)
    // 容器本身也可能被外壳挪动（侧栏展开、抽屉动画），滚动与过渡都跟着报一次。
    window.addEventListener('scroll', reportBounds, true)
    // 挂上之后再补两次重量：抽屉/面板的位移如果晚于 attach 落定，这里会把视图摆回正位。
    // （2026-12-05 真机：在动画起点量到 x=1080，视图跑到窗口外；只靠 ResizeObserver 抓不到「只位移不改尺寸」。）
    const lateSettle = [
      window.setTimeout(() => { if (!cancelled) reportBounds() }, 400),
      window.setTimeout(() => { if (!cancelled) reportBounds() }, 900)
    ]
    const timer = window.setInterval(() => {
      // 隐藏页签上不问：没有读者看得见这个结论。
      if (!pageActiveRef.current) return
      void window.platform.bypassEmbed.status().then((next) => {
        if (!cancelled && next.status === 'failed') setStatus(next)
      })
    }, 2_000)

    return () => {
      cancelled = true
      observer.disconnect()
      window.removeEventListener('resize', reportBounds)
      window.removeEventListener('scroll', reportBounds, true)
      window.clearInterval(timer)
      for (const handle of lateSettle) window.clearTimeout(handle)
      // 交还时不销毁：另一个宿主可能马上接手（页签 ↔ 抽屉）。仍然只有持有者能报。
      if (mayReport()) reportHidden()
    }
  }, [hosting, reportBounds, mayReport])

  /**
   * **隐藏 → 可见：先挂视图，再报矩形**（2026-12-14 用户/AI 助手线做「隐藏即卸」后的顺序判据）。
   *
   * 视图在隐藏期间被摘掉（或宽度归零），这时先报 bounds 会把 0×0 报上去 —— 主进程照做
   * `setVisible(false)`，切回来就是 2026-12-05 那次「视图跑到右边只露一条」的形态。
   * 所以顺序是判据：`attach(rect)` 落定之后才 `reportBounds()`，中途取消（又切走/卸载）就不报。
   *
   * 只管**翻转**：`wasVisible` 记上一次，渲染重跑不重复挂；隐藏期间一次都不问状态
   * （判据见 `bypassEmbedSurfaceInactive.test.tsx`）。
   */
  useEffect(() => {
    const becameVisible = pageActive && !wasVisible.current
    wasVisible.current = pageActive
    if (!becameVisible || !hosting || !mayReport()) return
    const element = hostRef.current
    if (element === null) return
    let cancelled = false
    logRect('attach', element)
    void window.platform.bypassEmbed
      .attach(rectOf(element))
      .then((next) => {
        if (cancelled) return
        setStatus(next)
        // **挂上之后才报矩形**：反过来就会把隐藏期间的 0×0 报上去。
        reportBounds()
      })
      .catch(() => { if (!cancelled) setStatus({ status: 'failed', reason: 'bridge-unavailable' }) })
    return () => { cancelled = true }
  }, [pageActive, hosting, mayReport, reportBounds])

  /**
   * 浮层开 / 关各做一件事：开 → 让开（0×0）；关 → 按当前矩形挂回。
   *
   * 只管「翻转」：`overlayCount` 从 0 变 1、从 N 变 0 才动；中途多开一层不用重挂。
   * 只在自己是持有者且页签可见时做——别的宿主（看板抽屉）拿着时轮不到这一页说话。
   */
  const wasOccluded = useRef(false)
  useEffect(() => {
    const now = overlayCount > 0
    const flipped = now !== wasOccluded.current
    wasOccluded.current = now
    if (!flipped || !hosting || !pageActive || !mayReport()) return
    const element = hostRef.current
    if (element === null) return
    if (now) {
      reportHidden()
      return
    }
    // 浮层关掉：视图在隐藏期间被主进程从窗口摘掉过，先挂回、再按**当前**矩形报一次，
    // 顺序与「切回可见」同一条判据（先报后挂会把 0×0 报上去）。
    logRect('attach', element)
    void window.platform.bypassEmbed
      .attach(rectOf(element))
      .then(() => { reportBounds() })
      .catch(() => undefined)
  }, [overlayCount, hosting, pageActive, mayReport])

  const retry = useCallback(() => {
    const element = hostRef.current
    if (element === null) return
    setStatus({ status: 'starting' })
    void window.platform.bypassEmbed
      .retry(rectOf(element))
      .then((next) => setStatus(next))
      .catch(() => setStatus({ status: 'failed', reason: 'bridge-unavailable' }))
  }, [])

  const failed = status.status === 'failed'
  return (
    <div className={className} data-bypass-embed="host" ref={hostRef}>
      {failed ? (
        <div className="bypass-embed-surface__status">
          <StateView
            state="error"
            reasonCode="operation-failed"
            action={{ labelKey: 'ui.state.action.retry', onSelect: retry }}
            {...(status.reason === undefined
              ? {}
              : {
                  details: {
                    // 「没配凭据」不甩内部码：这一页用的是观潮里那把 key，说清去哪儿配。
                    bodyText:
                      status.reason === 'model-credential-missing'
                        ? platformText[language].bypass.needsModel
                        : status.reason
                  }
                })}
          />
        </div>
      ) : (
        <div className="bypass-embed-surface__status">
          <LoadingState label={platformText[language].bypass.loading} fill />
        </div>
      )}
    </div>
  )
}
