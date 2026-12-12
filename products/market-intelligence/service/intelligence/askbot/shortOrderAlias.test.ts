import { describe, expect, it } from 'vitest'

import { shortOrderId } from '../../../contracts/shortOrderId'
import { buildGroupKickoffRequestGoal } from './publishGroupRequest'
import { setShortOrderAliasRegistrar, shortOrderFor } from './shortOrderAlias'

/**
 * 2026-12-13 真机根因：`registerShortOrderAlias` 在生产里**没有任何调用方**（全仓只有测试在调）。
 * 于是发布工具拿 4 位短号反查永远是空 → `missing-request-key`，两次。
 *
 * 这里钉的不是「函数能登记」，而是「**生成短号的那一刻就登记过**」——因为只钉前者，
 * 那个洞随时能再长回来（写好了没人调，测试自己调给自己看）。
 */
describe('短号登记（2026-12-13：谁把短号递给人看，谁就当场登记）', () => {
  it('shortOrderFor 生成短号的同时把 短号→完整单号 交给平台侧', () => {
    const seen: Array<readonly [string, string]> = []
    setShortOrderAliasRegistrar((short, requestKey) => { seen.push([short, requestKey]) })
    const short = shortOrderFor('post-kas-custody-20261213')
    expect(short).toBe(shortOrderId('post-kas-custody-20261213'))
    expect(seen).toEqual([[short, 'post-kas-custody-20261213']])
    setShortOrderAliasRegistrar(undefined)
  })

  it('空单号只生成「（缺）」那一路，不登记一个假别名', () => {
    const seen: Array<readonly [string, string]> = []
    setShortOrderAliasRegistrar((short, requestKey) => { seen.push([short, requestKey]) })
    shortOrderFor('')
    expect(seen).toEqual([])
    setShortOrderAliasRegistrar(undefined)
  })

  it('开场那份 goal 里出现的短号，就是登记过的那一个（不是另算一遍）', () => {
    const seen: Array<readonly [string, string]> = []
    setShortOrderAliasRegistrar((short, requestKey) => { seen.push([short, requestKey]) })
    const goal = buildGroupKickoffRequestGoal({
      groupName: '测试群', requestKey: 'post-kas-custody-20261213', material: '素材正文一段'
    })
    expect(goal).toContain(`单号：${shortOrderId('post-kas-custody-20261213')}`)
    expect(seen).toEqual([[shortOrderId('post-kas-custody-20261213'), 'post-kas-custody-20261213']])
    setShortOrderAliasRegistrar(undefined)
  })
})
