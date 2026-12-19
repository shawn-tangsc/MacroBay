import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

/**
 * 利率路径卡片/抽屉解析文案键的注入点（E5b 做法）：过渡期产品文案表仍在产品侧，挂载处把现有的
 * `useProductTextKey()` 作为 `resolveText` 传进来；能力包不持有文案表、也不另立文本端口。
 * 缺 provider 是开发期装配错误——直接抛具名错误，不让组件静默把键名印给读者。
 */
export type PolicyPathTextResolver = (key: string, params?: Readonly<Record<string, string | number>>) => string

const PolicyPathTextContext = createContext<PolicyPathTextResolver | undefined>(undefined)

export function PolicyPathTextProvider({ resolveText, children }: Readonly<{
  resolveText: PolicyPathTextResolver
  children: ReactNode
}>): ReactElement {
  return <PolicyPathTextContext.Provider value={resolveText}>{children}</PolicyPathTextContext.Provider>
}

export function usePolicyPathText(): PolicyPathTextResolver {
  const resolveText = useContext(PolicyPathTextContext)
  if (resolveText === undefined) throw new Error('policy-path-text-provider-missing')
  return resolveText
}
