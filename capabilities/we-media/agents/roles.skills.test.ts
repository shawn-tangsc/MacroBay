import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { weMediaDeputyRoles, weMediaLeadRole } from './roles'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path))
    else if (/\.(ts|tsx|mts)$/u.test(name) && !/\.test\./u.test(name)) files.push(path)
  }
  return files
}

describe('巳蛇候选初读技能与工具提示', () => {
  it('weMediaLeadRole 挂上 publish-candidate-gate 技能，并提示初读与挑选工具；小弟不挂', () => {
    expect(weMediaLeadRole.skillIds).toContain('publish-candidate-gate-skill-v1')
    expect(weMediaLeadRole.tools).toEqual(expect.arrayContaining([
      'read_post_candidate', 'decide_post_candidate', 'get_post_candidate',
      'list_post_candidate_context'
    ]))
    expect(weMediaLeadRole.tools).not.toContain('list_post_candidates')
    expect(weMediaLeadRole.tools).not.toContain('pick_post_candidates')
    for (const deputy of weMediaDeputyRoles) {
      expect(deputy.skillIds).not.toContain('publish-candidate-gate-skill-v1')
      expect(deputy.tools).not.toContain('read_post_candidate')
      expect(deputy.tools).not.toContain('list_post_candidate_context')
    }
  })

  it('技能目录 publish-candidate-gate/SKILL.md 存在', () => {
    expect(existsSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'))).toBe(true)
  })
})

describe('博主帖只读观点/争议素材（E4，2026-12-24）', () => {
  it('巳蛇与苍鳞的工具表都含 get_blogger_posts', () => {
    expect(weMediaLeadRole.tools).toContain('get_blogger_posts')
    const canglin = weMediaDeputyRoles.find((role) => role.zodiacKey === 'material-canglin')
    expect(canglin?.tools).toContain('get_blogger_posts')
  })

  it('三本技能都写明博主帖只作观点/争议素材与引用要求，素材单带确认状态', () => {
    const material = readFileSync(resolve(here, '../skills/publish-material/SKILL.md'), 'utf8')
    expect(material).toContain('get_blogger_posts')
    expect(material).toContain('观点／争议素材')
    expect(material).toContain('@handle')
    expect(material).toContain('发布时间')
    expect(material).toContain("textState='unreadable'")
    expect(material).toContain('不进 `news_material`、不评新闻分')
    expect(material).toContain('确认状态')
    expect(material).toContain('未记录')
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('确认状态按素材单／申猴判读的「确认状态」写')
    expect(write).toContain('博主帖只能当观点／争议素材')
    expect(write).toContain('@handle 与原帖链接')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('确认状态核对')
    expect(review).toContain('博主帖引用核对')
    expect(review).toContain('argument-unsound')
  })
})

describe('E5 不混入边界（2026-12-24）', () => {
  it('we-media 源码不 import event-trade，也不含申猴交接/读者推送读口', () => {
    const forbidden = [
      /@capabilities\/event-trade/u,
      /eventTradeReadPorts/u,
      /queryMonkeyHandoffs/u,
      /queryMonkeyHandoff(?:Events|Leads)/u,
      /querySuddenEventHandoffs/u,
      /monkeyHandoff/u,
      /intelligence\.monkey\.handoff/u,
      /readerPush/u,
      /reader-push/u
    ]
    const hits: string[] = []
    for (const file of sourceFiles(packageRoot)) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of forbidden) {
        if (pattern.test(source)) hits.push(`${file} :: ${pattern}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('角色工具表不含交接单、线索决定或读者推送稿工具', () => {
    const forbidden = /handoff|monkey|eventTrade|event_trade|readerPush|reader_push|leadDecision/iu
    for (const role of [weMediaLeadRole, ...weMediaDeputyRoles]) {
      for (const tool of role.tools) {
        expect(tool, `${role.zodiacKey} 的工具表混入了 ${tool}`).not.toMatch(forbidden)
      }
    }
  })

  it('we-media 只从 intelligence 取新闻/候选来源读口，并从 event-watch 取 §9.45 公开证据读口', () => {
    const runtime = readFileSync(resolve(here, '../entry/configureWeMediaRuntime.ts'), 'utf8')
    const keys = [...runtime.matchAll(/readPorts\.get(?:<[^>]*>)?\(\s*'([^']+)'\s*\)/gu)].map((match) => match[1])
    expect([...new Set(keys)].sort()).toEqual(['event-watch', 'intelligence'])
    expect(runtime).toContain('postCandidateSourceReadPort')
    expect(runtime).toContain('eventWatchEvidencePort')
    expect(runtime).not.toMatch(/queryMonkeyHandoff|handoffReadPort|leadReadPort|readerPush/iu)
    const contract = readFileSync(resolve(here, '../contracts/candidateSourcePort.ts'), 'utf8')
    expect(contract).toContain('readWorthyTopics')
    expect(contract).toContain('readBloggerPosts')
    expect(contract).toContain('readNewsMaterials')
    expect(contract).not.toMatch(/@capabilities\/intelligence|@capabilities\/event-trade|node:sqlite/u)
  })
})

describe('观点主内容起单技能口径（§9.9，2026-12-24）', () => {
  it('素材／写稿／审稿三本都写明观点主内容只当观点不当事实读数', () => {
    const material = readFileSync(resolve(here, '../skills/publish-material/SKILL.md'), 'utf8')
    expect(material).toContain('主内容是观点／争议素材')
    expect(material).toContain('不把 `get_news_material` 当本单新闻判读')
    expect(material).toContain('`confirmation` 不适用于观点素材')
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('观点主内容按观点／争议流量稿写')
    expect(write).toContain('不编申猴判读／读数')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('观点主内容核对')
    expect(review).toContain('不得以「无申猴判读」判不过')
  })

  it('AI 挑选路径已退休：技能不再要求 pick_post_candidates / list_post_candidates，补评分任务在技能内', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).not.toContain('pick_post_candidates')
    expect(gate).not.toContain('list_post_candidates')
    expect(gate).not.toContain('pickPass')
    expect(gate).toContain('score_post_candidates')
  })

  it('§9.10 提示词：评分表/最合适/同题三层与 context 提示在技能/唤醒里，代码不做分数或语义去重', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of [
      '评分表', '受众面 20', '爆点强度 20', '钱包相关 20', '时效与势能 25', '来源硬度 10', '可写度 5',
      '≥85 首选', '70–84 能写', '55–69 备选', '<55 不建议', '最合适', 'context', 'read_post_candidate',
      'duplicateOf', 'supersedesId', '已发或在编同题不再写', 'hotTopics',
      '结构化指针只能同池', 'nextCursor', '翻页', '浏览量跃升', 'timingUntil'
    ]) expect(gate).toContain(phrase)
    expect(gate).not.toContain('讨论量')
    expect(gate).not.toContain('虚线卡留在池里')
    expect(gate).not.toContain('list_post_candidate_context({ gateSessionId, candidateId })')
    expect(gate).not.toContain('初评前调 `list_post_candidate_context`')
    expect(gate).not.toContain('先调 `list_post_candidate_context')
    const gateWake = readFileSync(resolve(here, '../candidates/candidateGateJob.ts'), 'utf8')
    expect(gateWake).toContain('read_post_candidate({ gateSessionId, candidateId })')
    expect(gateWake).toContain('context')
    expect(gateWake).toContain('hotTopics')
    expect(gateWake).toContain('timingUntil')
    expect(gateWake).toContain('nextCursor')
    expect(gateWake).toContain('list_post_candidate_context')
    expect(gateWake).toContain('没有 `nextCursor` 不要调旧工具')
    const write = readFileSync(resolve(here, '../store/candidateWrite.ts'), 'utf8')
    expect(write).toContain('normalizeCandidateUrl')
    expect(write).toContain('normalizeCandidateTitle')
    expect(write).not.toMatch(/levenshtein|similarity|cosine|embedding/u)
  })


  it('§9.17 已公布实际值 3h + 未来预期 + 不炒冷饭：技能/第 0 棒/代码常量与无关键词判类型守卫', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of ['3 小时', '3h', '未来预期', '炒冷饭', 'timelinessKind', 'timelinessAnchorAt', 'released-actual']) {
      expect(gate).toContain(phrase)
    }
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    for (const phrase of ['3 小时', '未来预期', '炒冷饭', '旧闻重发', '已热透', '财报预告']) expect(review).toContain(phrase)
    const angle = readFileSync(resolve(here, '../skills/publish-angle/SKILL.md'), 'utf8')
    for (const phrase of ['3 小时', '未来预期', '炒冷饭']) expect(angle).toContain(phrase)
    const origin = readFileSync(resolve(here, '../workflow/postGenerationOriginSteps.ts'), 'utf8')
    for (const phrase of ['3 小时', '未来预期', '炒冷饭', '旧闻重发', '已热透']) expect(origin).toContain(phrase)
    const timeliness = readFileSync(resolve(here, '../store/candidateTimeliness.ts'), 'utf8')
    const policy = readFileSync(resolve(here, '../contracts/candidateValidityPolicy.ts'), 'utf8')
    expect(policy).toContain('RELEASED_ACTUAL_WINDOW_MS = 3 * HOUR_MS')
    const decide = readFileSync(resolve(here, '../store/candidateDecide.ts'), 'utf8')
    expect(decide).toContain('RELEASED_ACTUAL_WINDOW_MS')
    expect(decide).not.toMatch(/CPI|PCE|非农|失业率|核心\s*PCE/u)
    expect(timeliness).not.toMatch(/CPI|PCE|非农|失业率|核心\s*PCE/u)
  })

  it('§9.17 复核必改：实际值类读不到公布时刻判判定未成不入池，不按普通规则放行', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('读不到公布时刻')
    expect(gate).toContain('不按普通规则放行')
    expect(gate).toContain('判定未成')
    expect(gate).not.toContain('不标实际值类、不猜，按普通规则判')
    const tool = readFileSync(resolve(here, '../../../platform/desktop/main/mcp/tools/postCandidateTools.ts'), 'utf8')
    expect(tool).toContain('读不到公布时刻')
    expect(tool).toContain('不按普通规则放行')
  })

  it('§9.19 评分口径收紧：受众按真实读者规模、小币公告上限、爆点/钱包附加条件与横向比较', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of [
      '按真实读者规模',
      '交易所对少数小币的公告',
      '受众最多 2、通常 1，不得给 4',
      '影响面广（受众 ≥3）',
      '有相当人群（受众 ≥3）',
      '拉开差距与横向比较',
      '不允许「都写 3/4」的默认高档',
      '交易所小币公告（受众 1–2，爆点 ≤2'
    ]) expect(gate).toContain(phrase)
    expect(gate).not.toContain('满分 100：**受众面 25**（5 美股/全球宏观/大类资产、4 跨圈、3 币圈主流、2 单一币种/协议/板块、1 小众、0 无关）')
  })

  it('§9.27 去模板腔/AI 味与跨篇不重复：技能新口径在、旧打卡硬规则消失', () => {
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    for (const phrase of [
      '谁 + 做了什么 + 代价/冲突', '固定感叹', '该骂才骂', '没到那个情绪就不写', '不写不退回',
      '有真情绪才加', '没有不加，不加不退回', '最近已发', '不连续复用',
      '2–3 个', '没有准数', '判不了', '非交易所数据', '英文原句', '合约地址'
    ]) expect(write).toContain(phrase)
    for (const phrase of [
      'R84 标题＝情绪冲击＋核心事件', '必须适当加表情', '通篇没有表情 → 退回',
      '正文里要有真粗话／脏字', '自然带出至少一处自己的口头禅', '正文带真粗话一两处到位',
      '结尾回扣同一个痛处'
    ]) expect(write).not.toContain(phrase)

    const playbook = readFileSync(resolve(here, '../skills/publish-playbook/SKILL.md'), 'utf8')
    for (const phrase of ['可用素材、不是打卡项', '结尾三收法可选']) expect(playbook).toContain(phrase)
    for (const phrase of [
      '合格②（急）：「完了，', '合格①（惊）：「离谱，',
      '他妈的连句准话都没有', '正文里要有真粗话／脏字'
    ]) expect(playbook).not.toContain(phrase)

    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    for (const phrase of ['只审对错', '不在审稿退回项里', '写手生成前', '不因风格退', '不因缺少脏字/表情/金句/情绪退回']) {
      expect(review).toContain(phrase)
    }
    for (const phrase of [
      '通篇一个表情都没有 → 退回', '一句真脏字都没有', '该骂的地方没骂出来',
      '有情绪词（完了、最急的是）', '标题不能只有事件', '模板腔 / AI 味七类检查'
    ]) expect(review).not.toContain(phrase)

    const plain = readFileSync(resolve(here, '../../shared-skills/plain-speech/SKILL.md'), 'utf8')
    for (const phrase of ['千篇一律（模板腔）', '固定感叹开头', '固定金句结尾', '假想读者', '硬塞情绪标记']) {
      expect(plain).toContain(phrase)
    }
    expect(plain).toContain('不许写成正则、词表或白名单')
  })

  it('§9.27 追补：标题段不再强制情绪/口袋词、禁改稿腔标题；写手人设不要求每篇带真粗话', () => {
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    for (const phrase of ['谁 + 做了什么 + 代价/冲突', '不许改稿腔／教训腔／假想读者式标题', '不要求情绪词、不要求口袋词']) {
      expect(write).toContain(phrase)
    }
    for (const phrase of ['标题里必须有一个「扎人」的落点', '必须听得出写的人此刻什么感受', '标题必须落在 **痛／惊／怒／急／悟** 之一', '含事件＋情绪']) {
      expect(write).not.toContain(phrase)
    }
    const playbook = readFileSync(resolve(here, '../skills/publish-playbook/SKILL.md'), 'utf8')
    expect(playbook).toContain('不许改稿腔／教训腔／假想读者式标题')
    expect(playbook).not.toContain('标题**：情绪冲击＋核心事件，两件齐（R84）')
    expect(playbook).not.toContain('含事件＋情绪')
    const plain = readFileSync(resolve(here, '../../shared-skills/plain-speech/SKILL.md'), 'utf8')
    expect(plain).toContain('改稿腔/教训腔标题')
    const roles = readFileSync(resolve(here, './roles.ts'), 'utf8')
    expect(roles).not.toContain('正文里要带真粗话/脏字')
    expect(roles).toContain('该骂才骂')
    expect(roles).toContain('可用可不用')
  })

  it('对仗/总结帽指名反例在写手侧（写稿/说人话），审稿只审对错不因风格退回', () => {
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('涨得挺唬人，钱却没回来')
    expect(write).toContain('对仗/总结帽')
    expect(write).toContain('生成前先看：什么能写、什么不能写')
    const plain = readFileSync(resolve(here, '../../shared-skills/plain-speech/SKILL.md'), 'utf8')
    expect(plain).toContain('涨得挺唬人，钱却没回来')
    expect(plain).toContain('先扬后抑的对仗总结帽')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('只审对错')
    expect(review).not.toContain('逐段扫「对仗/总结帽」')
    expect(review).not.toContain('命中即 `wording-unsuitable` 退回')
  })

  it('写稿质量专线第一轮：段尾/结尾复述、一段只说一件事与口头禅指名反例在写手侧', () => {
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    const plain = readFileSync(resolve(here, '../../shared-skills/plain-speech/SKILL.md'), 'utf8')
    const playbook = readFileSync(resolve(here, '../skills/publish-playbook/SKILL.md'), 'utf8')
    for (const [name, text] of [['publish-write', write], ['plain-speech', plain], ['publish-playbook', playbook]] as const) {
      expect(text, name).toContain('增资和入主的消息还没落到实处，你手里的票就先别按回本算')
      expect(text, name).toContain('一段只说一件事')
      expect(text, name).toContain('别把刚说过的再总结一遍')
      expect(text, name).toContain('说白了')
      expect(text, name).toContain('23:41 Bitmax')
    }
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('只审对错')
    expect(review).not.toContain('23:41 Bitmax')
    expect(review).not.toContain('一段只说一件事')
  })

  it('§9.47/§9.50 8 棒单次终审：技能标记=8 棒、不再有三审旧标记/11 棒/只退一轮/不过报 failed', () => {
    const markers = '`【初判】【素材单】【三候选】【选观点】【开工卡】【逻辑大纲】【正文】【终审】`'
    for (const file of ['publish-review', 'publish-write', 'publish-material']) {
      const text = readFileSync(resolve(here, `../skills/${file}/SKILL.md`), 'utf8')
      expect(text, file).toContain(markers)
      expect(text, file).not.toContain('【审卡】【正文】【审正文】【标题】【审标题】')
      expect(text, file).not.toContain('【标题】【终审】')
      expect(text, file).not.toContain('只退一轮')
      expect(text, file).not.toContain('不过/失败照旧报 failed')
    }
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('你（巳蛇）交的是**：`【初判】`、`【选观点】`、`【终审】` 三棒')
    expect(review).not.toContain('先审大纲，再审正文')
    expect(review).not.toContain('通篇读不出「凭什么叫人点开／转发」＝**没有爆点** → 退回重写')
    expect(review).toContain('开工卡与大纲由写手按规则自查，不设审核棒')
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).not.toContain('11 棒')
    expect(gate).toContain('8 棒首棒')
    const playbook = readFileSync(resolve(here, '../skills/publish-playbook/SKILL.md'), 'utf8')
    expect(playbook).toContain('终审只审对错，不按本册的风格/情绪/爆点规则退回')
    expect(playbook).toContain('终审只取对错码')
  })

  it('时效与势能打分看已过多久：日线旧文不给 2/3', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('时效与势能打分先看已过多久')
    expect(gate).toContain('时效与势能给 0 或 1，不给 2/3')
    expect(gate).toContain('日线/盘中行情读数过了一天已经变的旧文')
  })

  it('第一人称冒充指名反例：我收 49,530（写稿生成前 + 终审身份核对）', () => {
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('我收 49,530')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('我收 49,530')
    expect(review).toContain('终审要逐项看主体/视角/归属')
  })

  it('普通素材默认有效期 12 小时（用户 2026-12-25：超过 12 小时基本没用，特殊情况除外）', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('其它默认 12 小时')
    expect(gate).not.toContain('其它默认 72 小时')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('事件发生距今 > 12 小时 → 不写')
    expect(review).toContain('除此之外一律 12 小时')
    const angle = readFileSync(resolve(here, '../skills/publish-angle/SKILL.md'), 'utf8')
    expect(angle).toContain('时效线（默认 12 小时')
    expect(angle).not.toContain('默认 72 小时')
  })

  it('前瞻口径收紧：只限财报预告/指引/前瞻，不含公司计划/分析师预测/个人观点', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('「前瞻」只限财报预告/指引/前瞻')
    expect(gate).toContain('不含一般公司经营计划')
    expect(gate).toContain('行业或投行/分析师预测、个人分析师观点')
    expect(gate).toContain('这些按普通 12 小时，超 12 小时即旧闻不收')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('「前瞻」只限财报预告/指引/前瞻')
    expect(review).toContain('不含一般公司经营计划')
    const angle = readFileSync(resolve(here, '../skills/publish-angle/SKILL.md'), 'utf8')
    expect(angle).toContain('前瞻」只限公司正式财报预告/指引/展望')
    const initial = readFileSync(resolve(here, '../skills/postgen/0-initial/SKILL.md'), 'utf8')
    expect(initial).toContain('「前瞻」只限财报预告/指引/前瞻')
    const select = readFileSync(resolve(here, '../skills/postgen/3-select/SKILL.md'), 'utf8')
    expect(select).toContain('前瞻」只限公司正式财报预告/指引/展望')
    const origin = readFileSync(resolve(here, '../workflow/postGenerationOriginSteps.ts'), 'utf8')
    expect(origin).toContain('「前瞻」只限公司正式财报预告/指引/展望')
  })

  it('时效权重 25 与未来预期硬判据（用户 2026-12-25）', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('时效与势能 25')
    expect(gate).toContain('时效权重 15→25')
    expect(gate).toContain('20×受众/5 + 20×爆点/3 + 20×钱包/3 + 25×时效与势能/3')
    expect(gate).toContain('素材必须能写出对未来的预期观点')
    expect(gate).toContain('只能复述现状/日线形态/旧读数/已发生的事实 → `reject`')
  })

  it('热点候选须带数据证明（2026-12-26 用户口径，覆盖 12-25 仅标题即收）', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of ['热点候选须有数据证明', '来源链接 + 原文/可核数据', '无证明不入池、不生成', '只有已过期/掉榜/已热透/同题重复才不收']) {
      expect(gate).toContain(phrase)
    }
  })

  it('三个单人 wake 入口只经平台 wakeDshBotByName，不自己造 send/new-part（fresh-part 收口归平台）', () => {
    for (const path of [
      '../candidates/candidateGateJob.ts',
      '../workflow/postGenerationRevisionWake.ts'
    ]) {
      const source = readFileSync(resolve(here, path), 'utf8')
      expect(source).toContain("from '@platform/ai/agent/capabilities/askBot'")
      expect(source).toContain('wakeDshBotByName')
      expect(source).not.toContain('startFreshPart')
      expect(source).not.toContain('new-part')
    }
  })
})


describe('§9.45 内部分析进观点池与冻结证据（2026-12-26）', () => {
  it('初读/素材/写稿/审稿技能都写明内部分析证据、署名+来源条目、无假 @handle/外链与判断式短文', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of ['analysisEvidence', '证据可核度', 'snapshot-hash-mismatch', '1 小时', '时效与势能', '不因有效期短降分', 'supersedesId', '不豁免、不直通']) {
      expect(gate).toContain(phrase)
    }
    const material = readFileSync(resolve(here, '../skills/publish-material/SKILL.md'), 'utf8')
    for (const phrase of ['内部分析观点/播报素材取材', 'analysis-evidence', '不取数、不上网找原文、不重搜', '不露内部 runId/snapshotHash']) {
      expect(material).toContain(phrase)
    }
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    for (const phrase of ['内部分析观点/播报素材', '判断式短文', '来源分析条目', '不新造 **@handle**/外链', '不冒充分析师本人']) {
      expect(write).toContain(phrase)
    }
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    for (const phrase of ['内部分析观点/播报素材核对', 'analysis-evidence', '来源分析条目', '不冒充分析师本人']) {
      expect(review).toContain(phrase)
    }
    // X 博主帖旧规则仍在（只限 X），不是被删掉后让所有观点都没有出处要求。
    expect(material).toContain('博主帖：只当观点／争议素材')
    expect(write).toContain('博主帖只能当观点／争议素材（仅 X 博主帖）')
    expect(review).toContain('博主帖引用核对')
    const generatedMaterial = readFileSync(resolve(here, '../skills/postgen/1-material/SKILL.md'), 'utf8')
    expect(generatedMaterial).toContain('内部分析观点/播报素材取材')
    const generatedPrep = readFileSync(resolve(here, '../skills/postgen/4-prep/02-part.md'), 'utf8')
    expect(generatedPrep).toContain('判断式短文')
    const generatedReview = readFileSync(resolve(here, '../skills/postgen/8-final-review/SKILL.md'), 'utf8')
    expect(generatedReview).toContain('内部分析观点/播报素材核对')
  })
})


describe('§9.42/§9.45 report_finished(failed) 上报说明（2026-12-26）', () => {
  it('审稿/终审/编辑核心与生成物写明 failed 必带 reportedBy 与规范角色名，只报自己', () => {
    const files = [
      '../skills/publish-review/SKILL.md',
      '../skills/postgen/8-final-review/SKILL.md',
      '../skills/postgen/postgen-editor-core.md'
    ]
    for (const rel of files) {
      const text = readFileSync(resolve(here, rel), 'utf8')
      expect(text, rel).toContain('reportedBy')
      expect(text, rel).toContain('巳蛇 · 新闻编辑部')
      expect(text, rel).toContain('墨鳞 · 观点评论')
      expect(text, rel).toContain('苍鳞 · 素材')
      expect(text, rel).toContain('只报自己')
      expect(text, rel).toContain('reporter-missing')
    }
    const origin = readFileSync(resolve(here, '../workflow/postGenerationOriginSteps.ts'), 'utf8')
    expect(origin).toContain('reportedBy')
    expect(origin).toContain('巳蛇 · 新闻编辑部')
  })
})


describe('§9.46 内部分析送稿高门槛与初读高优先级技能（2026-12-26）', () => {
  it('gate 技能与生成物写明六条高门槛/不送清单/宁缺毋滥、高优先级标记与同批普通不遗漏，判据不放宽', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of [
      '宁缺毋滥', '同时满足', '明确判断', '2–4 个可核读数', '失效条件', '影响面至少到 BTC/ETH 或美股/宏观级',
      '与上次比有变化', '读者今天可能因此动钱', '震荡', '轻仓等确认', '只复述读数', '单币种小币', '同判断且无变化',
      '【高优先级 · 内部分析】', '先读先判', '不得漏掉同批普通候选', '同一六维', '不因来源放宽'
    ]) expect(gate).toContain(phrase)
    const generated = readFileSync(resolve(here, '../skills/postgen/0-initial/SKILL.md'), 'utf8')
    for (const phrase of ['宁缺毋滥', '2–4 个可核读数', '【高优先级 · 内部分析】']) expect(generated).toContain(phrase)
  })
})

describe('§9.48 有效期硬上限技能与生成物同步（#110）', () => {
  it('初读技能与 postgen/0-initial 生成物写明 policy-earnings 7天 / standard 12h / 不得自选48h / 内部分析豁免；唤醒文案同步', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    const initial = readFileSync(resolve(here, '../skills/postgen/0-initial/SKILL.md'), 'utf8')
    for (const text of [gate, initial]) {
      for (const phrase of [
        'policy-earnings', '7 天', '12 小时', '不得自选 24/48/72/120h 等更长有效期',
        '内部分析观点', '按各自窗口'
      ]) {
        expect(text).toContain(phrase)
      }
    }
    expect(gate).not.toContain('其它默认 72 小时')
    const wake = readFileSync(resolve(here, '../candidates/candidateGateJob.ts'), 'utf8')
    for (const phrase of ['policy-earnings', 'standard 最多 12 小时', '不得自选 24/48/72/120h', '豁免 12h/7d']) {
      expect(wake).toContain(phrase)
    }
  })
})
