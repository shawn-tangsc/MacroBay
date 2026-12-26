import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  ENABLED_ZODIAC_IDS,
  roleDivisionRule,
  ENABLED_ROSTER_IDS,
  LEGACY_AGENT_PRESET,
  buildChiefInstructions,
  buildRosterInstructions,
  buildRosterPlans,
  ensureDsBotRoster
} from './dshDsBotRoster.ts'
import { DSH_DATA_GUARD, DSH_PRESETS, PERSONA_SCOPE_RULE } from './dshPresets.ts'
import { CHIEF_PERSONA } from '@platform/ai/agent/roles/chiefRole.ts'
import { CHIEF_NAME, buildChannelBotInstructions, buildRosterRunInput } from './dshDsBotRosterInputs.ts'

/**
 * 这一笔的判据都在这里：走真路径、幂等、三种失败分开、**没有会话目录就不算成功**。
 * 真启动 E2E 是下一笔（本轮明确不 spawn 子进程）。
 */

const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=tok'

/**
 * 平台适配器（net.fetch）在 `redirect: 'manual'` 下会**取消** 303（真机日志 `Redirect was cancelled`），
 * 拿不到 Set-Cookie。所以现在握手是「跟随重定向、靠 cookie 罐」，这里用 200 表示已通过鉴权。
 */
function handshakeOk(): Response {
  return new Response('', { status: 200 })
}

function created(id: string): Response {
  return new Response(JSON.stringify({ ok: true, value: { id } }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function refused(message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: { message } }), { status: 200 })
}

const plans = buildRosterPlans({ sharedWriting: '共用写法段落' })

describe('角色清单：三条内置角色已退役，只剩十二个生肖', () => {
  it('十二个生肖全部进名单，顺序跟着 12 行表（鼠牛虎兔龙蛇马羊猴鸡狗猪）', () => {
    // 小弟的 id 也是 zodiac- 开头（zodiac-monkey-fetch），所以这里按「12 生肖清单」断言，
    // 不用前缀筛（2026-12-11）。
    const zodiac = ENABLED_ZODIAC_IDS
    expect(zodiac).toEqual([
      'zodiac-rat', 'zodiac-ox', 'zodiac-tiger', 'zodiac-rabbit', 'zodiac-dragon', 'zodiac-snake',
      'zodiac-horse', 'zodiac-goat', 'zodiac-monkey', 'zodiac-rooster', 'zodiac-dog', 'zodiac-pig'
    ])
  })

  it('用户 2026-12-10 退役的三条不再进名单，剩下 12 条全是生肖', () => {
    // 退役只从名单里拿掉，不删除任何代码或技能；已有 bot 由启动期退役流程删掉。
    for (const retired of ['macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor']) {
      expect(ENABLED_ROSTER_IDS).not.toContain(retired)
    }
    // 2026-12-11：名单除 12 生肖外还有巳蛇的四个写手——按集合断言，不写死条数。
    expect(new Set(ENABLED_ROSTER_IDS)).toEqual(new Set([
      'zodiac-rat', 'zodiac-ox', 'zodiac-tiger', 'zodiac-rabbit', 'zodiac-dragon', 'zodiac-snake',
      'zodiac-horse', 'zodiac-goat', 'zodiac-monkey', 'zodiac-rooster', 'zodiac-dog', 'zodiac-pig',
      'publish-writer-bailin', 'publish-writer-qinglin', 'publish-writer-molin', 'publish-writer-jinlin',
      'publish-writer-yinlin', 'publish-material-canglin',
      'ox-division-fetcher', 'ox-division-checker', 'zodiac-monkey-fetch', 'zodiac-monkey-digest',
      'zodiac-monkey-news-a', 'zodiac-monkey-news-b'
    ]))
    expect(plans.map((plan) => plan.id)).toEqual(ENABLED_ROSTER_IDS)
    for (const plan of plans) {
      expect(plan.model).toBe('deepseek-official/deepseek-flash')
      expect(plan.instructions).toContain(DSH_DATA_GUARD)
      expect(plan.instructions).toContain('共用写法段落')
    }
  })

  it('工具那一段写的是模型真能点到的全名（带 mcp__macrobay__ 前缀），不是业务短名', () => {
    // 2026-12-05 真机：十二个生肖都带工具进了会话，但人设里只写 `get_daily_pulse`，
    // 它们照样答「拿不到」。工具在会话里的名字是 `mcp__macrobay__get_daily_pulse`，这里就写这个。
    const rabbit = plans.find((plan) => plan.id === 'zodiac-rabbit')!
    expect(rabbit.instructions).toContain('`mcp__macrobay__get_daily_pulse`')
    expect(rabbit.instructions).toContain('`mcp__macrobay__get_latest_conclusion`')
    // 短名不许单独出现（否则模型会去点一个不存在的工具）。
    expect(rabbit.instructions).not.toContain('`get_daily_pulse`')
  })

  it('小道童人设：是谁/擅长/怎么说/忌，不带段序；护栏改成事实描述', () => {
    const text = buildChiefInstructions({ sharedWriting: '共用写法段落' })
    expect(CHIEF_PERSONA.startsWith('你是小道童，化形三百年上下')).toBe(true)
    expect(CHIEF_PERSONA).toContain('仍作少年相，十六七')
    expect(CHIEF_PERSONA).toContain('你在软件里管「应用内调度」')
    expect(CHIEF_PERSONA).toContain('把大家的结论收成一句')
    // 「下一步」限定为「我接下来做什么、你去哪看」，不许读成行情判断。
    expect(CHIEF_PERSONA).toContain('我接下来做什么、你去哪看')
    expect(CHIEF_PERSONA).toContain('忌：')
    for (const word of ['先结论', '再一句', '先…再', '逐项', '几段', '几块']) {
      expect(CHIEF_PERSONA, `人设出现段序词：${word}`).not.toContain(word)
    }
    expect(CHIEF_PERSONA.length).toBeLessThanOrEqual(220)
    // 护栏：不再教它答「拿不到」；调度口径没跟着人设一起丢。
    expect(text).toContain('只读工具')
    expect(text).not.toContain('当前没有接入观潮平台的数据')
    expect(text).toContain(PERSONA_SCOPE_RULE)
    expect(text).toContain('汇总')
    expect(text).toContain('默认入口')
  })

  it('派活判据：要帖子走 generate_post，问一句走 delegate_work（2026-12-12 措辞变就换路那个 bug）', () => {
    // 2026-12-10 真机：能力项挂的 MCP 工具在会话里叫 `mcp__<能力名>__<工具名>`，
    // 人设里只写 `ask_bot`，祖师爷就「找不到这种办理方式」，退回旧路把过程稿甩给读者。
    // 2026-12-13 用户拍板「严格沿用这一套」：要帖子不再走 ask_bot + workflow post（旧线停用），改调 generate_post。
    const instructions = buildChannelBotInstructions({ sharedWriting: '共用写法段落' })
    expect(instructions).toContain('`mcp__macrobay__generate_post`')
    expect(instructions).not.toContain('`mcp__macrobay__ask_bot` + workflow `post`')
    expect(instructions).toContain('**只是问一句、拿个答案**')
    // 同一件事换措辞结果必须一样：只按意图判，不拿话术列表当判据（真机「给我个稿子」被当成不发）。
    expect(instructions).toContain('要一篇能看的帖子')
    expect(instructions).toContain('不是词表')
    // 引用优先：读者引用哪条就用哪条，不许换成新闻库最新那条、不许自己挑一条。
    expect(instructions).toContain('读者引用的那条')
    expect(instructions).toContain('不许换成新闻库最新那条')
    // 模棱两可先问：不猜、不默认（用户 2026-12-13 要求）。
    expect(instructions).toContain('这条素材还缺正文或链接：请把标题和正文（或链接）发给我，我再开始生成。')
    expect(instructions).toContain("This material needs a body or a link. Send me the title and body (or a link), and I'll start.")
    expect(instructions).toContain('不许默认')
    expect(instructions).not.toContain('**默认走 `post`**')
    // 2026-12-25 §9.14：generate_post 两模式（有素材/观点 A 直起单；只要帖子 B 按分选材），不投候选。
    expect(instructions).toContain('不再把素材投成候选')
    expect(instructions).toContain('viewpointTitle')
    expect(instructions).toContain('只要一篇帖子')
    expect(instructions).toContain('started=已开始生成')
    expect(instructions).not.toContain('只把素材**投成候选素材**给巳蛇')
    expect(instructions).not.toContain('只有巳蛇初读可写并被挑中后')
    expect(instructions).not.toContain('照实只回读者这一句')
    expect(instructions).not.toContain('立刻只回读者一句「已经安排」')
    // 读者问「好了吗」→ 查只读进度口再答；还在跑不给结论，查不到就说查不到。
    expect(instructions).toContain('mcp__macrobay__post_generation_progress')
    // 读者原话原样传导：整段塞进 readerMessage，不许总结成一句。
    expect(instructions).toContain('readerMessage')
    expect(instructions).toContain('不许自己总结成一句')
    expect(instructions).toContain('还在跑就只说进度')
    expect(instructions).toContain('查不到这一单')
  })

  it('生肖人设里不出现任何派活禁令（用户 2026-12-10：以后任何角色都可能派活）', () => {
    // **全量常驻预置**：小弟（seedOnStartup: false）不建常驻 bot，不在计划里；
    // 其余（含未启用的两只）全测，否则「11 只都干净」这句是假的。
    const allIds = DSH_PRESETS.filter((preset) => preset.seedOnStartup !== false).map((preset) => preset.id)
    const plans = buildRosterPlans({ sharedWriting: '共用写法段落', ids: allIds })
    expect(plans.map((plan) => plan.id)).toEqual([...allIds])
    for (const plan of plans) {
      // 防的是我们又把「只有祖师爷能派」这条限制写回去。
      expect(plan.instructions, `${plan.id} 出现了派活禁令`).not.toContain('不许调用')
      expect(plan.instructions, `${plan.id} 出现了派活禁令`).not.toContain('禁止调用')
      // 2026-12-12 用户定调「完成的 bot 自己推动」：派活用法必须写进常识——
      // 只写「交给那一块最清楚的角色」，工具在手它们也不会用（@ 空动作那次就是这么错的）。
      expect(plan.instructions, `${plan.id} 没写派活用法`).toContain('delegate_work')
      // 留痕产出那条路（ask_bot + workflow）仍不写进角色：那是工作流/祖师爷的事。
      expect(plan.instructions, `${plan.id} 写了 ask_bot 用法`).not.toContain('mcp__macrobay__ask_bot')
      // 生成帖子那条标准流程只给频道入口：生肖人设里不出现这把工具（用户 2026-12-13「严格沿用这一套」）。
      expect(plan.instructions, `${plan.id} 写了 generate_post 用法`).not.toContain('mcp__macrobay__generate_post')
    }
    // 祖师爷那边要帖子走 generate_post（2026-12-13 用户拍板：标准流程只有这一条）。
    const channel = buildChannelBotInstructions({ sharedWriting: '共用写法段落' })
    expect(channel).toContain('`mcp__macrobay__generate_post`')
  })

  it('§9.14 回执文案：祖师爷提示词列 9 条中英定稿逐字，不再让祖师爷转述 detail', () => {
    const channel = buildChannelBotInstructions({ sharedWriting: '共用写法段落' })
    for (const copy of [
      '已开始生成。', 'Generation started.',
      '这条素材还缺正文或链接：请把标题和正文（或链接）发给我，我再开始生成。',
      "This material needs a body or a link. Send me the title and body (or a link), and I'll start.",
      '候选还在评分，稍后再试。', 'Candidates are still being scored · try again later.',
      '现在没有可选的素材。', 'No candidate is selectable right now.',
      '读不到候选池，稍后再试。', "Couldn't read the candidate pools · try again later.",
      '这条素材已经过了时效，不能拿来生成帖子。', "This material is past its usable window, so I can't write a post from it.",
      '现在正忙，稍后再试。', 'Still busy · try again later.',
      '没开始生成，稍后再试。', "Couldn't start generation · try again later.",
      '生成功能还没接上，暂时不能开始生成。', "Generation isn't connected yet, so I can't start right now."
    ]) {
      expect(channel).toContain(copy)
    }
    expect(channel).not.toContain('把工具 detail 里的时效原因照实转述')
  })

  it('人设文本 = 护栏 + 角色 instructions + 共用写法（三段都来自已有来源）', () => {
    const text = buildRosterInstructions({ persona: '角色人设原文', sharedWriting: '共用写法段落' })
    expect(text.startsWith(DSH_DATA_GUARD)).toBe(true)
    expect(text).toContain('角色人设原文')
    expect(text).toContain('共用写法段落')
    expect(plans[0]!.instructions).toContain(DSH_DATA_GUARD)
    expect(plans[0]!.instructions).toContain('共用写法段落')
  })
})

describe('建角色：成功路径', () => {
  it('先握手拿 cookie，再 create-bot，返回 id 且有会话目录才算成功', async () => {
    const calls: string[] = []
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if ((init?.method ?? 'GET') === 'GET') {
        // 生产走 net.fetch：`redirect: 'manual'` 会取消重定向（Redirect was cancelled），
        // 303 的 Set-Cookie 因此永远拿不到。这条守卫钉住「握手必须跟随重定向」。
        expect(init?.redirect).toBeUndefined()
        return handshakeOk()
      }
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: { name?: string; instructions?: string; section?: string; avatar?: { shape?: string; image?: string } } }
      if (body.endpoint === 'update-bot') return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
      expect(body.endpoint).toBe('create-bot')
      expect(plans.map((plan) => plan.name)).toContain(body.payload.name)
      expect(body.payload.instructions ?? '').toContain(DSH_DATA_GUARD)
      // 用户 2026-12-11：每个模块一个侧栏分组；主人用自己的模块名，写手/小弟用**主人的**模块名。
      expect(body.payload.section).toBe(plans.find((plan) => plan.name === body.payload.name)?.section)
      const plan = plans.find((candidate) => candidate.name === body.payload.name)
      expect(body.payload.avatar).toEqual(
        plan?.avatarImage === undefined ? { shape: plan?.shape } : { image: plan.avatarImage }
      )
      // 不再手动带 cookie：同源 cookie 由网络栈自动附上（这正是修 303 的关键）
      expect((init?.headers as Record<string, string>).cookie).toBeUndefined()
      return created(`session-${body.payload.name}`)
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl,
      sessionExists: (id) => id.startsWith('session-')
    })
    expect(outcome.failure).toBeUndefined()
    // 图片头像随 create-bot 一起提交（payload.avatar.image），不再建完再补 update-bot。
    expect(outcome.created.map((entry) => entry.id).filter((id) => !id.endsWith(':avatar'))).toEqual(ENABLED_ROSTER_IDS)
    expect(calls[0]).toBe('GET http://127.0.0.1:5000/?token=tok')
    // 只建角色一轮，没有额外的 avatar 补齐请求。
    const avatarCount = outcome.created.filter((entry) => entry.id.endsWith(':avatar')).length
    expect(avatarCount).toBe(0)
    expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(ENABLED_ROSTER_IDS.length)
  })

  it('空且非内置的分组 → 发一条 section-delete；内置组与非空组不动', async () => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const plans = buildRosterPlans({ sharedWriting: '共用写法段落', ids: ['zodiac-rat'] })
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: plans.map((plan) => plan.name),
      existingBots: [{ id: 'session-rat', name: plans[0]!.name, instructions: plans[0]!.instructions, sectionId: 'sec-rat' }],
      sections: [
        { id: 'sec-rat', name: '子鼠 · 行情观察台' },
        { id: 'sec-empty-builtin', name: '丑牛 · 事件监听台' },
        { id: 'sec-empty-leftover', name: '白鳞 · 选题' }
      ],
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    const deletes = bodies.filter((call) => call.endpoint === 'section-delete')
    expect(deletes).toHaveLength(1)
    expect(deletes[0]!.payload).toEqual({ id: 'sec-empty-leftover' })
    expect(outcome.created.map((entry) => entry.id)).toContain('section:sec-empty-leftover')
  })

  it('旧名 bot 按名字认领并改名（尾青 → 青尾），不新建第二只', async () => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(parsed)
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const all = buildRosterPlans({ sharedWriting: '共用写法段落' })
    const fetchPlan = all.find((plan) => plan.id === 'zodiac-monkey-fetch')!
    const digestPlan = all.find((plan) => plan.id === 'zodiac-monkey-digest')!
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [fetchPlan, digestPlan],
      existingNames: ['尾青', '墨尾 · 提炼'],
      existingBots: [
        { id: 'session-old-fetch', name: '尾青', instructions: fetchPlan.instructions, section: fetchPlan.section, hidden: true },
        { id: 'session-digest', name: '墨尾 · 提炼', instructions: digestPlan.instructions, section: digestPlan.section, hidden: true }
      ],
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    // 尾青 被认领并改名成 青尾；墨尾 名字已对，不该有动作。
    const renames = bodies.filter((call) => call.endpoint === 'update-bot' && typeof call.payload.name === 'string')
    expect(renames).toHaveLength(1)
    expect(renames[0]!.payload).toEqual({ id: 'session-old-fetch', name: '青尾 · 取数' })
    expect(bodies.some((call) => call.endpoint === 'create-bot')).toBe(false)
    expect(outcome.created.map((entry) => entry.id)).toContain('zodiac-monkey-fetch:rename')
  })

  it('已有角色分组不对 → 只发一条 update-bot(section)，别的一字不动', async () => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(parsed)
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: plans.map((plan) => plan.name),
      existingBots: plans.map((plan, index) => ({
        id: `session-${index}`,
        name: plan.name,
        instructions: plan.instructions,
        avatarImage: 'data:image/png;base64,ALREADY',
        hidden: true,
        // 旧的都还在同一个组里 → 只有第一只对不上，本笔只修正它。
        section: index === 0 ? '旧分组' : plan.section
      })),
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]!.endpoint).toBe('update-bot')
    expect(bodies[0]!.payload).toEqual({ id: 'session-0', section: plans[0]!.section })
    expect(outcome.created).toEqual([{ id: `${plans[0]!.id}:section`, botId: 'session-0' }])
  })

  it('已有同名角色 → 一条请求都不发（幂等）', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: plans.map((plan) => plan.name),
      existingBots: plans.map((plan, index) => ({
        id: `session-${index}`,
        name: plan.name,
        // 与当前计划逐字相同 → 连 instructions 对齐都不该发（幂等）
        instructions: plan.instructions,
        // 已经有图片头像 → 不会有升级动作
        avatarImage: 'data:image/png;base64,ALREADY',
        // 内置角色已隐藏 → 也没有隐藏动作（这条测的是「一条请求都不发」）
        hidden: true,
        // 分组已对齐 → 也不发 section 对齐请求
        section: plan.section
      })),
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.created).toEqual([])
    // 该发的只有「头像升级」这一档；这里已有 bot 都带图片头像 → 只 skip，不发任何请求
    expect(outcome.created).toEqual([])
    expect(outcome.skipped).toEqual(expect.arrayContaining([...ENABLED_ROSTER_IDS]))
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('建角色：三种失败分开，且失败就停手', () => {
  it('握手被拒（401）→ auth-rejected', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async () => new Response(null, { status: 401 })) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('auth-rejected')
    expect(outcome.created).toEqual([])
  })

  it('握手请求本身抛错 → route-unreachable', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('route-unreachable')
    expect(outcome.failure?.detail).toContain('ECONNREFUSED')
  })

  it('create-bot 返回 401 → auth-rejected', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? new Response(null, { status: 401 }) : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('auth-rejected')
  })

  it('create-bot 返回 ok:false → create-failed，带上它的原话', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? refused('The agent preset cannot be used') : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => true
    })
    // 单条失败现在进 partialFailures（不拖停其它动作）
    expect(outcome.partialFailures?.[0]?.kind).toBe('create-failed')
    expect(outcome.partialFailures?.[0]?.detail).toContain('cannot be used')
  })

  it('建出来了但没有会话目录 → session-missing（看得见点不开的那种，不算成功）', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? created('session-ghost') : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => false
    })
    expect(outcome.partialFailures?.[0]?.kind).toBe('session-missing')
    expect(outcome.created).toEqual([])
  })
})

describe('Chief 的人设：走它自己的更新路由，不直写存档', () => {
  it('instructions 为空 → 发 update-bot（带 id）', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push({ endpoint: parsed.endpoint, ...parsed.payload })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['Chief', ...plans.map((plan) => plan.name)],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '' }],
      chiefInstructions: buildChiefInstructions({ sharedWriting: '共用写法段落' }),
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]!.endpoint).toBe('update-bot')
    expect(bodies[0]!.id).toBe('session-chief')
    expect(String(bodies[0]!.instructions)).toContain(DSH_DATA_GUARD)
  })

  it('instructions 非空 → 跳过并记 skipped: instructions-present（不覆盖用户改过的）', async () => {
    const fetchImpl = vi.fn(async () => handshakeOk()) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['Chief'],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '用户自己写的' }],
      chiefInstructions: '我们的人设',
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.created).toEqual([])
    expect(outcome.skipped).toContain('chief: instructions-present')
    expect(fetchImpl).toHaveBeenCalledTimes(0)
  })
})

describe('Chief 头像：只在需要时写，超限不静默', () => {
  const avatar = (payload: string) => ({ dataUrl: `data:image/jpeg;base64,${payload}` })

  const run = async (opts: { avatarImage?: string; dataUrl: string }) => {
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['Chief'],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '有', avatarImage: opts.avatarImage }],
      chiefAvatar: { dataUrl: opts.dataUrl },
      fetchImpl,
      sessionExists: () => true
    })
    return { outcome, bodies }
  }

  it('avatar 为空 → 发 update-bot 带 data URL', async () => {
    const { outcome, bodies } = await run({ dataUrl: avatar('AAAA').dataUrl })
    expect(outcome.failure).toBeUndefined()
    expect(bodies[0]!.endpoint).toBe('update-bot')
    const payload = bodies[0]!.payload as { avatar: { image: string } }
    expect(payload.avatar.image).toBe(avatar('AAAA').dataUrl)
  })

  it('已经是我们这一张 → 一条请求都不发（幂等）', async () => {
    const { outcome } = await run({ avatarImage: avatar('AAAA').dataUrl, dataUrl: avatar('AAAA').dataUrl })
    expect(outcome.skipped).toContain('chief: avatar-current')
  })

  it('用户自己换过 → 不覆盖，记 avatar-present', async () => {
    const { outcome } = await run({ avatarImage: 'data:image/png;base64,USER', dataUrl: avatar('AAAA').dataUrl })
    expect(outcome.skipped).toContain('chief: avatar-present')
    expect(outcome.created).toEqual([])
  })

  it('超过 160,000 字符 → avatar-too-large，不截断', async () => {
    const huge = avatar('A'.repeat(160_001)).dataUrl
    const { outcome, bodies } = await run({ dataUrl: huge })
    expect(outcome.failure?.kind).toBe('avatar-too-large')
    expect(outcome.failure?.detail).toMatch(/^avatar-too-large: \d+$/)
    expect(bodies).toEqual([])
  })
})

describe('改名不会重复建（按 id 认人）', () => {
  it('映射里记着 id、显示名已变 → 不新建；缺的那条仍然建', async () => {
    const endpoints: string[] = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string }
      endpoints.push(parsed.endpoint)
      return created('session-new')
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: buildRosterPlans({ sharedWriting: '共用写法段落' }),
      existingNames: ['小道童一卦'],
      // 夹具必须有「映射里记着的那两个 bot」：映射命中要同时看 id 在不在现有 bot 里。
      existingBots: [
        { id: 'session-chief-renamed', name: '小道童一卦', instructions: '有' },
        // 内置角色已隐藏 → 不该多发 set-flags（这条测的是「按 id 认人」）
        { id: 'session-macro', name: '宏观事件分析师', instructions: '有', hidden: true },
        { id: 'session-news', name: '舆情分析师', instructions: '有', hidden: true }
      ],
      rosterMap: { 'macro-event-analyst': 'session-macro', 'news-sentiment-analyst': 'session-news' },
      fetchImpl,
      sessionExists: () => true
    })
    // 手写三条里已建的跳过；十二生肖这一轮全都还没建，所以都会新建（顺序跟着名单）。
    // 头像升级与 instructions 对齐都不是「建角色」，分开数（这两档已有各自的用例）。
    const createdIds = outcome.created.map((entry) => entry.id)
      .filter((id) => !id.endsWith(':avatar') && !id.endsWith(':instructions'))
    // 2026-12-11：名单 = 12 生肖 + 四个写手（退役三条已不在名单里）；按名单整体断言。
    expect(createdIds).toEqual([...ENABLED_ROSTER_IDS])
    // 两类请求分开数：建角色走 create-bot，补头像走 update-bot
    expect(endpoints.filter((endpoint) => endpoint === 'create-bot')).toHaveLength(createdIds.length)
    expect(endpoints.every((endpoint) => endpoint === 'create-bot' || endpoint === 'update-bot')).toBe(true)
    expect(endpoints).toHaveLength(outcome.created.length)
  })

  it('Chief 改名：只在名字仍是旧名时改；已是新名 → 不发请求', async () => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const stub = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const renamed = await ensureDsBotRoster({
      url: URL_WITH_TOKEN, plans: [], existingNames: ['Chief'],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '有' }],
      chiefRename: { from: 'Chief', to: '小道童一卦' },
      fetchImpl: stub, sessionExists: () => true
    })
    expect(renamed.created.map((entry) => entry.id)).toContain('chief:rename')
    expect(bodies[0]!.endpoint).toBe('update-bot')
    expect(bodies[0]!.payload.name).toBe('小道童一卦')

    bodies.length = 0
    const already = await ensureDsBotRoster({
      url: URL_WITH_TOKEN, plans: [], existingNames: ['小道童一卦'],
      existingBots: [{ id: 'session-chief', name: '小道童一卦', instructions: '有' }],
      chiefRename: { from: 'Chief', to: '小道童一卦' },
      fetchImpl: stub, sessionExists: () => true
    })
    expect(already.created).toEqual([])
    expect(bodies).toEqual([])
  })
})

describe('清掉早期错误写入的 agentPreset（设置页那条红字）', () => {
  const run = async (agentPreset?: string) => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN, plans: [], existingNames: ['Chief'],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '有', agentPreset }],
      fetchImpl, sessionExists: () => true
    })
    return { outcome, bodies }
  }

  it('值仍是我们写的那个 → 发 update-bot 用空串清掉', async () => {
    const { outcome, bodies } = await run(LEGACY_AGENT_PRESET)
    expect(outcome.created.map((entry) => entry.id)).toContain('chief:preset-cleared')
    expect(bodies[0]!.endpoint).toBe('update-bot')
    expect(bodies[0]!.payload.agentPreset).toBe('')
  })

  it('用户自己选过别的 preset → 不碰', async () => {
    const { outcome, bodies } = await run('some-user-preset')
    expect(outcome.created).toEqual([])
    expect(bodies).toEqual([])
  })

  it('守卫：建角色的 payload 里永远不许出现 agentPreset', async () => {
    const payloads: Array<Record<string, unknown>> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      if (parsed.endpoint === 'create-bot') payloads.push(parsed.payload)
      return created('session-x')
    }) as unknown as typeof fetch
    await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: buildRosterPlans({ sharedWriting: '共用写法段落' }),
      existingNames: [], existingBots: [],
      fetchImpl, sessionExists: () => true
    })
    expect(payloads.length).toBeGreaterThan(0)
    for (const payload of payloads) expect('agentPreset' in payload).toBe(false)
  })
})

describe('接线级：onReady 交给 roster 的入参一个都不能少', () => {
  it('existingBots / chiefRename / chiefInstructions / rosterMap / onRosterMap 全在', () => {
    const dshHome = mkdtempSync(join(tmpdir(), 'mb-wire-'))
    const root = mkdtempSync(join(tmpdir(), 'mb-wire-root-'))
    mkdirSync(join(dshHome, 'bot'), { recursive: true })
    writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({
      version: 1,
      mainBotIds: ['session-chief'],
      bots: { 'session-chief': { id: 'session-chief', name: 'Chief', instructions: '', avatar: { shape: 'whale' }, agentPreset: 'chief' } }
    }), 'utf8')

    const input = buildRosterRunInput({
      dshHome,
      root,
      url: 'http://127.0.0.1:1/?token=x',
      sharedWriting: '共用写法段落',
      fetchImpl: (async () => new Response('', { status: 200 })) as unknown as typeof fetch,
      sessionExists: () => true
    })

    // 2026-12-05 真机：接线只传了 url/plans/chiefAvatar，Chief 四件事全被静默跳过。
    expect(Array.isArray(input.existingBots)).toBe(true)
    expect(input.existingBots?.length).toBe(1)
    expect(input.existingBots?.[0]?.id).toBe('session-chief')
    expect(input.existingBots?.[0]?.agentPreset).toBe('chief')
    expect(input.chiefRename).toEqual({ from: 'Chief', to: CHIEF_NAME })
    expect(typeof input.chiefInstructions).toBe('string')
    expect(input.rosterMap).toEqual({})
    expect(typeof input.onRosterMap).toBe('function')
    expect(input.plans.map((plan) => plan.id)).toEqual([...ENABLED_ROSTER_IDS])
  })
})

describe('失败隔离：单条失败不许拖停后面的动作', () => {
  it('第一条 create 被拒（already exists），后面的角色仍然建、Chief 的动作仍执行', async () => {
    const endpoints: string[] = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const parsed = JSON.parse(String(init?.body)) as { endpoint: string; payload: { name?: string } }
      endpoints.push(`${parsed.endpoint}:${parsed.payload.name ?? ''}`)
      if (parsed.endpoint === 'create-bot' && parsed.payload.name === '子鼠 · 行情观察台') {
        return new Response(JSON.stringify({ ok: false, error: { message: 'A Bot named 子鼠 · 行情观察台 already exists' } }), { status: 200 })
      }
      if (parsed.endpoint === 'create-bot') return created('session-ok')
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: buildRosterPlans({ sharedWriting: '共用写法段落' }),
      existingNames: [],
      existingBots: [{ id: 'session-chief', name: 'Chief', instructions: '' }],
      chiefInstructions: '人设',
      fetchImpl,
      sessionExists: () => true
    })
    // 第一条失败只进 partialFailures，不设致命 failure
    expect(outcome.failure).toBeUndefined()
    expect(outcome.partialFailures?.map((entry) => entry.id)).toEqual(['zodiac-rat'])
    // 后面的角色仍然建了
    expect(outcome.created.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(['zodiac-ox', 'zodiac-tiger'])
    )
    // Chief 的人设动作也执行了
    expect(outcome.created.map((entry) => entry.id)).toContain('chief:instructions')
  })

  it('鉴权失败（401）仍然整体停手——后面全都用不了', async () => {
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => (
      (init?.method ?? 'GET') === 'GET' ? handshakeOk() : new Response(null, { status: 401 })
    )) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: buildRosterPlans({ sharedWriting: '共用写法段落' }),
      existingNames: [], existingBots: [],
      fetchImpl, sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('auth-rejected')
    expect(outcome.created).toEqual([])
  })
})

describe('已有 bot 补图片头像：只替换我们自己写的那个图形', () => {
  const withImage = (ids: readonly string[]) => buildRosterPlans({ sharedWriting: '共用写法段落', ids })
    .map((plan) => plan.avatarImage === undefined ? plan : plan)

  const run = async (bot: { avatarImage?: string; avatarShape?: string }) => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const plans = withImage(['zodiac-rat'])
    // 这个环境里可能没有素材文件 → 没有 image 就跳过整组（不让用例依赖素材存在）
    if (plans[0]?.avatarImage === undefined) return { outcome: null, bodies }
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: ['子鼠'],
      existingBots: [{ id: 'session-rat', name: '子鼠', instructions: plans[0]!.instructions, section: plans[0]!.section, ...bot }],
      rosterMap: { 'zodiac-rat': 'session-rat' },
      fetchImpl,
      sessionExists: () => true
    })
    return { outcome, bodies }
  }

  it('当前仍是我们写的图形 → 换成图片头像', async () => {
    const { outcome, bodies } = await run({ avatarShape: 'kitty' })
    if (outcome === null) return
    expect(outcome.created.map((entry) => entry.id)).toContain('zodiac-rat:avatar')
  })

  it('已有 bot 的 instructions 过期 → 只同步这一段（名字/头像不动）', async () => {
    // 用户 2026-12-05：十二个生肖建好之后才加上「你可以用这些只读工具取数」那段，
    // 已建出来的 bot 停在旧文本里，于是有工具也不去用。这里验「过期就同步」。
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const plan = buildRosterPlans({ sharedWriting: '共用写法段落' }).find((entry) => entry.id === 'zodiac-rat')!
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [plan],
      existingNames: ['子鼠'],
      existingBots: [{ id: 'session-rat', name: '子鼠', instructions: '旧人设，没有工具说明', section: plan.section }],
      rosterMap: { 'zodiac-rat': 'session-rat' },
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.created.map((entry) => entry.id)).toContain('zodiac-rat:instructions')
    const update = bodies.find((call) => call.endpoint === 'update-bot')
    expect(update?.payload).toMatchObject({ id: 'session-rat', instructions: plan.instructions })
    // 只改 instructions 一个字段：名字、头像、模型都不许跟着动。
    expect(Object.keys(update!.payload).sort()).toEqual(['id', 'instructions'])
  })

  it('用户自己换过形状 → 不动，记 skipped', async () => {
    const { outcome, bodies } = await run({ avatarShape: 'whale' })
    if (outcome === null) return
    expect(outcome.created.map((entry) => entry.id)).not.toContain('zodiac-rat:avatar')
    expect(outcome.skipped).toContain('zodiac-rat: avatar-shape-user')
    expect(bodies.some((call) => JSON.stringify(call.payload).includes('"avatar"'))).toBe(false)
  })

  it('用户自己换过图片 → 不动，记 skipped', async () => {
    const { outcome } = await run({ avatarImage: 'data:image/png;base64,USER' })
    if (outcome === null) return
    expect(outcome.skipped).toContain('zodiac-rat: avatar-present')
  })
})

describe('待办清单派生：只缺祖师爷时也必须跑', () => {
  it('其它全齐、只缺 channel bot → 仍然发 create-bot 建祖师爷', async () => {
    const bodies: string[] = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: { name?: string } }
      bodies.push(JSON.stringify(body.payload))
      if (body.endpoint === 'create-bot') {
        return new Response(JSON.stringify({ ok: true, value: { id: 'session-founder' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const plans = buildRosterPlans({ sharedWriting: '共用写法段落' })
    // 名单里每个角色都已在存档里（都带图片头像，避免头像升级触发）；chief 的四件也都齐
    const existingBots = plans.map((plan, index) => ({
      id: `session-${index}`,
      name: plan.name,
      instructions: '已有',
      avatarImage: 'data:image/png;base64,X'
    }))
    existingBots.push({ id: 'session-chief', name: '小道童一卦', instructions: '已有', avatarImage: 'data:image/png;base64,X' } as never)

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: existingBots.map((bot) => bot.name),
      existingBots,
      chiefInstructions: '人设',
      chiefAvatar: { dataUrl: 'data:image/png;base64,X' },
      chiefRename: { from: 'Chief', to: '小道童一卦' },
      channelBot: {
        name: '祖师爷',
        role: '起卦断卦',
        color: 'brown',
        instructions: '软约束',
        workDir: '/tmp/channel-workspace',
        shape: 'gumdrop'
      },
      fetchImpl,
      sessionExists: () => true
    })
    // 只缺祖师爷 → 必须走到 2.6 建它
    expect(bodies.some((payload) => payload.includes('祖师爷'))).toBe(true)
    expect(outcome.created.some((entry) => entry.id === 'channel-bot')).toBe(true)
  })
})

describe('祖师爷：被拒时必须有服务端原文，不许静默', () => {
  const channelBot = {
    name: '祖师爷',
    role: '起卦断卦',
    color: 'brown',
    instructions: '软约束',
    workDir: '',
    shape: 'gumdrop'
  }

  it('ok:false + error.message → 记 channel-bot-failed 且带原文', async () => {
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const dir = mkdtempSync(join(tmpdir(), 'mb-workdir-'))
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'create-bot') {
        return new Response(JSON.stringify({ ok: false, error: { message: 'There is no folder at /x' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: [],
      existingBots: [],
      channelBot: { ...channelBot, workDir: join(dir, 'channel-workspace') },
      fetchImpl,
      sessionExists: () => true,
      log: (event, fields) => events.push({ event, fields })
    })
    const failed = events.find((entry) => entry.event === 'dsh.roster.channel-bot-failed')
    expect(failed).toBeDefined()
    expect(JSON.stringify(failed?.fields)).toContain('There is no folder at /x')
    expect(outcome.partialFailures?.some((entry) => entry.id === 'channel-bot')).toBe(true)
  })

  it('目录不存在时先 mkdir 再发请求（用临时目录，不碰真机路径）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-workdir-'))
    const workDir = join(dir, 'channel-workspace')
    const bodies: string[] = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(String(init?.body))
      return new Response(JSON.stringify({ ok: true, value: { id: 'session-founder' } }), { status: 200 })
    }) as unknown as typeof fetch

    await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: [],
      existingBots: [],
      channelBot: { ...channelBot, workDir },
      fetchImpl,
      sessionExists: () => true
    })
    // 请求发出时目录已经存在（ds-bot 的 cleanWorkDir 才不会抛）
    expect(existsSync(workDir)).toBe(true)
    expect(bodies.some((body) => body.includes('祖师爷'))).toBe(true)
  })
})

describe('祖师爷权限：注册即「仅可查看」（2026-12-06）', () => {
  const spec = {
    name: '祖师爷',
    role: '起卦断卦',
    color: 'brown',
    instructions: '软约束',
    workDir: '/tmp/channel-workspace-perm',
    shape: 'gumdrop'
  }

  const run = async (existingBots: Array<Record<string, unknown>>, createResponse = () => new Response(JSON.stringify({ ok: true, value: { id: 'session-founder' } }), { status: 200 })) => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(body)
      if (body.endpoint === 'create-bot') return createResponse()
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: existingBots.map((bot) => bot.name as string),
      existingBots: existingBots as never,
      channelBot: spec,
      fetchImpl,
      sessionExists: () => true,
      log: (event, fields) => events.push({ event, fields })
    })
    return { outcome, bodies, events }
  }

  it('a 新建祖师爷 → 紧接一次 update-bot 带 permission=read-only', async () => {
    const { bodies } = await run([])
    const permission = bodies.find((body) => body.endpoint === 'update-bot' && body.payload.permission !== undefined)
    expect(permission?.payload).toMatchObject({ id: 'session-founder', permission: 'read-only' })
  })

  it('b 已是 read-only → 不再发 permission 请求（幂等）', async () => {
    const { bodies, events } = await run([{ id: 'session-founder', name: '祖师爷', instructions: '有', permission: 'read-only' }])
    expect(bodies.some((body) => body.payload.permission !== undefined)).toBe(false)
    expect(events.some((entry) => entry.event === 'dsh.roster.channel-bot-permission-skipping')).toBe(true)
  })

  it('c 是 workspace-write → 发一次改成 read-only，日志带 from/to', async () => {
    const { bodies, events } = await run([{ id: 'session-founder', name: '祖师爷', instructions: '有', permission: 'workspace-write' }])
    expect(bodies.some((body) => body.payload.permission === 'read-only')).toBe(true)
    expect(events.find((entry) => entry.event === 'dsh.roster.channel-bot-permission')?.fields).toMatchObject({
      from: 'workspace-write', to: 'read-only'
    })
  })

  it('d 服务端拒绝 → 落 channel-bot-permission-failed 带原文（不静默）', async () => {
    const { events, outcome } = await run(
      [{ id: 'session-founder', name: '祖师爷', instructions: '有', permission: 'workspace-write' }],
      () => new Response(JSON.stringify({ ok: true, value: { id: 'session-founder' } }), { status: 200 })
    )
    // 让 update-bot 被拒
    const refusedEvents: Array<{ event: string; fields?: Record<string, unknown> }> = []
    await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['祖师爷'],
      existingBots: [{ id: 'session-founder', name: '祖师爷', instructions: '有', permission: 'workspace-write' }] as never,
      channelBot: spec,
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
        return new Response(JSON.stringify({ ok: false, error: { message: 'unknown permission read-only' } }), { status: 200 })
      }) as unknown as typeof fetch,
      sessionExists: () => true,
      log: (event, fields) => refusedEvents.push({ event, fields })
    })
    const failed = refusedEvents.find((entry) => entry.event === 'dsh.roster.channel-bot-permission-failed')
    expect(failed).toBeDefined()
    expect(JSON.stringify(failed?.fields)).toContain('unknown permission read-only')
    expect(events.length).toBeGreaterThanOrEqual(0)
    expect(outcome.partialFailures).toBeUndefined()
  })

  it('e create 失败 → 不发 permission 请求（依赖顺序）', async () => {
    const { bodies } = await run([], () => new Response(JSON.stringify({ ok: false, error: { message: 'nope' } }), { status: 200 }))
    expect(bodies.some((body) => body.payload.permission !== undefined)).toBe(false)
  })
})

describe('每个生肖的 instructions：本职自己发、其它交回祖师爷（2026-12-09）', () => {
  it('逐角色都有这两层意思（不比对字面）', () => {
    const plans = buildRosterPlans({ sharedWriting: '共用写法' })
    expect(plans.length).toBeGreaterThan(0)
    for (const plan of plans) {
      expect(plan.instructions, plan.id).toContain('由你自己直接发回读者')
      expect(plan.instructions, plan.id).toContain('交回祖师爷')
      expect(plan.instructions, plan.id).toContain('不要谎称已发')
    }
  })

  it('本职描述来自角色表：改 description，文本跟着变', () => {
    // 直接用派生函数验「描述进文本」，不依赖某一条具体角色的字面。
    expect(roleDivisionRule({ description: '新闻编辑部' })).toContain('新闻编辑部')
    const snake = buildRosterPlans({ sharedWriting: 'x' }).find((plan) => plan.id === 'zodiac-snake')
    expect(snake).toBeDefined()
    expect(snake?.instructions).toContain('新闻编辑部')
  })

  it('生肖的 instructions 由四段拼成（护栏 + 定位/署名 + 工具 + 共用写法）', () => {
    const plan = buildRosterPlans({ sharedWriting: '共用写法' }).find((entry) => entry.id === 'zodiac-rat')!
    const parts = plan.instructions.split('\n\n')
    expect(parts[0]).toContain(DSH_DATA_GUARD)
    expect(parts).toContain('共用写法')
    expect(plan.instructions).toContain('mcp__')
  })
})

describe('十二生肖：被频道派活时答复回交办者（2026-12-09）', () => {
  it('逐角色都写明「答复回到交办者、不会直接到读者手机」，且不许说「我会直接发给你」', () => {
    for (const plan of buildRosterPlans({ sharedWriting: '共用写法' })) {
      expect(plan.instructions, plan.id).toContain('答复回到交办者')
      expect(plan.instructions, plan.id).toContain('不要谎称已发')
      expect(plan.instructions, plan.id).toContain('不许对读者说「我会直接发给你」')
    }
  })

})

describe('祖师爷 instructions 刷新（2026-12-09：已存在的 bot 拿不到新规则）', () => {
  const spec = {
    name: '祖师爷',
    role: '起卦断卦',
    color: 'brown',
    instructions: '新规则文本',
    workDir: '/tmp/channel-workspace-instr',
    shape: 'gumdrop'
  }

  const run = async (instructions: string, responder?: (endpoint: string, payload: Record<string, unknown>) => Response) => {
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(body)
      return responder === undefined
        ? new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
        : responder(body.endpoint, body.payload)
    }) as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['祖师爷'],
      existingBots: [{ id: 'session-founder', name: '祖师爷', instructions, permission: 'read-only', hidden: true }] as never,
      channelBot: spec,
      fetchImpl,
      sessionExists: () => true,
      log: (event, fields) => events.push({ event, fields })
    })
    return { bodies, events, outcome }
  }

  it('a 文本不同 → 发一次 update-bot 带新 instructions', async () => {
    const { bodies, events } = await run('旧规则文本')
    const updated = bodies.find((body) => body.endpoint === 'update-bot' && body.payload.instructions !== undefined)
    expect(updated?.payload).toMatchObject({ id: 'session-founder', instructions: '新规则文本' })
    expect(events.some((entry) => entry.event === 'dsh.roster.instructions-updated')).toBe(true)
  })

  it('b 文本相同 → 一条 instructions 请求都不发', async () => {
    const { bodies } = await run('新规则文本')
    expect(bodies.some((body) => body.payload.instructions !== undefined)).toBe(false)
  })

  it('c 服务端拒绝 → 落 channel-bot-failed 带原文，不静默', async () => {
    const { events } = await run('旧规则文本', (endpoint, payload) =>
      endpoint === 'update-bot' && payload.instructions !== undefined
        ? new Response(JSON.stringify({ ok: false, error: { message: 'instructions too long' } }), { status: 200 })
        : new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    )
    const failed = events.find((entry) => entry.event === 'dsh.roster.channel-bot-failed')
    expect(JSON.stringify(failed?.fields)).toContain('instructions too long')
  })
})

describe('祖师爷技能挂载：liuyao / meihua 必须进能力库并挂到它身上', () => {
  const spec = {
    name: '祖师爷',
    role: '起卦断卦',
    color: 'brown',
    instructions: '软约束',
    workDir: '/tmp/channel-workspace-skill',
    shape: 'gumdrop'
  }

  function skillFixture(library: Record<string, { kind: string; content?: string }> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'mb-channel-skill-'))
    const skillsRoot = join(dir, 'skills')
    for (const [name, body] of [['liuyao', '六爻正文'], ['meihua', '梅花正文']] as const) {
      mkdirSync(join(skillsRoot, name), { recursive: true })
      writeFileSync(join(skillsRoot, name, 'SKILL.md'), body, 'utf8')
    }
    const dshHome = join(dir, 'dsh-home')
    mkdirSync(join(dshHome, 'bot'), { recursive: true })
    writeFileSync(
      join(dshHome, 'bot', 'state.json'),
      JSON.stringify({ capabilities: { items: library } }),
      'utf8'
    )
    return { dir, skillsRoot, dshHome }
  }

  it('a 已存在的祖师爷没挂技能：即使别的都齐了也必须保存并挂上两本', async () => {
    const { skillsRoot, dshHome } = skillFixture()
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(body)
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['祖师爷'],
      existingBots: [{
        id: 'session-founder',
        name: '祖师爷',
        instructions: spec.instructions,
        permission: 'read-only',
        capabilities: []
      }] as never,
      channelBot: spec,
      dshHome,
      skillsRoot,
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    expect(bodies.filter((body) => body.endpoint === 'capability-save').map((body) => body.payload.name))
      .toEqual(['liuyao', 'meihua'])
    expect(bodies.filter((body) => body.endpoint === 'bot-capability').map((body) => body.payload))
      .toEqual([
        expect.objectContaining({ botId: 'session-founder', name: 'liuyao', attached: true }),
        expect.objectContaining({ botId: 'session-founder', name: 'meihua', attached: true })
      ])
  })

  it('b 本轮新建祖师爷：先建出 id，再把两本挂到新 id 上', async () => {
    const { dir, skillsRoot, dshHome } = skillFixture()
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(body)
      return body.endpoint === 'create-bot'
        ? new Response(JSON.stringify({ ok: true, value: { id: 'session-new-founder' } }), { status: 200 })
        : new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: [],
      existingBots: [],
      channelBot: { ...spec, workDir: join(dir, 'channel-workspace') },
      dshHome,
      skillsRoot,
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.failure).toBeUndefined()
    expect(bodies.some((body) => body.endpoint === 'create-bot')).toBe(true)
    expect(bodies.filter((body) => body.endpoint === 'bot-capability').map((body) => body.payload))
      .toEqual([
        expect.objectContaining({ botId: 'session-new-founder', name: 'liuyao', attached: true }),
        expect.objectContaining({ botId: 'session-new-founder', name: 'meihua', attached: true })
      ])
  })

  it('c 已挂好且内容一致：不再保存、不再挂、整轮 noop', async () => {
    const { skillsRoot, dshHome } = skillFixture({
      liuyao: { kind: 'skill', content: '六爻正文' },
      meihua: { kind: 'skill', content: '梅花正文' }
    })
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      bodies.push(JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans: [],
      existingNames: ['祖师爷'],
      existingBots: [{
        id: 'session-founder',
        name: '祖师爷',
        instructions: spec.instructions,
        permission: 'read-only',
        capabilities: ['liuyao', 'meihua']
      }] as never,
      channelBot: spec,
      dshHome,
      skillsRoot,
      fetchImpl,
      sessionExists: () => true
    })
    expect(bodies).toEqual([])
  })

  it('d 启动的 create-only 模式：已存在的祖师爷缺技能也必须挂上（不能卡在提前返回）', async () => {
    const { skillsRoot, dshHome, dir } = skillFixture()
    const bodies: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      bodies.push(body)
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    }) as unknown as typeof fetch

    await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      mode: 'create-only',
      plans: [],
      existingNames: ['祖师爷'],
      existingBots: [{
        id: 'session-founder',
        name: '祖师爷',
        instructions: spec.instructions,
        permission: 'read-only',
        capabilities: []
      }] as never,
      channelBot: { ...spec, workDir: join(dir, 'channel-workspace') },
      dshHome,
      skillsRoot,
      fetchImpl,
      sessionExists: () => true
    })
    expect(bodies.filter((body) => body.endpoint === 'bot-capability').map((body) => body.payload))
      .toEqual([
        expect.objectContaining({ botId: 'session-founder', name: 'liuyao', attached: true }),
        expect.objectContaining({ botId: 'session-founder', name: 'meihua', attached: true })
      ])
    // create-only 不碰祖师爷的权限/instructions（也不建它），只补技能。
    expect(bodies.some((body) => body.endpoint === 'create-bot')).toBe(false)
    expect(bodies.some((body) => body.endpoint === 'update-bot')).toBe(false)
  })
})
