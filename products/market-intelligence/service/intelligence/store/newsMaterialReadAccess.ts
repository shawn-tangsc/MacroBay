import { join } from 'node:path'

import { createNewsMaterialStoreOrUndefined, readNewsMaterialsOf, type NewsMaterials } from './newsMaterialStore'

/**
 * 新闻素材的**只读**访问器（2026-12-13）。
 *
 * 为什么要单独一层：工具在运行期被调用，而评分库会重建换实例——
 * 所以这里交出去的是「读函数」，第一次被问到时才开库，之后复用同一个实例；
 * 开不了就如实回 undefined（工具说「没有这条素材」），不拖垮装配。
 *
 * 单独成文件还因为 `bootstrap.ts` 已在体积基线上，只能变小。
 */
export function createNewsMaterialReadAccess(input: Readonly<{ dataDir: () => string }>): (itemId: string) => NewsMaterials | undefined {
  let store: ReturnType<typeof createNewsMaterialStoreOrUndefined> | undefined
  let opened = false
  return (itemId: string): NewsMaterials | undefined => {
    if (!opened) {
      opened = true
      store = createNewsMaterialStoreOrUndefined(join(input.dataDir(), 'intelligence-news-material.sqlite'))
    }
    return store === undefined ? undefined : readNewsMaterialsOf(store, itemId)
  }
}
