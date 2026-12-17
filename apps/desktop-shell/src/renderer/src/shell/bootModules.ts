/**
 * 产品声明的渲染层启动模块（§11.1.2 ⑧）：壳在渲染进程启动时 import() 求值一次。
 *
 * 不阻塞首帧（调用方 `void loadRendererBootModules()`），失败只记日志不抛错：
 * 产品模块坏不能把壳拖死，首页按未注册状态退化色环照常可用。
 */
import { productRendererBootModules } from '@products/generated/shellRegistry'

export type RendererBootModuleEntry = Readonly<{
  productId: string
  load: () => Promise<unknown>
}>

export async function runRendererBootModules(entries: readonly RendererBootModuleEntry[]): Promise<void> {
  await Promise.all(
    entries.map(async (entry) => {
      try {
        await entry.load()
      } catch (error) {
        console.warn('[renderer-boot] product boot module failed to load', {
          productId: entry.productId,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    })
  )
}

let loading: Promise<void> | null = null

export function loadRendererBootModules(): Promise<void> {
  if (loading === null) loading = runRendererBootModules(productRendererBootModules)
  return loading
}

export function resetRendererBootModulesForTests(): void {
  loading = null
}
