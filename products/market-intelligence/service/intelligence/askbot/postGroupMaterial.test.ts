import { describe, expect, it } from 'vitest'

import { groupTailText, readGroupMaterial } from './postGroupMaterial'

const DRAFT = [
  '巳蛇 · 新闻编辑部 · 青鳞交了正文',
  '<稿>',
  '标题：这条新闻对持币的人意味着什么',
  '正文第一段说清这件事到底怎么发生、影响谁的钱，读者读完知道自己该等还是该动，不再靠感觉。',
  '正文第二段补条件与失效点，给出一条可核的读数与时点，最后把话交回读者手里。',
  '</稿>'
].join('\n')

describe('材料三态：群原文 / 转述 / 没有（2026-12-13）', () => {
  it('群原文里有整篇稿 → material=group，稿从原文认出来，带群 id', async () => {
    const read = await readGroupMaterial({
      groupName: '发稿·x',
      readTail: async () => ({ ok: true, roomId: 'room-1', roomName: '发稿·x', lines: DRAFT.split('\n').map((text, index) => ({ seq: index + 1, who: index === 0 ? '青鳞 · 快讯' : '', at: 1000 + index, text, kind: 'bot' as const })) })
    })
    expect(read.material).toBe('group')
    expect(read.draft).toContain('正文第一段')
    expect(read.roomId).toBe('room-1')
    expect(read.groupRead).toEqual({ kind: 'ok', lines: 6 })
  })

  it('读到了但群里确实没交（零条）→ material=none、kind=empty，不许当成读不到', async () => {
    const read = await readGroupMaterial({ groupName: 'g', readTail: async () => ({ ok: true, roomId: 'r', roomName: 'g', lines: [] }) })
    expect(read.material).toBe('none')
    expect(read.groupRead).toEqual({ kind: 'empty', lines: 0 })
  })

  it('读不到（具名 kind）→ material=relay，kind 原样带出：读不到不是没交', async () => {
    for (const kind of ['child-not-running', 'auth-rejected', 'room-not-found', 'room-ambiguous', 'shape-changed', 'read-failed'] as const) {
      const read = await readGroupMaterial({ groupName: 'g', readTail: async () => ({ ok: false, kind }) })
      expect(read.material).toBe('relay')
      expect(read.groupRead.kind).toBe(kind)
    }
  })

  it('重名群（room-ambiguous）绝不猜：不返回任何群 id', async () => {
    const read = await readGroupMaterial({ groupName: '同名群', readTail: async () => ({ ok: false, kind: 'room-ambiguous' }) })
    expect(read.roomId).toBeUndefined()
    expect(read.draft).toBeUndefined()
  })

  it('没有读口 → relay + shape-changed（不是「没人说话」）', async () => {
    const read = await readGroupMaterial({ groupName: 'g' })
    expect(read.material).toBe('relay')
    expect(read.groupRead.kind).toBe('shape-changed')
  })

  it('有 roomId 就按 id 读，不再按名（重名也读得对）', async () => {
    const seen: Array<Readonly<{ roomId?: string; name?: string }>> = []
    await readGroupMaterial({ groupName: 'g', roomId: 'room-9', readTail: async ({ ref }) => { seen.push(ref); return { ok: true, roomId: 'room-9', roomName: 'g', lines: [] } } })
    expect(seen).toEqual([{ roomId: 'room-9' }])
  })

  it('群尾有两对信封 → 认最后一对（新版），不拿旧稿；只有一份时行为不变', async () => {
    const envelope = (label: string): readonly string[] => [
      '<稿>',
      `标题：${label}`,
      `${label}的正文第一段说清这件事怎么发生、影响谁的钱，读者读完知道自己该等还是该动，不靠感觉。`,
      `${label}的正文第二段补条件与失效点，给出一条可核的读数与时点，最后把话交回读者手里。`,
      '</稿>'
    ]
    const lines = [...envelope('旧版'), '巳蛇 · 新闻编辑部 · 不过，第二段要改', ...envelope('新版')]
    const two = await readGroupMaterial({
      groupName: 'g',
      readTail: async () => ({ ok: true, roomId: 'r', roomName: 'g', lines: lines.map((text, index) => ({ seq: index + 1, who: '', at: 1, text, kind: 'bot' as const })) })
    })
    expect(two.material).toBe('group')
    expect(two.draft).toContain('新版')
    expect(two.draft).not.toContain('旧版')

    // 只有一份：与以前一样。
    const one = await readGroupMaterial({
      groupName: 'g',
      readTail: async () => ({ ok: true, roomId: 'r', roomName: 'g', lines: envelope('唯一版').map((text, index) => ({ seq: index + 1, who: '', at: 1, text, kind: 'bot' as const })) })
    })
    expect(one.draft).toContain('唯一版')
  })

  it('稿子交完之后有人再提一次「<稿>」这个词 → 照样认出那份稿（不退回转述）', async () => {
    const lines = [
      '<稿>',
      '标题：一份正常的稿',
      '正文第一段说清这件事怎么发生、影响谁的钱，读者读完知道自己该等还是该动，不靠感觉。',
      '正文第二段补条件与失效点，给出一条可核的读数与时点，最后把话交回读者手里。',
      '</稿>',
      '巳蛇 · 新闻编辑部 · 格式记得按 <稿> 那套再交一遍'
    ]
    const read = await readGroupMaterial({
      groupName: 'g',
      readTail: async () => ({ ok: true, roomId: 'r', roomName: 'g', lines: lines.map((text, index) => ({ seq: index + 1, who: '', at: 1, text, kind: 'bot' as const })) })
    })
    expect(read.material).toBe('group')
    expect(read.draft).toContain('一份正常的稿')
  })

  it('拼文本：有名字写「谁 · 原文」，没名字只写原文', () => {
    const text = groupTailText({ ok: true, roomId: 'r', roomName: 'g', lines: [
      { seq: 1, who: '青鳞 · 快讯', at: 1, text: '交了', kind: 'bot' },
      { seq: 2, who: '', at: 2, text: '用户自己说的', kind: 'user' }
    ] })
    expect(text).toBe('青鳞 · 快讯 · 交了\n用户自己说的')
  })
})
