import type { ReactNode } from 'react'

/**
 * 停靠位的内容注册表。
 *
 * 平台拥有那套 chrome（拖动与钳制、贴边摆放、开合、回焦、`aria-expanded`），产品只把
 * 「会话面板正文 + 一颗图标 + 一个按钮读屏名」塞进来。**没有注册就什么都不渲染**——
 * 不是渲染一颗点不动的按钮，也不是留一个空壳占位。
 *
 * 为什么注册发生在**产品装配时**而不是页面挂载时：停靠位是全局的，页面切换不该让它闪一下、
 * 也不该让它跟着某个页面的生命周期卸载。同一产品重复注册＝替换（热更新与 StrictMode 下不叠加）。
 *
 * 一个产品在一张表里只占一格：`productId` 就是键，同一时刻一个产品只有一份内容。
 */

export type AgentDockContent = Readonly<{
  /** 谁的内容。宿主按「当前页属于哪个产品」挑一份，不与别的产品叠加。 */
  productId: string
  /** 会话面板正文。产品自己的 hook 与状态在这里面，平台不读、不缓存、不复制。 */
  render: () => ReactNode
  /** 图标。缺省用平台默认图标；头像资源到位后由产品传进来，平台不认图片格式。 */
  icon?: ReactNode
  /**
   * 按钮可访问名的**键**，不是句子。产品文案表归产品，平台解不出来，所以解析器随键一起交。
   *
   * （契约原文只写了 `labelKey`；只有键没有解析器时，读屏名只能渲染成空串或者裸键——
   * `ui.state.*` 那条老坑。所以这里多一个 `resolveText`，语义没变：句子仍归产品。）
   */
  labelKey: string
  resolveText: (key: string) => string
  /**
   * 窄档点一下要做什么。窄档的入口是产品的底部上滑抽屉（用户 2026-11-24 定的形态），
   * 平台不知道它怎么开——所以在这档里由产品把这个动作交上来。
   *
   * 不给就不渲染窄档那颗钮：一颗点了没反应的钮比没有更糟。
   */
  onActivate?: () => void
}>

const entries = new Map<string, AgentDockContent>()
const listeners = new Set<() => void>()

/**
 * `useSyncExternalStore` 的快照必须是**同一个引用**直到内容真变，否则每次读都算「变了」，
 * 渲染会无限循环。所以缓存在这里，只有注册表变动时才重建。
 */
let snapshot: readonly AgentDockContent[] = Object.freeze([])

function publish(): void {
  snapshot = Object.freeze([...entries.values()])
  for (const listener of listeners) listener()
}

/** 注册一份内容，返回注销函数。没有这一格时注销是空操作（重复调用不会误删别人的）。 */
export function registerAgentDockContent(entry: AgentDockContent): () => void {
  entries.set(entry.productId, entry)
  publish()
  return () => {
    // 只删「还是我这一份」的那一格：同一产品后来的注册覆盖了它，注销旧的不许把新的带走。
    if (entries.get(entry.productId) !== entry) return
    entries.delete(entry.productId)
    publish()
  }
}

export function subscribeAgentDockContent(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAgentDockSnapshot(): readonly AgentDockContent[] {
  return snapshot
}

/**
 * 按「当前页属于哪个产品」挑一份。
 *
 * - 页属于某个产品 ⇒ 只认那一份；别的产品注册了也不显示（不叠加，一个停靠位一份内容）。
 * - 页不属于任何产品（内置页，例如嵌入页）⇒ 只有**恰好一份**注册时才显示。
 *   两份以上时无从判断谁是当前那个，宁可不显示，也不随便挑一个；这是「不叠加」的同一句话。
 */
export function selectAgentDockContent(
  all: readonly AgentDockContent[],
  activeProductId: string | null
): AgentDockContent | null {
  if (activeProductId !== null) return all.find((entry) => entry.productId === activeProductId) ?? null
  return all.length === 1 ? (all[0] ?? null) : null
}

/** 只给用例用：清空注册表，避免一个文件的注册漏到下一个文件。 */
export function resetAgentDockContentForTests(): void {
  entries.clear()
  publish()
}
