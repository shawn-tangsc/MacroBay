import { describe, expect, it, vi } from 'vitest'

import { createNewsroomReadClient, type NewsroomHallHost } from './newsroomReadClient'
import { newsroomKey } from '../newsroom/newsroomModel'

function page(items: readonly unknown[]): unknown {
  return { state: 'available', page: { items } }
}

function detailOf(payload: unknown): unknown {
  return { state: 'available', detail: { items: [{ payload }] } }
}

function item(overrides: Record<string, unknown>): Record<string, unknown> {
  return { workKey: 'postgen:a', status: 'running', occurredAt: '2026-12-22T10:00:00.000Z', actorKey: 'zodiac-snake', ...overrides }
}

describe('新闻编辑部读口', () => {
  it('板块列表/单帖详情直接走注入的读口', async () => {
    const board = { list: vi.fn(async () => ({ state: 'available' as const, rows: [], counts: { drafting: 0, ready: 0, published: 0 } })) }
    const postSource = { postRunSource: vi.fn(async () => null) }
    const client = createNewsroomReadClient({ board, postSource, hall: { list: vi.fn(), detail: vi.fn() } })
    await expect(client.listBoard()).resolves.toEqual({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } })
    await expect(client.postDetail('p1')).resolves.toBeNull()
    expect(postSource.postRunSource).toHaveBeenCalledWith('p1')
  })

  it('运行单只筛 postgen: 且 running；多单取最新开始（occurredAt 最大），当前棒/标题/本步原文只认 payload', async () => {
    const hall: NewsroomHallHost = {
      list: vi.fn(async () => page([
        item({ workKey: 'postgen:older', occurredAt: '2026-12-22T10:00:00.000Z', payload: { news: { title: '旧单标题' }, currentStep: { index: 2, name: '三候选' }, steps: [{ index: 2, data: '本步真实原文' }] } }),
        item({ workKey: 'postgen:newer', occurredAt: '2026-12-22T11:00:00.000Z', payload: { news: { title: '新单标题' }, currentStep: { index: 0, name: '初判' } } }),
        item({ workKey: 'postgen:done', status: 'succeeded', payload: { news: { title: '已完单' } } }),
        item({ workKey: 'askbot:x', payload: { news: { title: '发稿单' } } })
      ])),
      detail: vi.fn()
    }
    const result = await createNewsroomReadClient({ hall }).listRuntime()
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.orders.map((order) => order.workKey)).toEqual(['postgen:newer', 'postgen:older'])
    expect(result.orders[0]).toMatchObject({ title: '新单标题', currentStep: { index: 0, name: '初判' } })
    expect(result.orders[1]).toMatchObject({ title: '旧单标题', currentStep: { index: 2, name: '三候选' } })
    expect(hall.detail).not.toHaveBeenCalled()
  })

  it('列表行没带 payload 时对 running 单取 detail；取不到标 payloadUnavailable（不是整条运行读不到）', async () => {
    const hall: NewsroomHallHost = {
      list: vi.fn(async () => page([
        item({ workKey: 'postgen:with-payload', payload: undefined }),
        item({ workKey: 'postgen:detail-fails', occurredAt: '2026-12-22T09:00:00.000Z', payload: undefined })
      ])),
      detail: vi.fn(async (workKey: string) => {
        if (workKey === 'postgen:with-payload') return detailOf({ news: { title: '详情里取的标题' }, currentStep: { index: 1, name: '素材单' } })
        throw new Error('detail down')
      })
    }
    const result = await createNewsroomReadClient({ hall }).listRuntime()
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.orders[0]).toMatchObject({ title: '详情里取的标题', currentStep: { index: 1, name: '素材单' } })
    expect(result.orders[1]).toMatchObject({ payloadUnavailable: true })
    expect(result.orders[1]?.title).toBeUndefined()
    expect(result.orders[1]?.currentStep).toBeUndefined()
  })

  it('payload.currentStep 形状不合（越界/缺 name）不猜，按未记录处理', async () => {
    const hall: NewsroomHallHost = {
      list: vi.fn(async () => page([
        item({ workKey: 'postgen:bad', payload: { news: { title: '标题' }, currentStep: { index: 99, name: 'x' } } })
      ])),
      detail: vi.fn()
    }
    const result = await createNewsroomReadClient({ hall }).listRuntime()
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.orders[0]?.currentStep).toBeUndefined()
    expect(result.orders[0]?.title).toBe('标题')
  })

  it('三棒（schema 5）运行单：flow=three-step、当前棒按三棒表 0/1/2 验收；工作记录执行者按三棒负责人（正文=墨鳞、终审=巳蛇）', async () => {
    const list = vi.fn(async () => page([
      item({
        seq: 5, workKey: 'postgen:three-body', status: 'running',
        payload: {
          kind: 'post-generation', schema: 5, news: { title: '三棒正文单' },
          currentStep: { index: 1, name: '正文' }, steps: [{ index: 0, name: '初判' }]
        }
      }),
      item({
        seq: 4, workKey: 'postgen:three-final', status: 'running', occurredAt: '2026-12-22T10:01:00.000Z',
        payload: {
          kind: 'post-generation', schema: 5, news: { title: '三棒终审单' },
          currentStep: { index: 2, name: '终审' }, steps: []
        }
      }),
      item({
        seq: 3, workKey: 'postgen:three-overflow', status: 'running', occurredAt: '2026-12-22T10:02:00.000Z',
        payload: {
          kind: 'post-generation', schema: 5, news: { title: '三棒越界单' },
          currentStep: { index: 3, name: '越界' }, steps: []
        }
      })
    ]))
    const hall: NewsroomHallHost = { list, detail: vi.fn() }
    const runtime = await createNewsroomReadClient({ hall }).listRuntime()
    expect(runtime.state).toBe('available')
    if (runtime.state !== 'available') return
    const orders = new Map(runtime.orders.map((order) => [order.workKey, order]))
    expect(orders.get('postgen:three-body')).toMatchObject({
      schema: 5, currentStep: { index: 1, name: '正文' }
    })
    expect(orders.get('postgen:three-final')).toMatchObject({
      schema: 5, currentStep: { index: 2, name: '终审' }
    })
    expect(orders.get('postgen:three-overflow')?.schema).toBe(5)
    expect(orders.get('postgen:three-overflow')?.currentStep).toBeUndefined()

    const logs = await createNewsroomReadClient({ hall }).listWorkLogs?.('zh-CN')
    expect(logs).toMatchObject({ state: 'available' })
    if (logs?.state !== 'available') return
    const rows = new Map(logs.items.map((row) => [row.workKey, row]))
    expect(rows.get('postgen:three-body')?.executor).toBe('墨鳞 · 观点评论')
    expect(rows.get('postgen:three-final')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(rows.get('postgen:three-overflow')?.executorUnknown).toBe(true)
  })

  it('schema 边界：4→8 棒、3→9 棒、≤2/缺→11 棒；当前棒上界按各自总数，执行者取对应负责人', async () => {
    const list = vi.fn(async () => page([
      item({
        seq: 5, workKey: 'postgen:schema4-ok', status: 'running',
        payload: { kind: 'post-generation', schema: 4, currentStep: { index: 7, name: '终审' }, steps: [] }
      }),
      item({
        seq: 4, workKey: 'postgen:schema3-ok', status: 'running', occurredAt: '2026-12-22T10:01:00.000Z',
        payload: { kind: 'post-generation', schema: 3, currentStep: { index: 8, name: '终审' }, steps: [] }
      }),
      item({
        seq: 3, workKey: 'postgen:old11-ok', status: 'running', occurredAt: '2026-12-22T10:02:00.000Z',
        payload: { kind: 'post-generation', currentStep: { index: 10, name: '审标题' }, steps: [] }
      }),
      item({
        seq: 2, workKey: 'postgen:schema4-overflow', status: 'running', occurredAt: '2026-12-22T10:03:00.000Z',
        payload: { kind: 'post-generation', schema: 4, currentStep: { index: 8, name: '越界' }, steps: [] }
      }),
      item({
        seq: 1, workKey: 'postgen:schema3-overflow', status: 'running', occurredAt: '2026-12-22T10:04:00.000Z',
        payload: { kind: 'post-generation', schema: 3, currentStep: { index: 9, name: '越界' }, steps: [] }
      })
    ]))
    const hall: NewsroomHallHost = { list, detail: vi.fn() }
    const runtime = await createNewsroomReadClient({ hall }).listRuntime()
    expect(runtime.state).toBe('available')
    if (runtime.state !== 'available') return
    const orders = new Map(runtime.orders.map((entry) => [entry.workKey, entry]))
    expect(orders.get('postgen:schema4-ok')).toMatchObject({ schema: 4, currentStep: { index: 7, name: '终审' } })
    expect(orders.get('postgen:schema3-ok')).toMatchObject({ schema: 3, currentStep: { index: 8, name: '终审' } })
    expect(orders.get('postgen:old11-ok')).toMatchObject({ currentStep: { index: 10, name: '审标题' } })
    expect(orders.get('postgen:schema4-overflow')?.currentStep).toBeUndefined()
    expect(orders.get('postgen:schema3-overflow')?.currentStep).toBeUndefined()

    const logs = await createNewsroomReadClient({ hall }).listWorkLogs?.('zh-CN')
    expect(logs).toMatchObject({ state: 'available' })
    if (logs?.state !== 'available') return
    const rows = new Map(logs.items.map((row) => [row.workKey, row]))
    expect(rows.get('postgen:schema4-ok')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(rows.get('postgen:schema3-ok')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(rows.get('postgen:old11-ok')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(rows.get('postgen:schema4-overflow')?.executorUnknown).toBe(true)
  })

  it('运行读口失败（抛错/回 unavailable/unavailable）→ unavailable，不写成空闲', async () => {
    const hall: NewsroomHallHost = {
      list: vi.fn(async () => { throw new Error('bridge down') }),
      detail: vi.fn()
    }
    await expect(createNewsroomReadClient({ hall }).listRuntime()).resolves.toEqual({
      state: 'unavailable', reasonCode: 'runtime-unavailable'
    })
    const missing: NewsroomHallHost = { list: vi.fn(), detail: vi.fn() }
    const unavailable = createNewsroomReadClient({
      hall: { list: async () => ({ state: 'unavailable', reasonCode: 'agent-hall-unavailable' }), detail: missing.detail }
    })
    await expect(unavailable.listRuntime()).resolves.toEqual({ state: 'unavailable', reasonCode: 'runtime-unavailable' })
  })

  it('保留的文案键仍可解析（防止测试夹具用错命名空间）', () => {
    expect(newsroomKey('pill.idle')).toBe('pages.weMedia.newsroom.pill.idle')
  })

  it('事件源：优先注入的 events；默认订阅 window.platform.agentHall.onAppended + onActivity，并返回退订', () => {
    const handler = vi.fn()
    const off = vi.fn()
    const injected = createNewsroomReadClient({
      board: { list: vi.fn() }, postSource: { postRunSource: vi.fn() }, hall: { list: vi.fn(), detail: vi.fn() },
      events: (callback) => { callback(); return () => undefined }
    })
    injected.subscribeEvents?.(handler)
    expect(handler).toHaveBeenCalledTimes(1)

    let appended: (() => void) | undefined
    let activity: (() => void) | undefined
    vi.stubGlobal('window', {
      platform: {
        agentHall: {
          list: vi.fn(), detail: vi.fn(),
          onAppended: (callback: () => void) => { appended = callback; return off },
          onActivity: (callback: () => void) => { activity = callback; return off }
        }
      }
    })
    try {
      const client = createNewsroomReadClient({ board: { list: vi.fn() }, postSource: { postRunSource: vi.fn() } })
      const unsubscribe = client.subscribeEvents?.(handler)
      appended?.()
      activity?.()
      expect(handler).toHaveBeenCalledTimes(3)
      unsubscribe?.()
      expect(off).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('最近工作记录：按 we-media 执行者取 reportableOnly 列表，copy 批量解标题，按时间新→旧；skipped 不进；解不出回落 summary', async () => {
    const list = vi.fn(async () => page([
      item({ seq: 1, workKey: 'postgen:old', occurredAt: '2026-12-23T07:00:00.000Z', actorKey: 'zodiac-snake', titleKey: 'workLog.hall.snake', titleParams: { object: '旧单' }, summary: '旧摘要' }),
      item({ seq: 2, workKey: 'postgen:new', occurredAt: '2026-12-23T08:00:00.000Z', actorKey: 'publish-writer-molin', titleKey: 'workLog.hall.writer', titleParams: { object: '新单' }, summary: '新摘要' }),
      item({ seq: 3, workKey: 'postgen:skip', occurredAt: '2026-12-23T09:00:00.000Z', actorKey: 'zodiac-snake', status: 'skipped', titleKey: 'k', summary: '跳过' }),
      item({ seq: 4, workKey: 'askbot:other', occurredAt: '2026-12-23T09:30:00.000Z', actorKey: 'chief', titleKey: 'k', summary: '别的角色' })
    ]))
    const copy = vi.fn(async (input: unknown) => {
      const requests = (input as { requests: Array<{ key: string }> }).requests
      return { state: 'available', texts: requests.map((request) => request.key === 'workLog.hall.snake' ? '巳蛇工作标题' : null) }
    })
    const result = await createNewsroomReadClient({ hall: { list, detail: vi.fn(), copy } }).listWorkLogs?.('zh-CN')
    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      reportableOnly: true, limit: 20,
      actorKeys: expect.arrayContaining(['zodiac-snake', 'publish-writer-molin', 'publish-writer-canglin'])
    }))
    expect(copy).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh-CN' }))
    expect(result).toMatchObject({ state: 'available' })
    if (result?.state !== 'available') return
    expect(result.items.map((row) => row.workKey)).toEqual(['postgen:new', 'postgen:old'])
    expect(result.items[0]).toMatchObject({
      seq: 2, actorKey: 'publish-writer-molin', status: 'running', title: '新摘要'
    })
    expect(result.items[1]).toMatchObject({ title: '巳蛇工作标题' })
    // 解不出的键名不出现。
    expect(JSON.stringify(result)).not.toContain('workLog.hall.writer')
    expect(JSON.stringify(result)).not.toContain('workLog.hall.snake')
  })

  it('最近工作记录读不到 → unavailable；copy 不可用不影响列表，标题回落 summary', async () => {
    const hall = { list: vi.fn(async () => { throw new Error('down') }), detail: vi.fn() }
    await expect(createNewsroomReadClient({ hall }).listWorkLogs?.('zh-CN')).resolves.toEqual({
      state: 'unavailable', reasonCode: 'worklog-unavailable'
    })
    const list = vi.fn(async () => page([
      item({ seq: 1, workKey: 'postgen:a', actorKey: 'zodiac-snake', titleKey: 'k', summary: '摘要兜底' })
    ]))
    const copy = vi.fn(async () => ({ state: 'unavailable', reasonCode: 'agent-hall-copy-unconfigured' }))
    const result = await createNewsroomReadClient({ hall: { list, detail: vi.fn(), copy } }).listWorkLogs?.('zh-CN')
    expect(result).toMatchObject({ state: 'available', items: [{ title: '摘要兜底' }] })
  })

  it('最近工作记录：occurredAt 缺失回落 recordedAt，不调 detail', async () => {
    const detail = vi.fn()
    const list = vi.fn(async () => page([
      item({
        seq: 1, workKey: 'postgen:fallback', occurredAt: undefined, recordedAt: '2026-12-23T05:00:00.000Z',
        actorKey: 'zodiac-snake', titleKey: 'k', summary: '摘要'
      })
    ]))
    const result = await createNewsroomReadClient({ hall: { list, detail } }).listWorkLogs?.('zh-CN')
    expect(result).toMatchObject({
      state: 'available',
      items: [{ occurredAt: '2026-12-23T05:00:00.000Z', title: '摘要' }]
    })
    expect(detail).not.toHaveBeenCalled()
  })

  it('running postgen 记录执行者取当前棒（currentStep index 经步骤负责人）；终态取最后一棒；无 currentStep 回落最后一棒', async () => {
    const list = vi.fn(async () => page([
      item({
        seq: 4, workKey: 'postgen:running-review-card', status: 'running', actorKey: 'zodiac-snake', titleKey: 'k', summary: '终审中',
        payload: {
          kind: 'post-generation', schema: 4, currentStep: { index: 7, name: '终审' },
          steps: [{ index: 5, actor: '墨鳞 · 观点评论' }, { index: 6, actor: '墨鳞 · 观点评论' }]
        }
      }),
      item({
        seq: 3, workKey: 'postgen:running-body', status: 'running', actorKey: 'zodiac-snake', titleKey: 'k', summary: '写正文',
        payload: {
          kind: 'post-generation', schema: 4, currentStep: { index: 6, name: '正文' },
          steps: [{ index: 6, actor: '巳蛇 · 新闻编辑部' }]
        }
      }),
      item({
        seq: 3, workKey: 'postgen:running-material', status: 'running', actorKey: 'zodiac-snake', titleKey: 'k', summary: '交素材单',
        payload: {
          kind: 'post-generation', schema: 4, currentStep: { index: 1, name: '素材单' },
          steps: [{ index: 0, actor: '巳蛇 · 新闻编辑部' }]
        }
      }),
      item({
        seq: 3, workKey: 'postgen:running-invalid-step', status: 'running', actorKey: 'zodiac-snake', titleKey: 'k', summary: '非法当前棒',
        payload: {
          kind: 'post-generation', schema: 4, currentStep: { index: 99, name: '越界' },
          steps: [{ index: 6, actor: '墨鳞 · 观点评论' }]
        }
      }),
      item({
        seq: 2, workKey: 'postgen:done', status: 'succeeded', actorKey: 'zodiac-snake', titleKey: 'k', summary: '已完成',
        payload: {
          kind: 'post-generation', schema: 4, currentStep: { index: 7, name: '终审' },
          steps: [{ index: 6, actor: '墨鳞 · 观点评论' }]
        }
      }),
      item({
        seq: 1, workKey: 'postgen:running-no-step', status: 'running', actorKey: 'zodiac-snake', titleKey: 'k', summary: '无当前棒',
        payload: { kind: 'post-generation', steps: [{ index: 6, actor: '苍鳞 · 素材' }] }
      })
    ]))
    const result = await createNewsroomReadClient({ hall: { list, detail: vi.fn() } }).listWorkLogs?.('zh-CN')
    expect(result).toMatchObject({ state: 'available' })
    if (result?.state !== 'available') return
    const byKey = new Map(result.items.map((row) => [row.workKey, row]))
    expect(byKey.get('postgen:running-review-card')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(byKey.get('postgen:running-body')?.executor).toBe('墨鳞 · 观点评论')
    expect(byKey.get('postgen:running-material')?.executor).toBe('苍鳞 · 素材')
    expect(byKey.get('postgen:running-material')?.executorUnknown).toBeUndefined()
    expect(byKey.get('postgen:running-invalid-step')?.executor).toBeUndefined()
    expect(byKey.get('postgen:running-invalid-step')?.executorUnknown).toBe(true)
    expect(byKey.get('postgen:done')?.executor).toBe('墨鳞 · 观点评论')
    expect(byKey.get('postgen:running-no-step')?.executor).toBeUndefined()
    expect(byKey.get('postgen:running-no-step')?.executorUnknown).toBe(true)
  })

  it('最近工作记录：postgen 记录带 payload.steps 最后一棒 actor（实际经手人）；无 steps/非 postgen 不输出 executor', async () => {
    const list = vi.fn(async () => page([
      item({
        seq: 2, workKey: 'postgen:with-steps', status: 'succeeded', actorKey: 'zodiac-snake', titleKey: 'k', summary: '带步骤',
        payload: {
          kind: 'post-generation',
          steps: [{ actor: '苍鳞 · 素材' }, { actor: '墨鳞 · 观点评论' }, { actor: '巳蛇 · 新闻编辑部' }]
        }
      }),
      item({
        seq: 1, workKey: 'postgen:no-steps', actorKey: 'zodiac-snake', titleKey: 'k', summary: '无步骤',
        payload: { kind: 'post-generation' }
      }),
      item({
        seq: 0, workKey: 'askbot:other', actorKey: 'zodiac-snake', titleKey: 'k', summary: '非 postgen',
        payload: { kind: 'other', steps: [{ actor: '墨鳞 · 观点评论' }] }
      })
    ]))
    const result = await createNewsroomReadClient({ hall: { list, detail: vi.fn() } }).listWorkLogs?.('zh-CN')
    expect(result).toMatchObject({ state: 'available' })
    if (result?.state !== 'available') return
    const byKey = new Map(result.items.map((row) => [row.workKey, row]))
    expect(byKey.get('postgen:with-steps')?.executor).toBe('巳蛇 · 新闻编辑部')
    expect(byKey.get('postgen:no-steps')?.executor).toBeUndefined()
    expect(byKey.get('askbot:other')?.executor).toBeUndefined()
  })

  it('§9.53 候选卡右键删除默认桥：未接→not-wired，固定码规范化，ok 仅 discarded 为真', async () => {
    const scope = globalThis as { window?: unknown }
    const client = createNewsroomReadClient({})
    const previous = scope.window
    try {
      delete scope.window
      await expect(client.postGenerationCandidateDelete?.('cand-1')).resolves.toEqual({
        ok: false, code: 'not-wired', detail: 'bridge-missing'
      })
      const bridge = vi.fn(async (candidateId: string) => {
        if (candidateId === 'using') return { ok: true, code: 'using', detail: 'in-use' }
        if (candidateId === 'weird') return { ok: true, code: 'not-a-code' }
        return { ok: true, code: 'discarded' }
      })
      scope.window = { platform: { dsh: { deletePostGenerationCandidate: bridge } } }
      await expect(client.postGenerationCandidateDelete?.(' cand-1 ')).resolves.toEqual({ ok: true, code: 'discarded' })
      expect(bridge).toHaveBeenLastCalledWith(' cand-1 ')
      await expect(client.postGenerationCandidateDelete?.('using')).resolves.toEqual({ ok: false, code: 'using', detail: 'in-use' })
      await expect(client.postGenerationCandidateDelete?.('weird')).resolves.toEqual({ ok: false, code: 'failed' })
    } finally {
      if (previous === undefined) delete scope.window
      else scope.window = previous
    }
  })
})
