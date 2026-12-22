import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * 首页页头状态行的位置槽（§9.12）：产品页头组件把要说的话放进这个 portal，
 * 壳在页头下沿之外、内容区第一行渲染它；壳只给位置，不给业务 props。
 *
 * - 没有 Provider（产品组件独立渲染/测试）→ 保持原样就地渲染，不改变产品自己的行为；
 * - 有 Provider 但目标元素还没挂上 → 先不渲染（避免闪回 `.mbh-actions`）；
 * - 有目标 → portal 到内容区第一行。
 */
const HomeHeaderStatusTargetContext = createContext<HTMLElement | null | undefined>(undefined)

export function HomeHeaderStatusProvider(props: Readonly<{
  target: HTMLElement | null
  children: ReactNode
}>): React.ReactElement {
  return (
    <HomeHeaderStatusTargetContext.Provider value={props.target}>
      {props.children}
    </HomeHeaderStatusTargetContext.Provider>
  )
}

export function HomeHeaderStatusPortal(props: Readonly<{ children: ReactNode }>): React.ReactElement | null {
  const target = useContext(HomeHeaderStatusTargetContext)
  if (target === undefined) return <>{props.children}</>
  if (target === null) return null
  return createPortal(props.children, target)
}
