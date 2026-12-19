/**
 * 殿的能力表面宿主（C7-2）：按声明把能力包的薄入口组件懒加载进抽屉。
 *
 * 入口组件只收 `{ onClose, returnFocusTo? }`，数据/文案在包内自取；宿主负责装载与失败态。
 * 缺装载器、装载失败、组件渲染崩溃都走同一个平台 `SideDrawer` + `StateView` 错误态，
 * 不静默吞掉，也不伪造一个「可点开着但里面是空的」入口。
 */
import {
  Component, createElement, useCallback, useEffect, useState,
  type ComponentType, type ErrorInfo, type ReactElement, type ReactNode
} from 'react'

import { capabilitySurfaceLoaders } from '@capabilities/generated/capabilitySurfaceLoaders'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { SideDrawer } from '@platform/ui/components/side-drawer'

export type SurfaceLoaders = Readonly<Record<string, () => Promise<unknown>>>

export type HallSurfaceComponent = ComponentType<Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>>

export type SurfaceHostProps = Readonly<{
  surface: HallSurfaceDeclaration
  language: AppLanguage
  onClose: () => void
  returnFocusTo?: HTMLElement | null
  /** 用例注入假装载器；生产走生成的 capabilitySurfaceLoaders。 */
  loaders?: SurfaceLoaders
}>

function isSurfaceComponent(value: unknown): value is HallSurfaceComponent {
  return typeof value === 'function'
    || (typeof value === 'object' && value !== null && '$$typeof' in value)
}

class SurfaceErrorBoundary extends Component<Readonly<{
  fallback: ReactNode
  children: ReactNode
}>, Readonly<{ failed: boolean }>> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // 失败态由 fallback 向读者说明并给重试；这里不重复打印。
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export function SurfaceHost({
  surface, language, onClose, returnFocusTo, loaders = capabilitySurfaceLoaders
}: SurfaceHostProps): ReactElement {
  const key = `${surface.capabilityId}/${surface.id}`
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [Loaded, setLoaded] = useState<HallSurfaceComponent | null>(null)

  useEffect(() => {
    let alive = true
    setStatus('loading')
    setLoaded(null)
    const loader = loaders[key]
    if (loader === undefined) {
      setStatus('error')
      return undefined
    }
    void loader()
      .then((module) => {
        if (!alive) return
        if (!isSurfaceComponent(module)) {
          setStatus('error')
          return
        }
        setLoaded(() => module)
        setStatus('ready')
      })
      .catch(() => {
        if (alive) setStatus('error')
      })
    return () => {
      alive = false
    }
  }, [key, attempt, loaders])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  const title = surface.title[language] ?? surface.title['zh-CN']

  const errorFallback = (
    <SideDrawer
      title={title}
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      layer="overlay"
    >
      <StateView
        state="error"
        reasonCode="render-failed"
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: retry }}
      />
    </SideDrawer>
  )

  if (status === 'ready' && Loaded !== null) {
    return (
      <SurfaceErrorBoundary key={`${key}:${attempt}`} fallback={errorFallback}>
        {createElement(Loaded, {
          onClose,
          ...(returnFocusTo === undefined ? {} : { returnFocusTo })
        })}
      </SurfaceErrorBoundary>
    )
  }
  if (status === 'error') return errorFallback
  return (
    <SideDrawer
      title={title}
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
      layer="overlay"
    >
      <StateView state="loading" />
    </SideDrawer>
  )
}
