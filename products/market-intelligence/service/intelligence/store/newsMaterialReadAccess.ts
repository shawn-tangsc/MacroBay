import { join } from 'node:path'

import { createNewsMaterialStore, readNewsMaterialsOf, type NewsMaterials } from './newsMaterialStore'

/**
 * 新闻素材的**只读**访问器（2026-12-13）。
 *
 * 为什么要单独一层：工具在运行期被调用，而评分库会重建换实例——
 * 所以这里交出去的是「读函数」，第一次被问到时才开库，之后复用同一个实例。
 *
 * **三种结果必须分开**（2026-12-13 用户与 Chief 定）：
 * - `materials`：读到了；
 * - `empty`：库是好的，这一条没有素材行——「没有这条素材」；
 * - `unreadable`：库打不开 / 读的时候抛了——「读不到素材库：原因」。
 * 旧实现把后两种都回成 `undefined`，工具于是把「拿不到」印成「没有」，那是同一类错的第三次。
 *
 * 单独成文件还因为 `bootstrap.ts` 已在体积基线上，只能变小。
 */
export type NewsMaterialReadResult =
  | Readonly<{ kind: 'materials'; materials: NewsMaterials }>
  | Readonly<{ kind: 'empty' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

export function createNewsMaterialReadAccess(
  input: Readonly<{ dataDir: () => string }>
): (itemId: string) => NewsMaterialReadResult {
  let store: ReturnType<typeof createNewsMaterialStore> | undefined
  let openReason: string | undefined
  let opened = false
  return (itemId: string): NewsMaterialReadResult => {
    if (!opened) {
      opened = true
      try {
        store = createNewsMaterialStore(join(input.dataDir(), 'intelligence-news-material.sqlite'))
      } catch (error) {
        openReason = error instanceof Error ? error.message : String(error)
      }
    }
    if (store === undefined) return { kind: 'unreadable', reason: openReason ?? '素材库打不开' }
    try {
      const materials = readNewsMaterialsOf(store, itemId)
      return materials === undefined ? { kind: 'empty' } : { kind: 'materials', materials }
    } catch (error) {
      return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) }
    }
  }
}
