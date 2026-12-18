import type { ComponentType, ReactNode } from 'react'

/**
 * 能力包与产品之间的**界面运行时端口**（架构师/界面设计 2026-12-19 裁定）。
 *
 * 包内不认识产品文案表、星标组件、抽屉壳；这三样由产品在挂载处注入，全部**必填**：
 * 缺一样就编译不过，包内不给自己兜一个「差不多」的版本（那会让遮罩/焦点这类契约悄悄少一层）。
 */

/** 文案解析：任意键、参数替换；查不到返回空串，由调用点落到自己的兜底。键空间仍是产品 `productText`。 */
export type DerivativesUiText = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** 星标对：头像框 + 干支名。两者同一注入点，避免只换一半。 */
export type DerivativesZodiacProps = Readonly<{
  moduleId?: string
  category?: string
  /** 只画头像框，干支名交给卡名那一行（`name`）。 */
  glyphOnly?: boolean
}>

/** 星标对是**函数**而不是 `ComponentType`：真实实现返回 `ReactElement | null`，两者都要能接。 */
export type DerivativesZodiacPair = Readonly<{
  mark: (props: DerivativesZodiacProps) => ReactNode
  name: (props: DerivativesZodiacProps) => ReactNode
}>

/**
 * 抽屉壳的**结构形状**：只列驾驶舱用到的那些 props，透传不改写。
 *
 * 焦点归还、Esc 队位、遮罩与 `inert` 全在壳里实现——包内一行都不实现，也不做简化壳。
 */
export type DerivativesSideDrawerProps = Readonly<{
  title: string
  meta?: ReactNode
  headerSlot?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  placement?: 'left' | 'right'
  widthPx?: number
  /** @deprecated 关闭键读屏名归壳；仅保留透传位。 */
  closeLabel?: string
  onClose: () => void
  /** 关闭后焦点回到哪个元素（触发抽屉的那颗按钮）。 */
  returnFocusTo?: HTMLElement | null
  escYields?: boolean
  layer?: 'inline' | 'overlay'
  children: ReactNode
}>

export type DerivativesUiRuntime = Readonly<{
  text: DerivativesUiText
  zodiac: DerivativesZodiacPair
  sideDrawer: ComponentType<DerivativesSideDrawerProps>
  /** 卡头那张生肖头像（data URI）：切图归产品，包内不 import 产品资源。 */
  zodiacPortrait: string
}>
