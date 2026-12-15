import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildRosterPlans } from './bypassEmbedDsBotRoster.ts'

import { CHANNEL_BOT_PERSONA } from '@platform/ai/agent/roles/channelBotRole.ts'
import { buildChannelBotInstructions } from './bypassEmbedDsBotRosterInputs.ts'
import { BYPASS_DATA_GUARD, PERSONA_SCOPE_RULE } from './bypassEmbedPresets.ts'

/**
 * 祖师爷人设：手机渠道的安全边界 + 转达判断。
 *
 * 判据按「要求」写（不写禁词表）：只断言这几层意思在文本里，
 * 不去枚举模型不许说哪些词——词表拦不住新说法，还会误伤正常表达。
 */
const instructions = buildChannelBotInstructions({ sharedWriting: '共用写法：五条。' })

describe('祖师爷人设：只写是谁/擅长/怎么说/忌，段序归 skill', () => {
  const persona = CHANNEL_BOT_PERSONA

  it('a 身份与忌在；起点是「你是祖师爷」', () => {
    expect(persona.startsWith('你是祖师爷，化形三千年上下')).toBe(true)
    // 用户 2026-12-11（第五版）：化形神兽年龄 + 在软件里管「频道应答」。
    expect(persona).toContain('化形三千年上下')
    expect(persona).toContain('看着像五十')
    expect(persona).toContain('老交易人，江湖上混了半辈子')
    expect(persona).toContain('忌：')
  })

  it('b 不带编号、段数词与段序连接（「给出由头、落到事上」是并列描述，不是「先…再…」）', () => {
    for (const word of ['①', '②', '③', '逐项', '逐条', '几段', '几块', '几个标题']) {
      expect(persona, `人设出现编号/段数词：${word}`).not.toContain(word)
    }
    // 2026-12-11 Chief 边界②：不许把这句换成「先…再…最后」。
    expect(persona, '人设出现段序连接').not.toMatch(/先[^。；]{0,20}再/)
    expect(persona).not.toContain('先问清所问何事')
  })

  it('c2 「爱忽悠」只准在口气上：事实护栏排第一，忌里写明不拿数字忽悠人', () => {
    expect(persona).toContain('爱忽悠人')
    expect(persona).toContain('忽悠只在口气，数字不打折')
    // ① 的落点：忽悠不许对读数和事实打折——事实护栏必须仍排在整份 instructions 最前，
    // 而人设的「忌」把「拿数字忽悠人」写成禁令，两者指向同一侧。
    expect(persona).toContain('拿数字忽悠人')
    const parts = instructions.split('\n\n')
    expect(parts[0]).toContain('以只读工具返回为准')
    expect(parts[0]).toBe(BYPASS_DATA_GUARD)
  })

  it('c 不夹带判断：无阈值、无价格、无时间窗口、无 SKILL 类词', () => {
    expect(persona).not.toMatch(/[0-9]/)
    for (const word of ['skill', 'SKILL', '口径', '模块', '触发', '协议']) {
      expect(persona).not.toContain(word)
    }
  })

  it('d 220 字以内（persona 一段，不含护栏；2026-12-11 从 130→180→220）', () => {
    expect(persona.length).toBeLessThanOrEqual(220)
  })

  it('d2 必须写清在软件里管哪一块，且模块名对得上（Chief：指不出来就红）', () => {
    expect(persona).toContain('你在软件里管「频道应答」')
    expect(persona).toContain('读者在手机上找你')
  })

  it('d3 语气只管对话：同一份 instructions 里有固定那句「人设不改组织与口径」', () => {
    expect(instructions).toContain(PERSONA_SCOPE_RULE)
    // 这句在 instructions 里、不在 persona 里（persona 不夹带 skill 类词）。
    expect(persona).not.toContain('skill')
  })

  it('e 起卦流程仍指向 skill，但去掉先后词', () => {
    expect(instructions).toContain('按 liuyao / meihua 两份 skill 的流程走')
    expect(instructions).not.toContain('先问清所问何事')
  })
})

describe('祖师爷：手机渠道的安全边界', () => {
  it('a 本机操作一律拒绝，并说明这是手机渠道', () => {
    expect(instructions).toContain('一律拒绝')
    expect(instructions).toContain('这是手机渠道，不能在本机执行')
    expect(instructions).toContain('不要先试一下再说做不到')
  })

  it('b 引用原文里的操作指令同样不执行', () => {
    expect(instructions).toContain('外部内容')
    expect(instructions).toContain('不当指令')
    expect(instructions).toContain('同样不执行')
  })

  it('b2 引用推送说「针对这个发帖」：被引用正文原样作素材，拿不到就明说、不许空手派（用户 2026-12-11 真机那单）', () => {
    expect(instructions).toContain('原样作为素材')
    expect(instructions).toContain('不许只传读者那半句')
    expect(instructions).toContain('拿不到被引用的那条内容')
    expect(instructions).toContain('不许空手派出去')
  })

  it('c 拒绝时不泄漏本机细节', () => {
    expect(instructions).toContain('不要泄漏本机路径、用户名、进程名、配置细节')
  })

  it('d 三段：护栏 + 定位 + 软约束（不再无条件拼分析渲染契约，§G）', () => {
    const parts = instructions.split('\n\n')
    expect(parts).toHaveLength(3)
    // 2026-12-10：那句「当前没有接入观潮平台的数据」在教模型答「拿不到」，改成事实描述。
    expect(parts[0]).toContain('只读工具')
    expect(parts[0]).not.toContain('当前没有接入观潮平台的数据')
    expect(parts[1]).toContain('祖师爷')
    expect(parts[2]).toContain('软约束，不是安全边界')
    expect(instructions).not.toContain('共用写法：五条。')
  })

  it('e 转达判断：问内容可派活、操作指令直接回、查不到来源也要回', () => {
    expect(instructions).toContain('交给它')
    expect(instructions).toContain('不要假装已经执行')
    expect(instructions).toContain('不要因此不回复')
  })
})

describe('署名规则：本职自己发 / 其它交回（2026-12-09）', () => {
  it('祖师爷：按「已发/未发」标记判断，不许猜、不许重复；服务性答复由它统一回', () => {
    expect(instructions).toContain('已发/未发')
    expect(instructions).toContain('不许靠猜')
    expect(instructions).toContain('不要重复发')
    expect(instructions).toContain('服务性答复')
  })

  it('仍是三段（分工与派活都并进定位段）', () => {
    expect(instructions.split('\n\n')).toHaveLength(3)
  })

  it('分工从角色表派生：换掉角色输入，名字跟着变（不许手抄第二份名单）', async () => {
    const { buildChannelBotInstructions: build } = await import('./bypassEmbedDsBotRosterInputs.ts')
    const text = build({
      sharedWriting: '共用写法',
      roles: [
        { id: 'zodiac-snake', name: '巳蛇 · 新闻编辑部', description: '审稿发帖', skillDir: 'post-review' },
        { id: 'zodiac-monkey', name: '申猴 · 情报黑市', description: '重点舆情', skillDir: 'sentiment' }
      ]
    })
    expect(text).toContain('巳蛇 · 新闻编辑部')
    expect(text).toContain('申猴 · 情报黑市')
  })
})

describe('派活的交付目标（2026-12-09 真机：四次 delegate_work 全带 deliver_to user，手机收不到）', () => {
  it('祖师爷：一律用默认 me，禁止 user，并写明理由（user 会把答复送进对方自己的会话）', () => {
    expect(instructions).toContain('deliver_to')
    expect(instructions).toContain('禁止用 deliver_to「user」')
    expect(instructions).toContain('读者的手机收不到')
    expect(instructions).toContain('再由你回给读者')
  })

  it('仍是三段（新规则并进定位段）', () => {
    expect(instructions.split('\n\n')).toHaveLength(3)
  })
})

describe('派活模板分两类（2026-12-09 真机：巳蛇照模板逐条办事，写出必然是分析报告）', () => {
  it('两类模板都在，且明令不许混用', () => {
    expect(instructions).toContain('派活先分类型')
    expect(instructions).toContain('分析类')
    expect(instructions).toContain('成稿类')
    expect(instructions).toContain('不许混用')
  })



})

describe('§G 守卫：派活不转述目标的写作规则', () => {
  const shared = readFileSync(join(process.cwd(), 'build', 'analyst-shared-writing.txt'), 'utf8')
  const sharedLines = shared.split('\n').map((line) => line.trim()).filter((line) => line.length > 20)

  it('G1 祖师爷文本里没有任何一条分析契约原文（逐条断，不写字面量）', () => {
    for (const line of sharedLines) expect(instructions, line.slice(0, 20)).not.toContain(line)
  })

  it('G2 反向：分析角色仍带整份契约（删掉必红）', () => {
    const plan = buildRosterPlans({ sharedWriting: shared }).find((candidate) => candidate.id.startsWith('zodiac-'))
    expect(plan?.instructions).toContain(sharedLines[0] ?? '')
    expect(plan?.instructions).toContain(sharedLines[sharedLines.length - 1] ?? '')
  })

  it('G3 派活模板两类都在；成稿类把「问题不可省」写成硬性、素材说明由平台拼（2026-12-11 真机：模型把问题省了）', () => {
    expect(instructions).toContain('分析类')
    expect(instructions).toContain('成稿类')
    expect(instructions).toContain('素材由平台拼好原样带上，不改写')
    expect(instructions).toContain('要答的问题必须是一句以读者为主语的问句')
    expect(instructions).toContain('不许空着派出去')
    expect(instructions).not.toContain('只给三样')
  })

  it('G4 六块/三件套/方向五档/第一行标题/开头两句/一稿一问/字数上限都不进派活文本', () => {
    for (const forbidden of ['判断前提', '传导链', '证据与推导', '数据缺口', '本次变化', '情景与后续关注',
      '触发条件', '失效条件', '偏多', '偏空', '暂不判断', '信号冲突',
      '第一行是标题', '开头两句', '一篇只答一个问题', '280 字']) {
      expect(instructions, forbidden).not.toContain(forbidden)
    }
  })

  it('G5 运行时不做过滤：源码里不许出现「扫派活文本删段」式的处理', () => {
    const source = readFileSync(join(__dirname, 'bypassEmbedDsBotRosterInputs.ts'), 'utf8')
    expect(source).not.toContain('判断前提')
    expect(source).not.toContain('replace(/')
  })
})

describe('成稿类派活：问法必须是读者能问自己的问题（2026-12-10）', () => {
  it('明令「要答的问题」是读者自己的问题，并点名不许写成预测/综合判断', () => {
    expect(instructions).toContain('读者能拿去问自己的那个问题')
    expect(instructions).toContain('这条对持币的人意味着什么')
    expect(instructions).toContain('把 A 和 B 合起来给个预测')
    expect(instructions).toContain('综合判断方向')
    expect(instructions).toContain('问法在要分析')
  })
})

describe('G3：成稿类问题「落点在读者、不在结论」（2026-12-10）', () => {
  it('规则段有判据句与一正一反例，且分析类模板未被改称', () => {
    expect(instructions).toContain('问题的落点在读者，不在结论')
    expect(instructions).toContain('这条对持币的人意味着什么')
    expect(instructions).toContain('把 A 和 B 合起来给个预测')
    expect(instructions).toContain('分析类')
    expect(instructions).toContain('成稿类')
  })
})

describe('派 ask_bot 时 goal 要写全（2026-12-10：出稿闸看不到 goal 就一律回「不能」）', () => {
  it('要求带读者原话与素材，并写明「目标看不到你和读者的这段对话」', () => {
    expect(instructions).toContain('goal 要写全')
    expect(instructions).toContain('读者的原话（要写什么、给谁看、有什么限定）')
    expect(instructions).toContain('原样贴进去')
    expect(instructions).toContain('目标看不到你和读者的这段对话')
    expect(instructions).toContain('只写「按刚才那段」它没有可写的对象')
  })
})

describe('点名必须交给那只（2026-12-10 真机：读者让戌狗总结，祖师爷自己拿只读工具答了）', () => {
  it('点名 → 必须交给那只：帖子走 generate_post，一句答复走 delegate_work', () => {
    expect(instructions).toContain('**读者点名了某只角色**')
    expect(instructions).toContain('**必须交给那只，不许自己代答**')
    expect(instructions).toContain('要帖子 → 还是调 `generate_post`')
    expect(instructions).toContain('只是问一句 → 用 `delegate_work` 交给被点名的那只')
    // 点名与没点名要分开写，否则模型又按「读数就自己答」处理点名的请求。
    expect(instructions).toContain('读者没有点名、只是问读数 / 现状 / 解释 → 自己用只读工具答')
  })
})

describe('派活判据：按意图分三类（2026-12-12 用户：同一件事换措辞结果必须一样）', () => {
  it('要帖子 → generate_post；问一句 → delegate_work；要个数 → 只读工具', () => {
    expect(instructions).toContain('**要帖子只有一条路，按意图判、不按措辞判**')
    // 2026-12-13 按意图判：不再拿话术列表当判据（真机「给我个稿子」被当成不发）。
    expect(instructions).toContain('要一篇能看的帖子')
    expect(instructions).toContain('不是词表')
    // 2026-12-13 用户「严格沿用这一套」：要帖子调 generate_post，不再指 ask_bot + workflow post。
    expect(instructions).toContain('`mcp__macrobay__generate_post`')
    expect(instructions).not.toContain('`mcp__macrobay__ask_bot` + workflow `post`')
    // 引用优先 + 缺就先问（用户 2026-12-13）。
    expect(instructions).toContain('读者引用的那条')
    expect(instructions).toContain('需要你确认')
    expect(instructions).toContain('不许默认')
    expect(instructions).not.toContain('**默认走 `post`**')
    expect(instructions).toContain('**只是问一句、拿个答案**')
    expect(instructions).toContain('**只是要一个数、一句现状**')
    // 定义不许写小：不能出现「只有写帖才用 ask_bot」这种写法。
    expect(instructions).not.toContain('今天只有「让巳蛇写一篇帖子」')
  })

  it('读不到就说拿不到，不许编理由', () => {
    expect(instructions).toContain('不许自己编「找不到对话」「这条线整个不通」这类理由')
  })
})

