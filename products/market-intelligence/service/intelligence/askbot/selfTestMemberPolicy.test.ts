import { describe, expect, it } from 'vitest'

import type { WorkLogActorStatus } from '../../../contracts/workLog'
import { selfTestMemberSelectorOf } from './selfTestMemberPolicy'

/**
 * 自测成员的**产品侧口径**（Chief 2026-12-13）：
 *
 * 1. 只挑 `enabled: true` 的生肖——午马/亥猪 是 `enabled:false`，记录里没有写点，点它们那一行写不进；
 * 2. 只挑最近没有 `running` 行的——正在干活的不借来跑测试；
 * 3. 映射不到生肖的普通 bot（写手）不选。
 *
 * 反向判据：把 `enabled` 那条判断去掉，午马/亥猪 就会进名单 —— 本用例立刻红。
 */
const member = (name: string) => ({ id: `bot-${name}`, name })

const statusOf = (rows: ReadonlyArray<{ actorKey: string; running: number }>): readonly WorkLogActorStatus[] =>
  rows.map((row) => ({
    actorKey: row.actorKey as WorkLogActorStatus['actorKey'],
    lastOccurredAt: null,
    running: row.running,
    todayCount: 0,
    lastReport: null
  }))

describe('测试群能力：成员只挑启用且空闲的生肖', () => {
  it('未启用的午马/亥猪 不进名单；在跑的酉鸡也跳过', () => {
    const selector = selfTestMemberSelectorOf({
      statusSummary: () => statusOf([
        { actorKey: 'zodiac-rooster', running: 1 },
        { actorKey: 'zodiac-horse', running: 0 },
        { actorKey: 'zodiac-pig', running: 0 }
      ])
    })
    const usable = [
      member('午马 · 复盘台'),
      member('亥猪 · 交易厅'),
      member('酉鸡 · 开盘钟楼'),
      member('卯兔 · 日报社'),
      member('巳蛇 · 新闻编辑部'),
      member('白鳞 · 选题')
    ]
    expect(selector(usable).map((entry) => entry.name)).toEqual(['卯兔 · 日报社', '巳蛇 · 新闻编辑部'])
    // 灰着的两只即便一个 running 都没有，也不许当成员（写点不存在）。
    expect(selector(usable).some((entry) => entry.name.startsWith('午马') || entry.name.startsWith('亥猪'))).toBe(false)
  })

  it('空闲的启用角色不足两只：只回一只，让平台如实报「挑不到」', () => {
    const selector = selfTestMemberSelectorOf({
      statusSummary: () => statusOf([
        { actorKey: 'zodiac-rabbit', running: 0 },
        { actorKey: 'zodiac-rooster', running: 2 }
      ])
    })
    const picked = selector([member('卯兔 · 日报社'), member('酉鸡 · 开盘钟楼')])
    expect(picked.map((entry) => entry.name)).toEqual(['卯兔 · 日报社'])
  })

  it('名字映射不到生肖的 bot 不选（写点只收 zodiac-*）', () => {
    const selector = selfTestMemberSelectorOf({ statusSummary: () => statusOf([]) })
    const picked = selector([member('白鳞 · 选题'), member('青鳞 · 快讯'), member('子鼠 · 行情观察台')])
    expect(picked.map((entry) => entry.name)).toEqual(['子鼠 · 行情观察台'])
  })
})

describe('测试群能力：两层合起来的实际结果', () => {
  it('宿主 state 里 12 只生肖齐全、午马在跑 → 点到的是启用的两只，不是午马/亥猪', async () => {
    const { selfTestMembersOf } = await import('@platform/desktop/main/bypassEmbed/bypassEmbedSelfTestMembers')
    const selector = selfTestMemberSelectorOf({
      statusSummary: () => statusOf([{ actorKey: 'zodiac-tiger', running: 1 }])
    })
    const state = {
      bots: [
        { id: 'b-rat', name: '子鼠 · 行情观察台' },
        { id: 'b-ox', name: '丑牛 · 事件监听台' },
        { id: 'b-tiger', name: '寅虎 · 情绪交易所' },
        { id: 'b-horse', name: '午马 · 复盘台' },
        { id: 'b-pig', name: '亥猪 · 交易厅' }
      ]
    }
    const picked = selfTestMembersOf(state, { select: selector })
    expect(picked.ok).toBe(true)
    if (!picked.ok) return
    expect(picked.members.map((member) => member.name)).toEqual(['子鼠 · 行情观察台', '丑牛 · 事件监听台'])
  })
})
