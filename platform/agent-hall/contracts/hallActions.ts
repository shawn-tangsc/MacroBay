/**
 * 殿动作槽端口（设计 §4.1.16）：壳 `AgentHall` 只读这里的声明渲染动作按钮/下拉，
 * 不在壳里写死任何具体动作。
 *
 * 口径：
 * - 一次性注册；重复注册是装配错误（fail-fast），不许后者覆盖前者。
 * - 没注册 / 没有动作时槽位为空，壳不画占位、不造假按钮。
 * - 本轮（2026-12-21 10:32/10:34 用户定）不注册 `analysis.run-now` 与
 *   `we-media.post-generation`：首页页头已有唯一入口，同一动作全应用只出现一处。
 *   以后注册前必须先确认别处没有第二个可见执行入口。
 * - 读的是「动作声明」，不 import 产品与能力内部；`title` 等读者可见文案是双语数据。
 */
import type { LocalizedText } from '../../product-manifest'

export const HALL_ACTION_STATES = ['ready', 'running', 'disabled'] as const
export type HallActionState = (typeof HALL_ACTION_STATES)[number]

export type HallActionItemDescriptor = Readonly<{
  id: string
  title: LocalizedText
  state?: HallActionState
  /** `disabled` 时同位置展示的原因；不能只挂在 title 上。 */
  unavailableReason?: LocalizedText
}>

export type HallActionDescriptor = Readonly<{
  id: string
  title: LocalizedText
  /** 壳按 order 升序排；相同 order 保持 `list()` 返回顺序。 */
  order: number
  state: HallActionState
  unavailableReason?: LocalizedText
  icon?: string
  items?: readonly HallActionItemDescriptor[]
}>

export type HallActionProvider = Readonly<{
  /** 当前动作清单；每次渲染读一次，运行态变化由 provider 自己更新。 */
  list: () => readonly HallActionDescriptor[]
  run: (actionId: string, itemId?: string) => Promise<void>
}>

let provider: HallActionProvider | undefined

/** 一次注册；重复注册直接抛错并点名，避免两个装配根互相覆盖。 */
export function registerHallActionProvider(next: HallActionProvider): void {
  if (provider !== undefined) throw new Error('agent-hall: action provider already registered')
  provider = next
}

export function currentHallActionProvider(): HallActionProvider | undefined {
  return provider
}

/** 只给测试清场用；生产装配不调用。 */
export function resetHallActionProviderForTests(): void {
  provider = undefined
}
