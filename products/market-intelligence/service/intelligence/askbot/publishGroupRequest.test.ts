import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'

import {
  GROUP_KICKOFF_MATERIAL_MAX_CHARS, GROUP_NOTICE, PUBLISH_GATES, buildDissolveRequestGoal, buildGroupKickoffRequestGoal,
  buildGroupName, buildGroupNoticeRequestGoal, buildGroupRequestGoal, groupMemberNames, isLegacyGroupName,
  parseDissolveReply, parseGroupReply, parseKickoffReply, parseNoticeReply, planGroupName
} from './publishGroupRequest'
import { KICKOFF_FIXED_LINES_MAX_CHARS } from './publishKickoffMaterial'

/**
 * 一帖一群的请求与回执（2026-12-11）。
 *
 * 守三件：① 请求里点名「小道童一卦」与群名规则（`一帖·<requestKey>`），并要求只回一行；
 * ② 回执**只认整行开头**，写在句子里的不算；③ 没有那一行就是 `null`——调用方落回一帖一会话。
 */
describe('一帖一群：请求与回执', () => {
  it('建群请求：群名规则＋六个成员全名（宿主、巳蛇、四个写手）＋只回一行', () => {
    const { names, missing } = groupMemberNames()
    // 用户 2026-12-11 真机：群成员只有小道童＋巳蛇，四个小弟一个没拉。
    expect(names).toEqual([
      '小道童一卦', '巳蛇 · 新闻编辑部', '白鳞 · 选题', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'
    ])
    expect(missing).toEqual([])
    const groupName = buildGroupName({ materialTitle: '矿企抛售 75,941 枚 BTC', now: 1_000 })
    const goal = buildGroupRequestGoal(groupName, names)
    expect(goal).toContain(groupName)
    for (const name of names) expect(goal).toContain(name)
    expect(goal).toContain('GROUP:<群名>')
  })

  it('群名只写「这单在写什么」：中文标题取前 12 字＋时分，纯英文/无标题用时分兜底', () => {
    const chinese = buildGroupName({ materialTitle: '矿企抛售 75,941 枚 BTC，价格跌了', now: Date.parse('2026-12-11T14:15:00Z') })
    expect(chinese.startsWith('发稿·')).toBe(true)
    expect(chinese).toContain('矿企抛售')
    for (const fragment of ['liuyao', 'post', '-2026']) expect(chinese).not.toContain(fragment)
    // 时分是这一单的身份：同题材两单不许同名（2026-12-12 用户发现「一帖一群」破了）。
    expect(chinese).toMatch(/\d{2}:\d{2}$/u)
    expect(chinese).toMatch(/^[\u4e00-\u9fa5A-Z0-9· ：:]+$/u)

    const english = buildGroupName({ materialTitle: 'MARA sells BTC', now: Date.parse('2026-12-11T14:15:00Z') })
    expect(english).toMatch(/^发稿·\d{2}:\d{2}$/u)
    expect(english).not.toContain('MARA')

    const none = buildGroupName({ now: Date.parse('2026-12-11T14:15:00Z') })
    expect(none).toMatch(/^发稿·\d{2}:\d{2}$/u)

    // 时分只加在「发稿·」任务群上：取证群的名字是日历线的口径，不归这条线顺手改。
    expect(buildGroupName({ materialTitle: 'CPI 年率', now: Date.parse('2026-12-11T14:15:00Z'), namePrefix: '取证·' }))
      .toBe('取证·年率')

    const long = buildGroupName({ materialTitle: '这是一个非常非常长的标题一二三四五六七八九十甲乙丙丁', now: 1_000 })
    // 标题 12 字＋前缀 3 字＋时分 6 字＝21，不许再涨（长标题不许挤掉时分）。
    expect(long.length).toBeLessThanOrEqual(21)
  })

  it('同一分钟同一标题的两单：名字不同（撞了就加 requestKey 的两位数字指纹）', () => {
    const now = Date.parse('2026-12-11T14:15:00Z')
    const first = buildGroupName({ materialTitle: '申猴 · 重点舆情', now, requestKey: 'liuyao-post-a' })
    const taken = new Set([first])
    const second = buildGroupName({ materialTitle: '申猴 · 重点舆情', now, requestKey: 'liuyao-post-b', isTaken: (name) => taken.has(name) })
    expect(second).not.toBe(first)
    expect(second.startsWith(first)).toBe(true)
    expect(second).toMatch(/-\d{2}$/u)
    // 指纹是 requestKey 决定的，不是随机数：同一个 key 复算得到同一个后缀。
    const again = buildGroupName({ materialTitle: '申猴 · 重点舆情', now, requestKey: 'liuyao-post-b', isTaken: (name) => taken.has(name) })
    expect(again).toBe(second)
  })

  it('一帖一群的复用判据：同 key 复用；不同 key 新建；旧命名群不复用', () => {
    const now = Date.parse('2026-12-11T14:15:00Z')
    // ① 同一 requestKey 重放：复用已落库的那个名字，不重算。
    const replay = planGroupName({ requestKey: 'k-1', materialTitle: '申猴 · 重点舆情', now, storedName: '发稿·申猴重点舆情 00:24' })
    expect(replay).toEqual({ name: '发稿·申猴重点舆情 00:24', reuse: true, legacySkipped: false })
    // ② 不同 requestKey：必须新建；库里的名字都算占用，撞了加后缀，绝不复用别人的群。
    const fresh = planGroupName({
      requestKey: 'k-2', materialTitle: '申猴 · 重点舆情', now,
      takenNames: ['发稿·申猴重点舆情 00:24']
    })
    expect(fresh.reuse).toBe(false)
    expect(fresh.name).not.toBe('发稿·申猴重点舆情 00:24')
    // ③ 旧命名群（一帖·…）：不复用、也不拿它当这一单的群名。
    expect(isLegacyGroupName('一帖·liuyao-post-miner-selli...')).toBe(true)
    expect(isLegacyGroupName('写帖·申猴重点舆情 00:24')).toBe(true)
    expect(isLegacyGroupName('发稿·申猴重点舆情 00:24')).toBe(false)
    const legacy = planGroupName({
      requestKey: 'k-3', materialTitle: '申猴 · 重点舆情', now,
      storedName: '一帖·liuyao-post-miner-selli...'
    })
    expect(legacy).toEqual({ name: expect.stringContaining('发稿·'), reuse: false, legacySkipped: true })
    expect(legacy.name).not.toContain('一帖·')
  })

  it('角色表缺一个写手：其余成员照给、缺的记下来（不拦建群）', () => {
    const roles = [...agentRoles, ...writerRoles].filter((role) => role.agentId !== 'publish-writer-bailin')
    const { names, missing } = groupMemberNames({ roles })
    expect(names).toEqual(['小道童一卦', '巳蛇 · 新闻编辑部', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'])
    expect(missing).toEqual(['publish-writer-bailin'])
  })

  it('@ 的节制：同一条只 @ 一次、连续两条不许再点、被点的人只答一次', () => {
    expect(GROUP_NOTICE).toContain('@ 同一个人只许一次')
    expect(GROUP_NOTICE).toContain('不许在两条消息里连续 @ 同一个人')
    expect(GROUP_NOTICE).toContain('被点的人只回答一次')
  })

  it('编辑 brief 边界：只给「写什么」不给「怎么写」，四样之外不许规定', () => {
    expect(GROUP_NOTICE).toContain('编辑只给「写什么」，不给「怎么写」')
    expect(GROUP_NOTICE).toContain('观点一句／论证①②③（各带依据）／身份（谁在说、钱上关心什么）／版面')
    expect(GROUP_NOTICE).toContain('brief 越界，等于编辑替写手犯规')
  })

  it('候选格式：每个候选要 2–3 条论证，少于两条＝断言＝作废，不许凑数', () => {
    expect(GROUP_NOTICE).toContain('2–3 条论证')
    expect(GROUP_NOTICE).toContain('论证少于两条 = 断言 = 这个候选作废')
    expect(GROUP_NOTICE).toContain('不许凑数')
    // 口径反转：帖子不是新闻稿——正文不写任何出处；出处只进回执。
    expect(GROUP_NOTICE).toContain('正文不写任何出处')
    expect(GROUP_NOTICE).toContain('出处只进回执的「依据」项')
    // 编辑只给「写什么」，不给「怎么写」。
    expect(GROUP_NOTICE).toContain('编辑只给「写什么」，不给「怎么写」')
    expect(GROUP_NOTICE).toContain('观点一句／论证①②③（各带依据）／身份（谁在说、钱上关心什么）／版面')
    // 真机：三条事实塞进一整段「依据：…」，看着像 2–3 条其实只算一条——必须分条编号。
    expect(GROUP_NOTICE).toContain('①②③ 各占一行')
    expect(GROUP_NOTICE).toContain('一整段连写的「依据：……」只算一条')
  })

  it('公告与技能同一份七问：七条全过才允许调发布工具', () => {
    expect(GROUP_NOTICE).toContain(PUBLISH_GATES)
    expect(PUBLISH_GATES).toContain('说「你自己说了算」算不合格')
    expect(PUBLISH_GATES).toContain('七条全过才允许调 publish_channel_post。')
    expect(PUBLISH_GATES).toContain('这篇是「帖子」还是「研判」')
    // 七问第 2、6 条覆盖「正文零出处」（2026-12-12 对齐）。
    expect(PUBLISH_GATES).toContain('正文里没有任何出处（媒体名／日期／链接）')
    expect(PUBLISH_GATES).toContain('6. 正文里有没有出处、内部角色名、栏目名、转引链？有就删。')
    // 口径反转：正文一个字出处都不许有——第 2、6 条必须覆盖媒体名／日期／链接，不然七问漏口径。
    expect(PUBLISH_GATES).toContain('正文里没有任何出处（媒体名／日期／链接）')
    expect(PUBLISH_GATES).toContain('正文里有没有出处、内部角色名、栏目名、转引链')
    expect(GROUP_NOTICE).toContain('审稿闸')
    expect(GROUP_NOTICE).toContain('没有「过」这个字，不许调用发布工具')
  })

  it('交接＝delegate_work 真派活 ＋ 群里 @ 给人看；不许只有显示作用', () => {
    const kickoff = buildGroupKickoffRequestGoal({ groupName: 'g', requestKey: 'post-x-1', material: '正文：\n一段够长的原文，用来证明开场只放材料。' })
    for (const text of [GROUP_NOTICE, kickoff]) {
      expect(text).not.toContain('@ 下一位')
      expect(text).not.toContain('@下一位')
    }
    // 两条一起：只 @ 不派活＝没交接；只派活不 @ ＝别人看不见。
    expect(GROUP_NOTICE).toContain('用 delegate_work 把活派给下一位')
    expect(GROUP_NOTICE).toContain('只 @ 不派活＝没交接')
    expect(GROUP_NOTICE).toContain('只派活不 @')
    expect(GROUP_NOTICE).toContain('两样都要')
    expect(GROUP_NOTICE).toContain('已交：<交了什么>')
    // 交接链写回公告（不是开场）。
    expect(GROUP_NOTICE).toContain('交接链（干完的人自己派下一个）')
    expect(kickoff).not.toContain('交接链')
  })

  it('角色自决：缺数据／缺判断自己提，管理员负责拉人、兜底、收口', () => {
    // 用户 2026-12-12：工作流只管大方向，环节内缺什么由角色自己提。
    expect(GROUP_NOTICE).toContain('请把 <完整名> 拉进来')
    expect(GROUP_NOTICE).toContain('管理员负责把人拉进群')
    expect(GROUP_NOTICE).toContain('不用等工作流安排')
    expect(GROUP_NOTICE).toContain('也不要自己编')
    // 例子必须是角色表里的完整名（缩写/自造名叫不醒人，今天已经错过一次）。
    expect(GROUP_NOTICE).toContain('子鼠 · 行情观察台')
    expect(GROUP_NOTICE).toContain('辰龙 · 宏观研究所')
    for (const name of ['子鼠', '辰龙', '未羊', '戌狗']) {
      expect(GROUP_NOTICE).toContain(name)
    }
    // 管理员职责只三件：拉人／停太久点名／收口。
    expect(GROUP_NOTICE).toContain('群管理员（小道童一卦）只做三件')
    expect(GROUP_NOTICE).toContain('链子停太久时点名兜底')
    expect(GROUP_NOTICE).toContain('收口')
    expect(GROUP_NOTICE).toContain('不替谁做决定')
  })

  it('群公告：设公告请求带上公告全文（一处常量），回执只认 NOTICE: 行', () => {
    const goal = buildGroupNoticeRequestGoal('一帖·abc')
    expect(goal).toContain('本群只为这一单')
    expect(goal).toContain(GROUP_NOTICE)
    // 2026-12-12：公告也要写死「判不能＝本单终止」，否则群里没人知道该停。
    expect(GROUP_NOTICE).toContain('巳蛇判「不能」＝本单终止')
    expect(GROUP_NOTICE).toContain('其他人一律不再发言')
    expect(parseNoticeReply('NOTICE:ok')).toBe(true)
    expect(parseNoticeReply('设好了')).toBe(false)
  })

  it('群内开场：只有四行（单号／标题／原文／问题），研判栏目与公告一律不进来', () => {
    // 真机原文（截图）：素材是申猴整篇研判，栏目名与「我的判断 偏空」原样贴在开场里。
    const goal = buildGroupKickoffRequestGoal({
      groupName: '发稿·申猴重点舆情 04:42',
      requestKey: 'post-crypto-policy-20261212',
      materialTitle: 'AI agents went mainstream in 2026',
      material: [
        '【素材 · 原样，只当材料】',
        '来源：申猴 · 重点舆情 · 2026-12-11T19:42:09.934Z',
        '标题：申猴 · 重点舆情',
        '正文：',
        '刚刚收到消息：AI agents went mainstream in 2026, but their use of crypto was mostly limited to micropayments.',
        '发生了什么 据 CoinDesk，第三季度这类代理在链上付了 6,830 万笔，累计只有 370 万美元。',
        '影响哪个市场 影响落在稳定币流通和 x402 这类代理支付通道上。',
        '我的判断 偏空。关键在量级和归因。',
        '原文链接 https://www.coindesk.com/business/2026/12/11/ai-agents-went-mainstream-in-2026-bu',
        '【读者 · 默认】',
        '关心这条新闻的人（以素材里的主体为准）',
        '【要答的问题 · 读者视角】',
        '（平台默认，恒在）这条对关心它的人意味着什么？'
      ].join('\n')
    })
    const lines = goal.split('\n')
    // ① 发到群里的第一行就是单号（指令那行不会被贴出去，它下面紧跟四行内容）。
    expect(lines[0]).toContain('请在群「发稿·申猴重点舆情 04:42」里发一条开场')
    expect(lines[1]).toMatch(/^单号：#[\w]+$/u)
    expect(lines[2]).toMatch(/^标题：AI agents went mainstream in 2026$/u)
    expect(lines[3]).toMatch(/^原文：/u)
    expect(lines[4]).toMatch(/^问题：/u)
    // ② 研判栏目、链接、模板行、公告规矩，一律不进开场。
    for (const absent of ['我的判断', '影响哪个市场', '原文链接', '发生了什么', 'coindesk.com', '刚刚收到消息', '编辑只给', '开工卡', '交接链', '只由被 @ 的人说话']) {
      expect(goal).not.toContain(absent)
    }
    // 常驻规矩搬到公告（开场删掉的必须有人在公告里说）。
    expect(GROUP_NOTICE).toContain('开工卡')
    expect(GROUP_NOTICE).toContain('CARD:ok')
    // 开场只负责发，立刻回 KICKOFF:ok。
    expect(goal).toContain('KICKOFF:ok')
    expect(goal).toContain('不要在群里等稿')
    expect(parseKickoffReply('KICKOFF:ok')).toBe(true)
    expect(parseKickoffReply('好，发好了')).toBe(false)
  })

  it('群内开场：超长只截原文，[素材已截断] 独立成行，单号与问题仍在', () => {
    const goal = buildGroupKickoffRequestGoal({
      groupName: 'g',
      requestKey: 'post-x-20261212',
      materialTitle: '标题一句',
      material: `正文：\n${'甲'.repeat(GROUP_KICKOFF_MATERIAL_MAX_CHARS + 50)}`
    })
    const lines = goal.split('\n')
    expect(lines.some((line) => line === '[素材已截断]')).toBe(true)
    expect(lines[1]).toMatch(/^单号：/u)
    expect(goal).toContain('问题：')
    // ④ 固定几行（单号／标题／问题／指令）不吃原文的预算：原文那一行恰好被截到上限。
    const originalLine = lines.find((line) => line.startsWith('原文：'))!
    expect(originalLine.length).toBe('原文：'.length + GROUP_KICKOFF_MATERIAL_MAX_CHARS)
    const fixed = lines.filter((line) => !line.startsWith('原文：') && line !== '[素材已截断]').join('\n')
    expect(fixed.length).toBeLessThanOrEqual(KICKOFF_FIXED_LINES_MAX_CHARS)
  })

  it('开场取不到原文：退回整段素材，不许给出空原文', () => {
    const goal = buildGroupKickoffRequestGoal({ groupName: 'g', material: '一段没有栏目名的素材，照理整段都算原文。' })
    expect(goal).toContain('一段没有栏目名的素材')
    expect(goal).not.toContain('（素材里没有标题）\n原文：\n')
  })

  it('只认整行开头：句子里的 GROUP: 不算', () => {
    expect(parseGroupReply('GROUP:一帖·abc')).toBe('一帖·abc')
    expect(parseGroupReply('好的，建好了\nGROUP:一帖·abc\n解散随时说')).toBe('一帖·abc')
    // 写在解释里 —— 不算（避免把「我建议用 GROUP:xxx」当结果）。
    expect(parseGroupReply('我会回 GROUP:一帖·abc 这样一行')).toBeNull()
    expect(parseGroupReply('GROUP：一帖·abc')).toBeNull() // 全角冒号不是约定的前缀
    expect(parseGroupReply('GROUP:')).toBeNull()
    expect(parseGroupReply('')).toBeNull()
  })

  it('解散回执同理：有 DISSOLVE: 行就算成，没有就是没有', () => {
    expect(parseDissolveReply('DISSOLVE:一帖·abc')).toBe(true)
    expect(parseDissolveReply('群已解散')).toBe(false)
    expect(buildDissolveRequestGoal('一帖·abc')).toContain('DISSOLVE:一帖·abc')
  })
})
