import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView, STATE_VIEW_ACTION_KEYS, useStateViewText } from '@platform/ui/components/state'

import type { BazaarResolveText } from './bazaarModel'
import { relaunchApp } from '../read/appRelaunch'

/** 等待态：平台唯一 LoadingState；label 走平台 ui.state.loading。 */
export function BazaarLoading(props: Readonly<{
  fill?: boolean
  minHeight?: number
  className?: string
}>): ReactElement {
  const text = useStateViewText()
  return (
    <LoadingState
      label={text('ui.state.loading')}
      {...(props.fill === undefined ? {} : { fill: props.fill })}
      {...(props.minHeight === undefined ? {} : { minHeight: props.minHeight })}
      {...(props.className === undefined ? {} : { className: props.className })}
    />
  )
}

/** 读失败：平台 StateView error + 本屏原因句 + 重试（不可恢复时走 needs-restart）。 */
export function BazaarErrorState(props: Readonly<{
  reasonKey: string
  reasonParams?: Readonly<Record<string, string | number>>
  resolveText: BazaarResolveText
  onRetry: () => void
  needsRestart?: boolean
  reasonCode?: 'unavailable' | 'unreadable'
}>): ReactElement {
  const params = props.reasonParams === undefined
    ? undefined
    : Object.fromEntries(Object.entries(props.reasonParams).map(([key, value]) => [key, String(value)]))
  const productReason = {
    key: props.reasonKey,
    ...(params === undefined ? {} : { params }),
    resolve: (key: string, params?: Record<string, string>): string => props.resolveText(key, params)
  }
  if (props.needsRestart === true) {
    return (
      <StateView
        state="error"
        reasonCode="needs-restart"
        size="md"
        productReason={productReason}
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.restart_app, onSelect: () => { relaunchApp() } }}
      />
    )
  }
  if (props.reasonCode === 'unreadable') {
    return (
      <StateView
        state="error"
        reasonCode="unreadable"
        size="md"
        productReason={productReason}
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }}
      />
    )
  }
  return (
    <StateView
      state="error"
      reasonCode="unavailable"
      size="md"
      productReason={productReason}
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }}
    />
  )
}

/** 确实没有（窗口空 / 热点未抓取）：平台 StateView empty，无动作。 */
export function BazaarEmptyState(props: Readonly<{
  reasonKey: string
  resolveText: BazaarResolveText
  code: 'nothing-in-window' | 'not-yet'
}>): ReactElement {
  const productReason = {
    key: props.reasonKey,
    resolve: (key: string, params?: Record<string, string>): string => props.resolveText(key, params)
  }
  if (props.code === 'not-yet') {
    return <StateView state="empty" reasonCode="not-yet" size="md" productReason={productReason} />
  }
  return <StateView state="empty" reasonCode="nothing-in-window" size="md" productReason={productReason} />
}
