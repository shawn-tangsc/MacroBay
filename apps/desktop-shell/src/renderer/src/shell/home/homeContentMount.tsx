/**
 * 首页内容容器：**唯一**读产品静态快照的地方（壳层其它文件仍零 `@products` import）。
 *
 * 两态（§11.1.3）：真实模式（生产默认，走 `HomeLiveMount`）与示例模式（构建/开发标记
 * `VITE_HOME_DEMO`，默认关，走这里读产品静态快照并在页头把 ACTIVE 换成「示例」）。
 * 真实模式读失败走错误态，**不自动降级示例**；删掉产品快照后真实模式照常显示真实记录，
 * 示例模式按「无贡献」空态显示。
 *
 * 四种状态各有去处，绝不半渲染：
 *  - 没有贡献（生成物是 `null`）→ `StateView` 空态（这是「这个产品没提供首页内容」，不是「读取失败」）；
 *  - 正在加载 → `StateView` 加载态（统一等待面，不用自绘转圈）；
 *  - 加载失败 / 形状不对 → `StateView` 错误态（原因进折叠详情，不进标题）；
 *  - 就绪 → 首页正文，快照先按语言投影成单语形状。
 *
 * 启动即发起一次加载（模块级复用同一个 Promise），不进首帧阻塞：页面先出的就是加载态。
 */
import type { HomeScreenSnapshot } from '@platform/home/contracts'
import { readHomeContentModule } from '@platform/home/readHomeContent'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { productHomeContent } from '@products/generated/shellRegistry'
import { useEffect, useState } from 'react'

import { HomePage } from './HomePage'
import { resolveHomeScreen } from './homeScreenText'
import { HomeLiveMount } from './HomeLiveMount'
import { homeModeFromEnv, type HomeMode } from './homeMode'
import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'

type HomeContentState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; screen: HomeScreenSnapshot }>
  | Readonly<{ status: 'absent' }>
  | Readonly<{ status: 'error'; reason: string }>

/**
 * 取回常量模块。不需要自己缓存：`load()` 是 `import()`，模块图本身只执行一次，
 * 再调用拿到的还是同一个已求值模块（自己再缓存一层反而会跨挂载记住失败，测试里也能看见）。
 */
function loadHomeContentModule(): Promise<unknown> | null {
  if (productHomeContent === null) return null
  return productHomeContent.load()
}

export function HomeContentMount({
  language,
  timeZone,
  mode,
  ports
}: Readonly<{ language: AppLanguage; timeZone?: string; mode?: HomeMode; ports?: AgentHallLivePorts }>): React.ReactElement {
  const resolvedMode = mode ?? homeModeFromEnv()
  if (resolvedMode === 'example') return <HomeExampleMount language={language} timeZone={timeZone} />
  return <HomeLiveMount language={language} {...(timeZone === undefined ? {} : { timeZone })} {...(ports === undefined ? {} : { ports })} />
}

/** 示例模式：读产品静态快照（`productHomeContent`），页头标「示例」。 */
export function HomeExampleMount({
  language,
  timeZone
}: Readonly<{ language: AppLanguage; timeZone?: string }>): React.ReactElement {
  const [state, setState] = useState<HomeContentState>(() =>
    productHomeContent === null ? { status: 'absent' } : { status: 'loading' }
  )
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setState((current) => (current.status === 'absent' ? current : { status: 'loading' }))
    const loading = loadHomeContentModule()
    if (loading === null) {
      setState({ status: 'absent' })
      return undefined
    }
    let cancelled = false
    loading
      .then((module) => {
        if (cancelled) return
        const result = readHomeContentModule(module)
        setState(result.ok ? { status: 'ready', screen: result.value } : { status: 'error', reason: result.reason })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setState({ status: 'error', reason: error instanceof Error ? error.message : 'load failed' })
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  if (state.status === 'loading') return <StateView state="loading" size="lg" />
  if (state.status === 'absent') return <StateView state="empty" reasonCode="not-yet" size="lg" />
  if (state.status === 'error') {
    return (
      <StateView
        state="error"
        reasonCode="operation-failed"
        size="lg"
        details={{ bodyText: state.reason }}
        action={{
          labelKey: STATE_VIEW_ACTION_KEYS.retry,
          onSelect: () => setAttempt((current) => current + 1)
        }}
      />
    )
  }
  return <HomePage language={language} timeZone={timeZone} screen={resolveHomeScreen(state.screen, language)} example />
}
