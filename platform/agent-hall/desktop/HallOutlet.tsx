/**
 * 殿的挂载出口（B1，架构师裁定 ①）：产品页**不能** import 壳、壳也**不能**被平台 import，
 * 所以 `<AgentHall/>` 只能通过这个平台出口交到产品手里：
 *
 *  - 壳在 `ProductContributionHost` 包一层 provider 注入 `AgentHall`（唯一产品页渲染入口）；
 *  - 产品 `AnalysisHallNode` 只留布局位 + `<HallOutlet resolveText={...}/>`；
 *  - 无 provider 时渲染 `null`——不报错、不占位、不留虚线框。
 */
import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

export type AgentHallResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export type AgentHallComponent = (props: Readonly<{ resolveText: AgentHallResolveText }>) => ReactElement | null

const HallOutletContext = createContext<AgentHallComponent | null>(null)

export function HallOutletProvider(props: Readonly<{ hall: AgentHallComponent; children: ReactNode }>): ReactElement {
  return <HallOutletContext.Provider value={props.hall}>{props.children}</HallOutletContext.Provider>
}

/** 给用例/诊断用：当前有没有注入（不暴露组件本身）。 */
export function useHasHallOutlet(): boolean {
  return useContext(HallOutletContext) !== null
}

/** 产品页里只放这一行：`<HallOutlet resolveText={input.resolveText} />`。 */
export function HallOutlet(props: Readonly<{ resolveText: AgentHallResolveText }>): ReactElement | null {
  const Hall = useContext(HallOutletContext)
  if (Hall === null) return null
  return <Hall resolveText={props.resolveText} />
}
