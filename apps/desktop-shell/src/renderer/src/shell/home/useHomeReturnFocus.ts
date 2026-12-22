import { useCallback, useEffect, useRef, useState } from 'react'

import type { GeneratedProductMenuEntry } from '@platform/product-registry/types'
import type { WorkspaceTabState } from '@platform/workspace/contracts'

/**
 * 从能力隐藏页返回首页时的一次性焦点交接请求。
 *
 * 只在「上一页是隐藏产品页、这一页是首页」而且由壳的首页/页签导航发生时产生；普通进首页不产生，
 * 首页组件只认请求对象身份，不重复抢焦点。
 */
export type HomeReturnFocusRequest = Readonly<{ capabilityId: string; token: number }>

/** 当前真正活动的壳页面键：有 Tab 权威时取活动 Tab 的 menuKey，否则取 activeNavKey（无桥兜底）。 */
export function activeHomeShellKey(activeNavKey: string, tabState: WorkspaceTabState | null): string {
  if (tabState === null) return activeNavKey
  const active = tabState.tabs.find((tab) => tab.open && tab.workspaceInstanceKey === tabState.activeWorkspaceInstanceKey)
  return active?.menuKey ?? activeNavKey
}

/** 上一页是隐藏产品页（routePath 或 pageId 命中）且这一页是首页时，返回要回焦的能力 id。 */
export function homeReturnCapabilityOf(
  previousKey: string | null,
  currentKey: string,
  productMenuEntries: readonly GeneratedProductMenuEntry[]
): string | undefined {
  if (previousKey === null || previousKey === currentKey || currentKey !== 'home') return undefined
  const entry = productMenuEntries.find((candidate) =>
    candidate.hidden === true
    && candidate.capabilityId !== undefined
    && (candidate.routePath === previousKey || candidate.id === previousKey))
  return entry?.capabilityId
}

export function useHomeReturnFocus(input: {
  activeNavKey: string
  workspaceTabState: WorkspaceTabState | null
  productMenuEntries: readonly GeneratedProductMenuEntry[]
}): Readonly<{
  request: HomeReturnFocusRequest | undefined
  onHandled: () => void
}> {
  const currentKey = activeHomeShellKey(input.activeNavKey, input.workspaceTabState)
  const previousKeyRef = useRef<string | null>(null)
  const tokenRef = useRef(0)
  const [request, setRequest] = useState<HomeReturnFocusRequest | undefined>(undefined)

  useEffect(() => {
    const previous = previousKeyRef.current
    previousKeyRef.current = currentKey
    const capabilityId = homeReturnCapabilityOf(previous, currentKey, input.productMenuEntries)
    if (capabilityId === undefined) return
    tokenRef.current += 1
    setRequest({ capabilityId, token: tokenRef.current })
  }, [currentKey, input.productMenuEntries])

  const onHandled = useCallback(() => { setRequest(undefined) }, [])
  return { request, onHandled }
}
