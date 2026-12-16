import type { ReactNode } from 'react'

/**
 * 停靠位的内容注册表。
 *
 * 平台拥有那套 chrome（拖动与钳制、两档尺寸、触摸、可访问名），产品只交「点下去干什么 +
 * 一颗图标 + 一个按钮读屏名」。**点开的是什么由注册方决定**（用户 2026-12-05：DSH 旁路抽屉，
 * 不是 MacroBay 里那个旧会话面板），所以宿主不持有任何面板、不画任何内容。
 *
 * **没有注册就什么都不渲染**——不是渲染一颗点不动的按钮，也不是留一个空壳占位。
 *
 * 为什么注册发生在**产品装配时**而不是页面挂载时：停靠位是全局的，页面切换不该让它闪一下、
 * 也不该让它跟着某个页面的生命周期卸载。同一产品重复注册＝替换（热更新与 StrictMode 下不叠加）。
 *
 * 一个产品在一张表里只占一格：`productId` 就是键，同一时刻一个产品只有一份内容。
 */

/**
 * 「这个停靠位属于整个壳层，不属于某个产品」的保留 id。
 *
 * 壳层自己注册的那一份用它：它在**每一页**都在（用户 2026-12-06：「不管到哪个页面，这个按钮都在」），
 * 所以选中时它优先于任何产品那份，不需要知道当前页属于谁。
 */
export const AGENT_DOCK_GLOBAL_PRODUCT_ID = '__global__' as const

export type AgentDockContent = Readonly<{
  /** 谁的内容。宿主按「当前页属于哪个产品」挑一份，不与别的产品叠加。 */
  productId: string
  /**
   * 点下去干什么（必填）。开抽屉、开视图、切到某页都由注册方决定；宿主自己不开任何面板。
   *
   * 必填是判据的一半：**没注册动作就没得点**——不存在「渲染了一颗钮却不知道点下去做什么」。
   */
  onActivate: () => void
  /**
   * 图标：可以是一个图标组件，也可以是一张图（`<img>`，例如产品头像）。
   * 尺寸由宿主决定（外框 56 / 44），产品只交图、不交尺寸；图片加载失败宿主退回线性图标。
   */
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
   * 打开目标的运行状态（注册方给事实，宿主只按它换形态）：未开 / 启动中 / 已开 / 失败。
   * 缺省视为未开；哪些态显示什么、点下去做什么由注册方在 labelKey/onActivate 里给。
   */
  status?: 'idle' | 'starting' | 'open' | 'failed'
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
  // 整壳层那一份优先：它在每一页都在，与「当前页属于哪个产品」无关。
  const global = all.find((entry) => entry.productId === AGENT_DOCK_GLOBAL_PRODUCT_ID)
  if (global !== undefined) return global
  if (activeProductId !== null) return all.find((entry) => entry.productId === activeProductId) ?? null
  return all.length === 1 ? (all[0] ?? null) : null
}

/** 只给用例用：清空注册表，避免一个文件的注册漏到下一个文件。 */
export function resetAgentDockContentForTests(): void {
  entries.clear()
  publish()
}
