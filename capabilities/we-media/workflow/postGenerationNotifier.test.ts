import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import {
  channelPlainTextOf, postBodyOfStep, postGenerationNotificationOf, postGenerationNotificationOfRevision, plainPhoneText,
  registerPostAgentDirectory, registerPostKickoffCopy, registerPostNewsReadPort, weMediaRoleRows
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'

/**
 * 「生成帖子」推送的守卫（用户与 Chief 2026-12-13，事件签署于 `a0e13c57a`）：
 * 1. 事件 id 用签署人落的常量；去重变量按批准表模板 `post-generation:{runAt}` 逐字给；
 * 2. 走独立命名空间 `test`，不吃真实通知的去重键；
 * 3. 文案交给平台按事件键渲染（标题里的【测试】在 i18n 表里），这里只给两个参数；
 * 4. 正文纯文本、不出现内部标识（itemId / requestKey）；
 * 5. 成功推稿子、失败推「卡在谁（第几棒）」。
 */
const material = {
  itemId: 'news-abc-123',
  title: 'BTC 算力创新高',
  body: '正'.repeat(500),
  publishedAt: '2026-12-13T01:00:00.000Z',
  url: 'https://example.com/news-1'
}

const runOf = (overrides: Partial<GroupTaskRun> = {}): GroupTaskRun => {
  const lead = { id: 'b1', name: '白鳞 · 选题' }
  return Object.freeze({
    workKey: 'postgen:x',
    workflow: {
      workKeyPrefix: 'postgen', name: '巳蛇 · 生成帖子 · BTC 算力创新高', lead,
      members: [lead, { id: 'b2', name: '青鳞 · 快讯' }, { id: 'b3', name: '巳蛇 · 新闻编辑部' }],
      goal: '写帖', each: {}
    },
    roomId: 'room-1',
    roomName: '巳蛇 · 生成帖子 · BTC 算力创新高',
    steps: [
      { at: '2026-12-13T02:00:00.000Z', actor: '白鳞 · 选题', name: '选题判断', data: '**选题判断**：值得写', ms: 1_000, index: 0 },
      {
        at: '2026-12-13T02:01:00.000Z',
        actor: '青鳞 · 快讯',
        name: '正文',
        data: '已交：青鳞 · 快讯 改好口径的快讯稿，请 巳蛇 · 新闻编辑部 过稿。\n\n【正文】\n正文第一段。\n\n等到最终值出来，你按结算价认这一刀吗？\n\n【回执】\n爆点：算力新高\n依据：①原文 ②披露\n反证：单点数据\n失效条件：口径改\n身份：BTC 持有者',
        ms: 60_000,
        index: 1
      },
      { at: '2026-12-13T02:02:00.000Z', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发\n\n五段都在，数字照原文。\n\n标题：优先层也不保本，先看这一刀', ms: 60_000, index: 2, fields: { title: '优先层也不保本，先看这一刀' } }
    ],
    ok: true,
    detail: '通过',
    seconds: 120,
    nudges: 0,
    redos: 0,
    stuckAt: null,
    ...overrides
  })
}

// 能力包自带的角色行与新闻读口：用例直接建 runner 时自己登记一次，不 import 产品。
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))
registerPostNewsReadPort(postNewsReadPort)
registerPostKickoffCopy({
  receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
  sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
})

describe('推送形状（2026-12-15 用户：标题和正文要连在一起，群名挪到最前面）', () => {
  it('第一行群名、第二行帖子标题、空行、正文', () => {
    const body = String(postGenerationNotificationOf({ run: runOf(), material, at: 't' }).rendered?.['zh-CN']?.body)
    const lines = body.split('\n')
    // 用户 2026-12-15 05:03：「这两行位置换一下，标题和正文要连在一起」——群名不能把标题和正文隔开。
    expect(lines[0]).toBe(runOf().roomName)
    expect(lines[1]).toBe('优先层也不保本，先看这一刀')
    expect(lines[2]).toBe('')
    expect(lines[3]).toBe('正文第一段。')
    // 群名是裸的一行，不加前缀。
    expect(lines[0]!.startsWith('群名')).toBe(false)
  })

  it('没有群名（run.roomName 空）就不加那一行，标题仍在正文上面', () => {
    const body = String(postGenerationNotificationOf({ run: runOf({ roomName: '  ' }), material, at: 't' }).rendered?.['zh-CN']?.body)
    const lines = body.split('\n')
    expect(lines[0]).toBe('优先层也不保本，先看这一刀')
    expect(lines[1]).toBe('')
    expect(lines[2]).toBe('正文第一段。')
  })

  it('真机 02:36 形状：标题步 fields 被 group 覆盖丢了、审标题 fields.title=null → 推送标题是定稿那句，不是新闻原标题', () => {
    const base = runOf()
    const steps = [
      { at: 't1', actor: '墨鳞 · 观点评论', name: '正文', data: '【正文】\n今早 9 点前不看一眼保证金，做空这三只就该知道怕。', ms: 1, index: 7, fields: { 正文: '今早 9 点前不看一眼保证金，做空这三只就该知道怕。' } },
      { at: 't2', actor: '墨鳞 · 观点评论', name: '标题', data: '【标题】完了，8:30 后 ETF 永续只许减仓，9 点空头交没上限分红费\n候选1：…\n选：候选1', ms: 1, index: 9 },
      { at: 't3', actor: '巳蛇 · 新闻编辑部', name: '审标题', data: '【审标题】\n结论：过', ms: 1, index: 10, fields: { title: null } }
    ]
    const body = String(postGenerationNotificationOf({ run: { ...base, steps } as typeof base, material, at: 't' }).rendered?.['zh-CN']?.body)
    const lines = body.split('\n')
    expect(lines[0]).toBe(base.roomName)
    expect(lines[1]).toBe('完了，8:30 后 ETF 永续只许减仓，9 点空头交没上限分红费')
    expect(lines[1]).not.toBe(material.title)
  })
})

describe('改版推送形状（2026-12-15 用户：标题和正文要连在一起）', () => {
  it('改版 · 第 N 版 → 群名 → 标题 → 空行 → 正文', () => {
    const body = String(postGenerationNotificationOfRevision({
      at: 't', version: 2, title: '改后标题', body: '改后正文', roomName: '巳蛇 · 生成帖子 · 某新闻'
    }).rendered?.['zh-CN']?.body)
    expect(body.split('\n').slice(0, 5)).toEqual([
      '改版 · 第 2 版',
      '巳蛇 · 生成帖子 · 某新闻',
      '改后标题',
      '',
      '改后正文'
    ])
  })

  it('没带群名就不加那一行，改版标记下面直接是标题', () => {
    const body = String(postGenerationNotificationOfRevision({
      at: 't', version: 3, title: '改后标题', body: '改后正文'
    }).rendered?.['zh-CN']?.body)
    expect(body.split('\n').slice(0, 4)).toEqual(['改版 · 第 3 版', '改后标题', '', '改后正文'])
  })
})

describe('推送正文只认交付物（2026-12-14 用户：切不穷举所有情况）', () => {
  it('正文那一步带了 fields.正文 → 推送正文就是它，原文里的改动说明/已交都不进稿', () => {
    const messy = [
      '【正文】',
      '（已按审正文意见改两处，重交本单记录）',
      '',
      '麻了，12 月 8 日法院暂停了董事会权力。',
      '',
      '改动说明：身份句并进第 1 段末尾。',
      '已交：墨鳞 · 观点评论 改过的【正文】，请 巳蛇 · 新闻编辑部 再审正文。'
    ].join('\n')
    const base = runOf()
    const withFields = {
      ...base,
      steps: base.steps.map((step) => step.name === '正文'
        ? { ...step, data: messy, fields: { 正文: '麻了，12 月 8 日法院暂停了董事会权力。' } }
        : step)
    } as typeof base
    const body = String(postGenerationNotificationOf({ run: withFields, material, at: 'x' }).rendered?.['zh-CN']?.body)
    expect(body).toContain('麻了，12 月 8 日法院暂停了董事会权力。')
    expect(body).not.toContain('改动说明')
    expect(body).not.toContain('已交')
  })
})

describe('生成帖子：推手机', () => {
  it('成功：事件常量、不再是 test 命名空间、去重变量按模板、正文是纯文本稿子', () => {
    const request = postGenerationNotificationOf({ run: runOf(), material, at: '2026-12-13T02:03:00.000Z' })
    // 事件 id 与生产者 id 由产品提交口补（静态门禁只扫产品侧键表）；内容层不许带产品 id。
    expect('eventTypeId' in request).toBe(false)
    expect('producerId' in request).toBe(false)
    // 用户 2026-12-13：「还【测试】这个是标准流程了」——不再走 test 命名空间，与真实通知同一去重域。
    expect(request.namespace).toBeUndefined()
    // 批准表模板是 post-generation:{runAt}：变量名一个都不能错，否则平台按 missing-dedupe-key 拒收。
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { runAt: '2026-12-13T02:03:00.000Z' } })
    // 标题位＝**发送者头**（用户 2026-12-14：像酉鸡那样带头像与名称），不走「帖子生成结果 · {title}」模板。
    expect(request.rendered?.['zh-CN']?.title).toBe('🐍 巳蛇 · 新闻编辑部')
    // 帖子标题（审稿那一棒单独起的那句）单独一行置于正文首行，不塞进发送者位；群名在它上面一行。
    const body = String(request.rendered?.['zh-CN']?.body)
    expect(body.split('\n')[0]).toBe(runOf().roomName)
    expect(body.split('\n')[1]).toBe('优先层也不保本，先看这一刀')
    // 纯文本：Markdown 标记不出现；稿子正文在。
    expect(body).not.toMatch(/\*\*|^##|^---/m)
    expect(body).toContain('正文第一段')
    // 正文结构（用户 2026-12-14）：帖子标题单独一行 → 帖子正文；**不再夹「结论：可发」**（他要复制正文发出去）。
    expect(body).not.toContain('结论：')
    expect(body).toContain('正文第一段。')
    expect(body).toContain('你按结算价认这一刀吗？')
    for (const shell of ['回执', '依据：', '反证', '失效条件', '已交：', '审稿：', '选题判断']) {
      expect(body).not.toContain(shell)
    }
    // 内部标识不上屏。
    expect(body).not.toContain('news-abc-123')
    expect(JSON.stringify(request.rendered)).not.toContain('news-abc-123')
    // 英文那一份也要齐（提交期要求两份）；头是英文名。
    expect(request.rendered?.['en-US']?.title).toContain('Snake')
    expect(request.titleParams).toBeUndefined()
  })

  /**
   * 素材 id 走**结构化字段**（2026-12-14）：读者在手机上回复这条推送再要一篇时，
   * 平台按它把原文取回来；正文里那行「素材 id：…」只是给人看的，不再被当依据。
   */
  it('把素材 id 结构化交给通知记录；没有 id 就不带这个键', () => {
    const withId = postGenerationNotificationOf({ run: runOf(), material, at: '2026-12-13T02:03:00.000Z' })
    expect(withId.sourceItemId).toBe('news-abc-123')
    const withoutId = postGenerationNotificationOf({
      run: runOf(), material: { ...material, itemId: '' }, at: '2026-12-13T02:03:00.000Z'
    })
    expect('sourceItemId' in withoutId).toBe(false)
  })

  it('失败：有业务给的那句就只用它，同一句不许出现两遍', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ ok: false, steps: [], detail: '卡在点名：白鳞 · 选题 一直没开口（180 秒 × 3 次，还差 3 棒）', stuckAt: { who: '白鳞 · 选题', step: '第 1 棒' } }),
      material,
      at: '2026-12-13T02:04:00.000Z',
      delivered: false,
      failureDetail: '卡在 白鳞 · 选题（第 1 棒：没交选题判断）'
    })
    const body = String(request.rendered?.['zh-CN']?.body)
    expect(body).toBe('卡在 白鳞 · 选题（第 1 棒：没交选题判断）')
    // 红证：旧实现会拼成「卡在 白鳞 · 选题 (第 1 棒) · 卡在 白鳞 · 选题（第 1 棒：没交选题判断）」。
    expect(body.match(/卡在 白鳞/gu)).toHaveLength(1)
    expect(body).not.toContain('(第 1 棒) · 卡在')
    // 运行时的过程长句不进手机。
    expect(body).not.toContain('一直没开口')
    expect(body).not.toContain('180 秒')
  })

  it('失败：没有业务那句时，用 stuckAt 拼一句，不重复', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ ok: false, steps: [], detail: '卡在交接：青鳞 · 快讯 一直没开口', stuckAt: { who: '青鳞 · 快讯', step: '第 2 棒' } }),
      material,
      at: '2026-12-13T02:04:00.000Z',
      delivered: false
    })
    const body = String(request.rendered?.['zh-CN']?.body)
    expect(body).toBe('卡在 青鳞 · 快讯（第 2 棒）')
    expect(body.match(/卡在/gu)).toHaveLength(1)
    expect(body).not.toContain('news-abc-123')
  })

  it('零处理：plainPhoneText 不再清洗任何标记（原样返回）', () => {
    const raw = '## 标题\n**粗**\n---\n> 引用\n`行内`'
    expect(plainPhoneText(raw)).toBe(raw)
  })

  it('渠道出口唯一一次转换：手机只收纯文本时才剥标记', () => {
    expect(channelPlainTextOf('## 标题\n**粗**\n---\n> 引用\n`行内`')).toBe('标题\n粗\n引用\n行内')
  })

  it('无标记的稿：整条原文照推，不截断（宁可多，不许丢）', () => {
    const whole = '标题\n\n第一段。\n\n第二段。'
    expect(postBodyOfStep(whole)).toBe(whole)
  })

  it('只有【正文】没有【回执】：取到末尾', () => {
    expect(postBodyOfStep('说明一句\n\n【正文】\n标题\n\n正文。')).toBe('标题\n\n正文。')
  })
})

describe('推送标题与结论（用户 2026-12-13）', () => {
  it('① 标题只从审稿明确最终标题取，正文首行是整句也留在正文里；通用「标题：」评语不取', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ steps: [
        { at: 't1', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 1_000, index: 0 },
        { at: 't2', actor: '青鳞 · 快讯', name: '正文', data: '【正文】\n第一段就是正文。\n\n第二段。', ms: 2_000, index: 1 },
        { at: 't3', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：发\n最终标题：先看这一刀', ms: 3_000, index: 2 }
      ] }),
      material,
      at: '2026-12-13T02:04:30.000Z',
      delivered: true
    })
    expect(request.rendered?.['zh-CN']?.title).toBe('🐍 巳蛇 · 新闻编辑部')
    const body = String(request.rendered?.['zh-CN']?.body)
    expect(body).toContain('先看这一刀')   // 标题进正文首行，不塞发送者位
    expect(body).toContain('第一段就是正文。')
    expect(body).toContain('第二段。')
  })

  it('② 稿件没有标题行 → **不拿新闻原标题顶标题行**（用户口径：标题不许回落 material.title），正文不丢', () => {
    const noTitle = '正文第一段。\n\n正文第二段。'
    const request = postGenerationNotificationOf({
      run: runOf({ steps: [
        { at: 't1', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 1_000, index: 0 },
        { at: 't2', actor: '青鳞 · 快讯', name: '正文', data: noTitle, ms: 2_000, index: 1 },
        { at: 't3', actor: '巳蛇 · 新闻编辑部', name: '审稿', data: '结论：可发', ms: 3_000, index: 2 }
      ] }),
      material,
      at: '2026-12-13T02:05:00.000Z',
      delivered: true
    })
    const body = String(request.rendered?.['zh-CN']?.body)
    // 2026-12-15 口径：没有定稿标题就不印标题行，绝不拿素材新闻标题当帖子标题推出去。
    // （群名那一行本身带新闻名，所以判「有没有单独一行是新闻标题」，不判整段含不含。）
    const lines = body.split('\n')
    expect(lines).not.toContain(material.title)
    expect(lines[0]).toBe(runOf().roomName)
    expect(lines[1]).toBe('')
    expect(lines[2]).toBe('正文第一段。')
    expect(body).not.toContain('结论：') // 推送只给帖子本身，不夹内部判断句
    expect(body).toContain('正文第二段')
  })

  it('③ 审稿那棒没交也不编结论：推送里一个字都不出现「结论」，只给帖子本身', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ steps: [
        { at: 't1', actor: '白鳞 · 选题', name: '选题判断', data: '选题判断：值得写。', ms: 1_000, index: 0 },
        { at: 't2', actor: '青鳞 · 快讯', name: '正文', data: '标题行\n\n正文第一段。', ms: 2_000, index: 1 }
      ] }),
      material,
      at: '2026-12-13T02:06:00.000Z',
      delivered: true
    })
    const body = String(request.rendered?.['zh-CN']?.body)
    expect(body).not.toContain('结论')
    expect(body).toContain('正文第一段')
  })
})

describe('零处理：源码扫描（引用/正文链路上不许有清洗）', () => {
  it('④ postGenerationPost 的 plainPostText 不再做任何 replace/trim；渠道转换只有 notifier 那一处且写了理由', () => {
    const postSource = readFileSync(join(__dirname, '../contracts/postGenerationPost.ts'), 'utf8')
    const plainBody = postSource.slice(postSource.indexOf('export function plainPostText'), postSource.indexOf('export function postBodyOfStep'))
    expect(plainBody).not.toMatch(/\.replace\(|\.trim\(|\.normalize\(/u)
    const notifierSource = readFileSync(join(__dirname, 'postGenerationNotifier.ts'), 'utf8')
    // 白名单：唯一一次渠道转换，函数名与注释都写明「渠道」「转纯文本」。
    expect(notifierSource).toContain('channelPlainTextOf')
    expect(notifierSource).toMatch(/渠道出口唯一的一次转换/u)
  })
})
