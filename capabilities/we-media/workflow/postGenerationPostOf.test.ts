import { describe, expect, it } from 'vitest'

import { postSnapshotOfRunStepsOf } from '@capabilities/we-media'

/**
 * 契约 §4.3（架构师 2026-12-14，用户「审核通过的正文和标题的上报要独立的，不要和其他的留痕项混在一起」）：
 * `payload.post = { title, body, source }` **只从结构化字段来**，与 steps 原文／回执／素材分开；
 * 老记录没有结构化字段才回落旧解析（只读侧兜底，不回写库）。
 */
const step = (name: string, data: string, fields?: Record<string, unknown>) => ({ name, data, ...(fields === undefined ? {} : { fields }) })
const RECEIPT = '回执六项（不进正文）：\n爆点：x\n判断：y'
const messyDraft = `【正文】\n（已按审正文意见改两处，重交本单记录）\n\n${RECEIPT}\n已交：墨鳞 · 观点评论 改过的【正文】，请 巳蛇 · 新闻编辑部 再审正文。`

describe('payload.post 成品快照（契约 §4.3）', () => {
  it('① 原文塞满「已交」「回执六项」，结构化干净 → 成品只等于结构化值，source structured', () => {
    const snapshot = postSnapshotOfRunStepsOf([
      step('正文', messyDraft, { 正文: '麻了，法院暂停了董事会权力。\n\n第二段。' }),
      step('标题', '候选一堆', { title: '【标题】卧槽，钱还卡着' }),
      step('审标题', '结论：过', { verdict: '过', title: '【标题】卧槽，钱还卡着' })
    ])
    expect(snapshot).toEqual({ title: '卧槽，钱还卡着', body: '麻了，法院暂停了董事会权力。\n\n第二段。', source: 'structured' })
  })

  it('② 只有正文结构化、没有标题字段 → title 空串，不切正文首行', () => {
    const snapshot = postSnapshotOfRunStepsOf([step('正文', '【正文】\n第一行标题样式的句子。\n\n正文。', { 正文: '第一行标题样式的句子。\n\n正文。' })])
    expect(snapshot.title).toBe('')
    expect(snapshot.body).toBe('第一行标题样式的句子。\n\n正文。')
  })

  it('③ 正文缺结构化、data 里有【正文】 → 回落取到，source legacy', () => {
    const snapshot = postSnapshotOfRunStepsOf([
      step('正文', '【正文】\n麻了，正文一段。\n\n改动说明：改了。\n已交：请再审。'),
      step('标题', '【标题】卧槽，标题一句'),
      step('审标题', '【审标题】\n结论：过')
    ])
    expect(snapshot.body).toBe('麻了，正文一段。')
    expect(snapshot.title).toBe('卧槽，标题一句')
    expect(snapshot.source).toBe('legacy')
  })

  it('④ 审标题.fields.title 与 标题.fields.title 不同 → 取审标题那条（审定优先）', () => {
    const snapshot = postSnapshotOfRunStepsOf([
      step('正文', '【正文】\n正文。', { 正文: '正文。' }),
      step('标题', '候选', { title: '写手自选的那条' }),
      step('审标题', '结论：过，改选候选2', { verdict: '过', title: '审定后的那条' })
    ])
    expect(snapshot.title).toBe('审定后的那条')
    expect(snapshot.source).toBe('structured')
  })

  it('⑤ 正文/标题 steps 的 index 错位（3／11）仍取到（按步名，不按序号）', () => {
    const steps = [
      { index: 3, name: '正文', data: '【正文】\n正文。', fields: { 正文: '正文。' } },
      { index: 11, name: '审标题', data: '结论：过', fields: { verdict: '过', title: '标题一句' } }
    ]
    // 反向证据：这两个 index 都不是原来的 7／10；改成按 index 取必然落空。
    expect(postSnapshotOfRunStepsOf(steps)).toMatchObject({ title: '标题一句', body: '正文。', source: 'structured' })
    expect(steps.find((candidate) => candidate.index === 7)).toBeUndefined()
    expect(steps.find((candidate) => candidate.index === 10)).toBeUndefined()
  })

  it('⑥ 没有正文步 → post.body === ""（不拿标题棒原文当稿子；标题仍可读但无稿可推）', () => {
    const post = postSnapshotOfRunStepsOf([step('标题', '【标题】标题一句')])
    expect(post.body).toBe('')
    expect(postSnapshotOfRunStepsOf([]).body).toBe('')
  })

  it('⑥b 真机 02:36 形状：标题步先带 fields.title、后被一条 group 消息覆盖丢了 fields；审标题 fields.title=null', () => {
    // group 覆盖后的步：fields 没了，data 是群里那条【标题】原文（首行就是成品句）。
    const titleStep = step('标题', '【标题】完了，8:30 后 ETF 永续只许减仓，9 点空头交没上限分红费\n候选1：…\n选：候选1')
    const reviewStep = { ...step('审标题', '【审标题】\n结论：过，选定的标题是候选1「完了，8:30 后 ETF 永续只许减仓，9 点空头交没上限分红费」'), fields: { title: null } }
    const draftStep = step('正文', '【正文】\n今早 9 点前不看一眼保证金……', { 正文: '今早 9 点前不看一眼保证金……' })
    const post = postSnapshotOfRunStepsOf([draftStep, titleStep, reviewStep])
    expect(post.title).toBe('完了，8:30 后 ETF 永续只许减仓，9 点空头交没上限分红费')
    expect(post.body).toBe('今早 9 点前不看一眼保证金……')
    // 标题不是从字段来 → 如实记 legacy（只读兜底，不回写库）。
    expect(post.source).toBe('legacy')
  })

  it('⑥c 旧 11 棒审标题原文的引文标题不取（§9.47.1：只认 fields.title 或明确「最终标题：」）；交接话也不当标题', () => {
    const draftStep = step('正文', '【正文】\n正文。', { 正文: '正文。' })
    const titleStep = step('标题', '【标题】已交（单号 postgen:巳蛇 · 生成帖子 · 🐶 戌狗 永续持仓 10:20:36@2026-12-25T02:20:36.268Z）。\n候选 1：第一条\n候选 2：完了，涨着加杠杆，强平带贴脸了 😨\n自选候选 2：「完了」把急直接喊出来', { title: '已交（单号 postgen:巳蛇 · 生成帖子 · 🐶 戌狗 永续持仓 10:20:36@2026-12-25T02:20:36.268Z）。' })
    const reviewStep = step('审标题', '标题我审的是选定的那句「完了，涨着加杠杆，强平带贴脸了 😨」：13 个汉字，过。', { verdict: null, reason: null, round: null, title: null })
    const post = postSnapshotOfRunStepsOf([draftStep, titleStep, reviewStep])
    expect(post.title).toBe('')
    expect(post.body).toBe('正文。')
  })

  it('⑥d 旧 11 棒审标题只认 fields.title 或明确「最终标题：…」；通用「标题：」评语不取', () => {
    const draftStep = step('正文', '【正文】\n正文。', { 正文: '正文。' })
    const titleStep = step('标题', '【标题】标题步成品', { title: '标题步成品' })
    const fieldReview = step('审标题', '结论：过', { verdict: '过', title: '审标题字段标题' })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, fieldReview]).title).toBe('审标题字段标题')
    const markerReview = step('审标题', '结论：过\n最终标题：最终标题行成品', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, markerReview]).title).toBe('最终标题行成品')
    const commentReview = step('审标题', '结论：过\n标题：标题步成品（38 字符）→ 过。评语', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, commentReview]).title).toBe('标题步成品')
  })

  it('⑦ 推送正文来自 post 快照（notifier 不再自己解析 steps）', async () => {
    const { postGenerationNotificationOf } = await import('@capabilities/we-media')
    const run = {
      workKey: 'postgen:x@t',
      workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
      roomId: 'room-1', roomName: 'x',
      steps: [
        { at: 't1', actor: '墨鳞', name: '正文', data: messyDraft, ms: 1, index: 7, fields: { 正文: '麻了，正文一段。' } },
        { at: 't2', actor: '墨鳞', name: '审标题', data: '结论：过', ms: 1, index: 10, fields: { verdict: '过', title: '卧槽，标题一句' } }
      ],
      ok: true, detail: '', seconds: 1, nudges: 0, redos: 0, stuckAt: null
    } as never
    const material = { itemId: '', title: '素材标题', body: '素材正文', publishedAt: '' }
    const body = String(postGenerationNotificationOf({ run, material, at: 't' }).rendered?.['zh-CN']?.body)
    // 2026-12-15 用户：群名一行在**最前**，帖子标题紧贴正文（不夹在标题与正文之间）。
    expect(body.split('\n')[0]).toBe('x')
    expect(body.split('\n')[1]).toBe('卧槽，标题一句')
    expect(body).toContain('麻了，正文一段。')
    expect(body).not.toContain('回执六项')
    expect(body).not.toContain('已交')
  })

  it('⑧ 12:08 真机形状：标题棒只交计划话、审标题未交 → 快照标题空，不拿正文首句顶替', () => {
    const bodyFirst = '今天下午4点BTC期权月度到期前，5万还没站稳，这会儿冲进去的钱很可能被到期日那一下收走。'
    const handoff = '收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。'
    const draftStep = step('正文', `${bodyFirst}\n\n收盘49,364.30美元。`, { 正文: `${bodyFirst}\n\n收盘49,364.30美元。` })
    const titleStep = step('标题', handoff, { title: handoff })
    const post = postSnapshotOfRunStepsOf([draftStep, titleStep] as never)
    expect(post.title).toBe('')
    expect(post.body).toContain('收盘49,364.30美元。')
    expect(post.title).not.toBe(bodyFirst)
  })

  it('⑨ A107/12-26 真机：标题步有有效【标题】、终审 fields.title 空且原文写「标题：<原题>（38 字符）→ 过…」→ 取标题步成品，不取终审评语', () => {
    const clean = 'ETH 多头平仓离场，强平带 1465.2–1565 距现价只有 0.12%'
    const draftStep = step('正文', '【正文】\n正文。', { 正文: '正文。' })
    const titleStep = step('标题', `候选1：${clean}\n候选2：费率贴到 0.001%\n\n【标题】${clean}`, { title: null })
    const reviewStep = step('终审', `结论：过\n\n审稿八条（逐条）：\n1 逻辑连贯：过\n\n标题：${clean}（38 字符）→ 过。是成品标题；与正文同一件事；未编造主体、日期、原因。`, { verdict: '过', title: null })
    const post = postSnapshotOfRunStepsOf([draftStep, titleStep, reviewStep])
    expect(post.title).toBe(clean)
    expect(post.title).not.toContain('38 字符')
    expect(post.title).not.toContain('→ 过')
  })

  it('⑨b 终审原文只认明确标注「最终标题：…」；「标题：」评语不当标题', () => {
    const draftStep = step('正文', '【正文】\n正文。', { 正文: '正文。' })
    const titleStep = step('标题', '【标题】标题步成品', { title: '标题步成品' })
    const commentary = step('终审', '结论：过\n标题：标题步成品（38 字符）→ 过。评语', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, commentary]).title).toBe('标题步成品')
    const explicit = step('终审', '结论：过\n最终标题：终审明确标注的成品标题', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, explicit]).title).toBe('终审明确标注的成品标题')
    const quoted = step('终审', '结论：过\n最终标题：「终审明确标注的带引号标题」', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([draftStep, titleStep, quoted]).title).toBe('终审明确标注的带引号标题')
    const noStepTitle = step('标题', '【标题】')
    expect(postSnapshotOfRunStepsOf([draftStep, noStepTitle, commentary] as never).title).toBe('')
  })

  it('⑩ 旧 9 棒 Bitcoin 真形状：标题步【标题】真成品、终审「标题：过（成品标题…）」评语不覆盖；8 棒正文棒同次交标题优先于终审评语', () => {
    const realTitle = '圣诞日 5 万没守住，BTC 隔天跌回 49,100'
    const oldTitleStep = step('标题', `候选1：${realTitle}\n\n【标题】${realTitle}`, { title: null })
    const oldFinalStep = step('终审', '结论：过\n标题：过（成品标题，与正文同一件事，数字与正文一致）', { verdict: '过', title: null })
    expect(postSnapshotOfRunStepsOf([step('正文', '【正文】\n正文。', { 正文: '正文。' }), oldTitleStep, oldFinalStep]).title).toBe(realTitle)
    const bodyStep = step('正文', `【标题】${realTitle}\n【正文】\n正文。`, { 正文: '正文。', title: realTitle })
    expect(postSnapshotOfRunStepsOf([bodyStep, oldFinalStep]).title).toBe(realTitle)
    const bodyMarkerOnly = step('正文', `【标题】${realTitle}\n【正文】\n正文。`)
    expect(postSnapshotOfRunStepsOf([bodyMarkerOnly, oldFinalStep]).title).toBe(realTitle)
  })
})
