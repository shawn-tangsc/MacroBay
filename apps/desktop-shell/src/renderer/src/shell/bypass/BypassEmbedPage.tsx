import { useCallback, useEffect, useRef, useState } from 'react'

import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { platformText } from '../../i18n/platformText'
import { StateView } from '@platform/ui/components/state'

import type { BypassEmbedStatus } from '@platform/desktop/main/bypassEmbed/bypassEmbedHost'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import './bypassEmbedPage.css'

/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 「AI（直连）」页的壳：**什么都不画**，只做三件事——把这块矩形报给主进程、跟着窗口变化更新、
 * 离开页面时摘掉视图。真正的界面是 DSH 自己的 web 页面，由主进程用 `WebContentsView` 挂上去。
 *
 * 可逆：本组件只在**被渲染时**才调 `attach`；不点这个菜单就没有这一页，也就没有进程与视图。
 *
 * 失败时这一块显示「不可用 + 原因 + 重试」，其它页面照常——绝不整窗白屏。
 */

type Status = BypassEmbedStatus

const POLL_MS = 2_000

function rectOf(element: HTMLElement): { x: number; y: number; width: number; height: number } {
  const rect = element.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

export function BypassEmbedPage({ language }: Readonly<{ language: AppLanguage }>): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<Status>({ status: 'starting' })

  const reportBounds = useCallback(() => {
    const element = hostRef.current
    if (element === null) return
    // **0 尺寸也要报**：页签宿主把非活动页 hidden 起来（不卸载），0×0 正是「这一页现在不可见」的
    // 唯一信号；在这里 return 掉，原生子视图就会一直浮在上面盖住别的页（2026-12-04 真机 bug）。
    void window.platform.bypassEmbed.setBounds(rectOf(element))
  }, [])

  useEffect(() => {
    const element = hostRef.current
    if (element === null) return
    let cancelled = false

    const rect = rectOf(element)
    void window.platform.bypassEmbed
      .attach(rect)
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch(() => {
        if (!cancelled) setStatus({ status: 'failed', reason: 'bridge-unavailable' })
      })

    const observer = new ResizeObserver(() => reportBounds())
    observer.observe(element)
    window.addEventListener('resize', reportBounds)
    // 页面容器本身也可能被外壳挪动（侧栏展开、窗口分栏），滚动与过渡都跟着报一次。
    window.addEventListener('scroll', reportBounds, true)

    // 起好之后它可能自己崩掉：主进程不回推事件（这一页刻意只有 5 条通道），所以轻量轮询状态。
    const timer = window.setInterval(() => {
      void window.platform.bypassEmbed.status().then((next) => {
        if (!cancelled && next.status === 'failed') setStatus(next)
      })
    }, POLL_MS)

    return () => {
      cancelled = true
      observer.disconnect()
      window.removeEventListener('resize', reportBounds)
      window.removeEventListener('scroll', reportBounds, true)
      window.clearInterval(timer)
      // 离开页面只摘视图，不收进程：它那边可能还有会话在跑（设计稿 §2.1「收起」）。
      void window.platform.bypassEmbed.detach()
    }
  }, [reportBounds])

  const retry = useCallback(() => {
    const element = hostRef.current
    if (element === null) return
    setStatus({ status: 'starting' })
    void window.platform.bypassEmbed
      .retry(rectOf(element))
      .then((next) => setStatus(next))
      .catch(() => setStatus({ status: 'failed', reason: 'bridge-unavailable' }))
  }, [])

  return (
    <div className="bypass-embed-page" data-bypass-embed="host" ref={hostRef}>
      {status.status === 'starting' ? (
        <div className="bypass-embed-page__status">
          <LoadingState label={platformText[language].bypass.loading} fill />
        </div>
      ) : null}
      {status.status === 'failed' ? (
        <div className="bypass-embed-page__status">
          <StateView
            state="error"
            reasonCode="operation-failed"
            action={{ labelKey: 'ui.state.action.retry', onSelect: retry }}
            {...(status.reason === undefined
              ? {}
              : {
                  details: {
                    // 没有凭据这一档不把内部码甩给读者：说清「去模型设置配一个」，因为这一页用的是
                    // 观潮里那把 key；其余原因（启动超时、被系统杀掉）保留原文，便于排障。
                    bodyText:
                      status.reason === 'model-credential-missing'
                        ? platformText[language].bypass.needsModel
                        : status.reason
                  }
                })}
          />
        </div>
      ) : null}
    </div>
  )
}
