import { createContext, useContext, type ReactNode } from 'react'

/**
 * 能力包与产品之间的**界面运行时端口**（架构师/界面设计 2026-12-19 裁定）。
 *
 * 包内文案已随 T1 搬进 `i18n/`，身份徽记、抽屉壳与展开读数块已随 T3–T5 直接 import 平台件；
 * 这里只剩导航注入，**必填**：
 * 缺一样就编译不过，包内不给自己兜一个「差不多」的版本（那会让遮罩/焦点这类契约悄悄少一层）。
 */

export type DerivativesUiRuntime = Readonly<{
  /** 打开「数据源设置」（导航归产品）。 */
  openSourcesSettings: () => void
}>


/**
 * 运行时上下文：给嵌套较深的包内组件（图表、表盘、窗口页签）用，避免把 `ui` 一层层手传。
 * 顶层组件（`CockpitCard`、`PositioningPanel` 等）仍把 `ui` 作为**必填 prop** 收下，再在这里下发。
 */
const DerivativesUiContext = createContext<DerivativesUiRuntime | null>(null)

export function DerivativesUiProvider({ runtime, children }: Readonly<{ runtime: DerivativesUiRuntime; children: ReactNode }>): ReactNode {
  return <DerivativesUiContext.Provider value={runtime}>{children}</DerivativesUiContext.Provider>
}

/** 缺少 Provider 是装配错：直接抛，不退回任何默认文案或默认组件。 */
export function useDerivativesUi(): DerivativesUiRuntime {
  const value = useContext(DerivativesUiContext)
  if (value === null) throw new Error('DerivativesUiProvider is required for cockpit/positioning components')
  return value
}
