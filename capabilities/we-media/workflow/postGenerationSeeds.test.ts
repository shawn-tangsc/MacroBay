import { describe, expect, it } from 'vitest'

import { goalOf } from './postGenerationGoal'
import { seedCandidatesBlockOf, seedCandidatesPayloadOf } from './postGenerationSeeds'

const seeds = [
  {
    candidateId: 'cand-1', pool: 'material' as const, role: 'primary' as const,
    title: '主素材标题', text: '主素材原文', url: 'https://example.com/a', userRequest: '用户原话：别写太猛'
  },
  {
    candidateId: 'cand-2', pool: 'material' as const, role: 'supplementary' as const,
    text: '补充素材原文'
  },
  {
    candidateId: 'cand-3', pool: 'view' as const, role: 'view' as const,
    text: '观点原文', userRequest: '用户原话：站在读者角度'
  }
]

describe('S4 候选来源进开场词与记录', () => {
  it('seedCandidatesBlockOf：逐字摆出角色/候选 id/原文/链接与 userRequest，不改写不截断；无 seed 为空', () => {
    expect(seedCandidatesBlockOf(undefined)).toEqual([])
    expect(seedCandidatesBlockOf([])).toEqual([])
    const block = seedCandidatesBlockOf(seeds).join('\n')
    expect(block).toContain('【主素材】候选 id：cand-1｜标题：主素材标题')
    expect(block).toContain('主素材原文')
    expect(block).toContain('链接：https://example.com/a')
    expect(block).toContain('用户口头要求（原话，照读不改写、不忽略）：用户原话：别写太猛')
    expect(block).toContain('【补充素材】候选 id：cand-2')
    expect(block).toContain('补充素材原文')
    expect(block).toContain('【观点】候选 id：cand-3')
    expect(block).toContain('用户原话：站在读者角度')
  })

  it('seedCandidatesPayloadOf：无 seed 不出现该键；有 seed 原样深拷进记录', () => {
    expect(seedCandidatesPayloadOf(undefined)).toEqual({})
    expect(seedCandidatesPayloadOf([])).toEqual({})
    const payload = seedCandidatesPayloadOf(seeds)
    expect(payload).toEqual({ seedCandidates: seeds })
  })

  it('goalOf：有 seed 时把候选块放进开场词；无 seed 时开场词与不传一致', () => {
    const material = {
      itemId: 'item-1', title: '某条新闻', body: '正文。', publishedAt: '2026-12-15T00:00:00.000Z'
    }
    const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '没有 item id', text: '' }
    const names = { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }
    const without = goalOf(material, names, judgement, undefined, '2026-12-15T00:00:00.000Z')
    const withSeeds = goalOf(material, names, judgement, undefined, '2026-12-15T00:00:00.000Z', seeds)
    expect(without).not.toContain('本单从候选池挑出')
    expect(withSeeds).toContain('本单从候选池挑出')
    expect(withSeeds).toContain('主素材原文')
    expect(withSeeds).toContain('用户原话：别写太猛')
    // 11 棒顺序与交接说明不受 seed 影响。
    expect(withSeeds.replace(`${seedCandidatesBlockOf(seeds).join('\n')}\n`, '')).toBe(without)
  })

  it('§9.11 hotTopicSnapshot：有快照的 seed 另起「起单时热点快照」行，旧热度只当历史；其它 seed 逐字不变', () => {
    const withSnapshot = [
      {
        ...seeds[0]!,
        hotTopicSnapshot: {
          slug: 'slug-a', rank: 2, discussingCount: 120, rankDelta: 3, discussingDelta: 40,
          rising: true, capturedAt: '2026-12-24T10:00:00.000Z'
        }
      },
      ...seeds.slice(1)
    ]
    const plainBefore = seedCandidatesBlockOf(seeds).join('\n')
    const block = seedCandidatesBlockOf(withSnapshot).join('\n')
    expect(block).toContain('起单时热点快照（slug：slug-a；抓取时刻：2026-12-24T10:00:00.000Z；排名 2；浏览 120；排名变化 +3；浏览变化 +40；上升中：是）')
    expect(block).toContain('候选原文里的旧热度数字只当入池时历史，不写成现在')
    expect(block).toContain('主素材原文')
    // 无快照的 seed 块保持逐字一致（去掉新增快照行与前面相同的 seed 文本）。
    const snapshotLine = block.split('\n').find((line) => line.startsWith('起单时热点快照'))!
    expect(block.replace(`${snapshotLine}\n`, '')).toBe(plainBefore)
    expect(seedCandidatesPayloadOf(withSnapshot)).toEqual({ seedCandidates: withSnapshot })
    const material = { itemId: 'item-1', title: '热点', body: '正文', publishedAt: '2026-12-24T00:00:00.000Z' }
    const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '没有 item id', text: '' }
    const names = { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }
    expect(goalOf(material, names, judgement, undefined, '2026-12-24T10:00:00.000Z', withSnapshot))
      .toContain('起单时热点快照')
  })
})
