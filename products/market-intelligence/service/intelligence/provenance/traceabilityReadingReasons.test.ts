import { describe, expect, it } from 'vitest'

import { crossAssetContractPolicy } from '../../../contracts/crossAssetObservationContracts'
import { traceabilityCatalog } from './traceabilityCatalog'

/**
 * 词表对账（架构师 2026-12-13 点名要的一条）：
 *
 * 「判不出」的原因码有两份读者：wire 契约 `readingReasons` 与可追溯目录
 * `traceabilityCatalog` 的 `degradations`。两边是同一套词表——只改一边，就会出现
 * 「契约里说了、目录里没有」的第二份真相源，而那正是「改一处忘一处」的经典形态。
 *
 * 这里只比**集合**，不比顺序：顺序不是语义。
 */
describe('判不出原因码：契约与可追溯目录同一套词表', () => {
  it('cross-asset 的 readingReasons 与 traceability 的 degradations 逐字对齐', () => {
    const family = traceabilityCatalog.find(entry => entry.id === 'cross-market-reading')
    expect(family, '可追溯目录里没有 cross-asset-reading 这一族').toBeDefined()
    const contract = [...crossAssetContractPolicy.readingReasons].sort()
    const catalog = [...(family!.degradations ?? [])].sort()
    // 红的时候这条信息要能直接指出是哪一处漏了值。
    expect(catalog, `契约 ${contract.join('/')} 与目录 ${catalog.join('/')} 不一致`).toEqual(contract)
  })
})
