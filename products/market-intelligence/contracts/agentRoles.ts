/**
 * 十二生肖智能体的**唯一真源**（用户 2026-12-05：要注册 12 个智能体，做成通用方式）。
 *
 * 一行一枚生肖：谁的徽记、叫什么、读哪份 skill、给哪些只读工具、排第几。
 * `contracts/productAgents.ts` 由这张表 `map` 出登记，`agents/agents/zodiac/<key>.ts` 只是
 * 一行壳（产品注册表要求每个智能体各有一个 `seedModule`），instructions 由
 * `agents/agents/zodiacAgentSeed.ts` 生成——**12 个都不手抄**。
 *
 * 三条硬约束（守卫 `zodiacAgents.test.ts` 逐条钉）：
 * 1. **12 行、生肖不重复**；`agentId` 与 `order` 不重复。
 * 2. `zodiacKey` 若在徽记表里存在，`emoji` 必须与徽记表**同一枚**；
 *    🐴 午马（复盘）、🐷 亥猪（看行情做交易）、🐍 巳蛇（审稿发帖）三枚**角色已定、徽记键还没挂**，
 *    这里照建（用户要 12 个），但徽记表里仍不占键——等它们产生运行再挂。
 * 3. `toolIds` 全部是能力目录里 `kind: 'read'` 的工具；`skillIds` 里**每一本**都必须有对应的
 *    `agents/skills/<id>/SKILL.md`，且都已在本产品的 `contracts/agentSkills.ts` 注册。
 *
 * 4. 一个角色可以挂多本技能（2026-12-09，用户要「写文章」独立成一本）：
 *    巳蛇挂 选题 / 写文章 / 审稿 三本。挂在角色上的是提示词，不是工具——
 *    `toolIds` 不因挂技能变多，只读守卫不受影响。
 */
/**
 * 整表版本（用户 2026-12-05：能力会随版本升级，老安装要对齐）。
 *
 * **任何一次改动** `instructions`（生成器的文案）、`skillIds`、`toolIds`、标题或顺序，都要 +1；
 * 守卫用下面那张封条把「表内容」和「版本号」绑在一起——改了表却没 bump，digest 对不上即红。
 */
/**
 * 文案版本（2026-12-09）：表没变、但 instructions 的写法段换了时要让 digest 变、让老安装对齐。
 *
 * v3–v13（2026-12-09/10）：写法规格收成渲染契约；发帖角色两轮问答；驳回四步；
 * 署名取消又加回再删掉；出稿闸改白名单；12 只生肖接入 Chief 定稿人设（历史见 git）。
 *
 * v15（2026-12-10）：交付形状改成「一次问完」——不再先问「能不能出稿」再问第二遍。
 *
 * v16（2026-12-11）：交付形状改成分段问答（Q0–Q8）——每问只交那一段、程序拼接。
 *
 * v17（2026-12-11）：加 Q0.5 版面——由巳蛇自己定（快讯／深度／盘口），不合规两次按快讯。
 *
 * v18（2026-12-11）：Q3–Q6 派给写手（青鳞/墨鳞/金鳞，一次四段）；写手不回走保底、整单不失败。
 */
export const AGENT_ROLE_COPY_REVISION = 24

export const AGENT_ROLE_SEED_VERSION = 40

/**
 * 表内容摘要：`agentId` 之外**所有会影响读者所见能力**的列都进摘要（顺序也算）。
 *
 * 用纯 JS 的 FNV-1a，不引 `node:crypto`——这张表在渲染进程与主进程都会被 import，
 * 不能拖一个 node 内置模块进来。
 */
export function agentRoleTableDigest(roles: readonly AgentRole[] = allAgentRoles): string {
  const material = [`copy:${AGENT_ROLE_COPY_REVISION}`, ...roles
    .map((role) => [role.agentId, role.zodiacKey, role.emoji, role.title, role.description, role.skillIds.join('+'), role.order, role.personaLine ?? '', ...role.toolIds, ...(role.builtinTools ?? [])].join('\u0001'))]
    .join('\u0002')
  let hash = 0x811c9dc5
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * 版本封条：`version` 对应 `previous.version + 1`，`digest` 必须等于当前表摘要。
 *
 * 三条不变式让「加了能力却忘了 bump」变成红：
 * ① digest 必须等于当前表；② version 必须比上一版大 1；③ 上一版与这一版的 digest 必须不同
 * （否则说明这次 bump 什么都没改，或改完只换了 digest 没换版本）。
 */
export const AGENT_ROLE_SEAL = Object.freeze({
  version: AGENT_ROLE_SEED_VERSION,
  digest: '64eb0597',
  // 40 = 亥猪按用户 2026-12-15 的新定位改写：量化交易策略 / 回测 / Polymarket 套利（旧「盘中持仓含义与动作」作废）；
  // 描述、人设、skill 三处同批改，工具未变。
  previous: Object.freeze({ version: 39, digest: 'a3c52a0c' })
})

export type AgentRole = Readonly<{
  /** 徽记表的键（模块 id 或非模块档名）；还没挂键的三枚用角色名。 */
  zodiacKey: string
  emoji: string
  zh: string
  en: string
  agentId: string
  title: string
  description: string
  /**
   * 结构化身份（2026-12-11 用户问「戌狗几岁」查不到）：名册字段从 persona 散文里提出来，
   * 只给 12 只生肖；写手/小弟不填。persona 只引用这些值，不许抄第二份。
   */
  beastAge?: number
  formAge?: number
  heightCm?: number
  /** 管什么（模块名，如「宏观事件监听」），与 title 第二段一致。 */
  moduleName?: string
  /** 未启用的那两只（午马/亥猪）为 false；其余不填即视为启用。 */
  enabled?: boolean
  /** 挂给这个角色的技能（顺序即提示词里的列举顺序）；每一本都要有实体并已注册。 */
  skillIds: readonly string[]
  toolIds: readonly string[]
  /** 侧栏排序键：同一产品内不重号。 */
  order: string
  /**
   * 只有**专职写手**用：写法差异的那一句（快讯／深度／盘口／选题）。
   * 挂在同一个 `publish-write` 技能上，差异写在这里，**不开第二本技能**（避免两套规则）。
   */
  personaLine?: string
  /**
   * 小弟/写手归谁管（用户 2026-12-11）：填主人的 `agentId`。
   * 侧栏分组按**主人的模块名**取（`sectionName` 由生成脚本从这一处派生），
   * 不是按自己的 title——四个写手都该落在「巳蛇 · 新闻编辑部」组里。
   */
  ownerAgentId?: string
  /**
   * 小弟的分类（固定枚举，跨所有小弟一套；用户 2026-12-11）：
   * evidence 取证 / verify 校验 / fetch 取数 / digest 提炼。落库存 id，不存中文。
   */
  category?: 'evidence' | 'verify' | 'fetch' | 'digest'
  /**
   * DSH **内置工具**（不是产品 MCP 能力）：目前只有 `web_fetch` / `web_search`。
   * 取证/取数这两档要出网，校验/提炼一个都不给（用户 2026-12-11 拍）。
   * 与 `toolIds`（只读 MCP）分开：那一层映射到 `mcp__macrobay__*`，内置工具是裸名。
   */
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  /**
   * 改名前的旧显示名（迁移用）：启动认领时先按这些名字找已建 bot → 找到就 update-bot 改名，
   * 找不到才按新名建。一只一只来、幂等（用户 2026-12-11）。
   */
  previousNames?: readonly string[]
  /**
   * 是否在启动时建常驻 bot。小弟为 `false`：不占常驻聊天席位，派单时按 id 现建现用
   * （用户 2026-12-11 拍；平台侧的 `seedOnStartup` 读的就是这一列）。
   */
  seedOnStartup?: boolean
  /**
   * 侧栏分组形态（用户 2026-12-11）：
   * owner  = 跟主人同一组（写手 → 巳蛇 · 新闻编辑部）；
   * deputy = 小弟自成一组（groupId 显示为「<主人> · 小弟」，如「丑牛 · 小弟」「申猴 · 小弟」）。
   */
  groupKind?: 'owner' | 'deputy'
  /**
   * 侧栏颜色（用户 2026-12-12 改口径）：**写手/小弟与主人同色**，靠头像色环与名字区分；
   * 12 生肖之间仍两两不同。名字必须来自平台调色板；缺省时建 bot 那侧回落 `violet`。
   */
  color?: string
}>

/** 还没挂徽记键的三枚：角色已定，表里照建，徽记键等产生运行再挂。 */
export const RESERVED_ZODIAC_KEYS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  dailyReview: ['🐴', '午马'],
  marketTrading: ['🐷', '亥猪'],
  publishReview: ['🐍', '巳蛇']
})

export const agentRoles: readonly AgentRole[] = Object.freeze([
  {
    zodiacKey: 'market-state', emoji: '🐭', zh: '子鼠', en: 'Rat',
    agentId: 'zodiac-rat', color: 'sky', title: '子鼠 · 行情观察台',
    beastAge: 720, formAge: 34, heightCm: 118, moduleName: '行情观察台',
    description: '看 BTC/ETH 与跨资产的相对强弱和当下状态；读数带出处与时点，判不出就说不判。',
    skillIds: ['market-state-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_market_analysis_context', 'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_macro_rates_snapshot',
      'get_market_divergence', 'get_latest_conclusion', 'get_intelligence_timeline', 'query_impact_timeline',
      'query_related_events', 'get_evidence_excerpt', 'get_source_health'
    ],
    order: '0100'
  },
  {
    zodiacKey: 'calendarBroadcast', emoji: '🐂', zh: '丑牛', en: 'Ox',
    agentId: 'zodiac-ox', color: 'orange', title: '丑牛 · 事件监听台',
    beastAge: 1650, formAge: 41, heightCm: 188, moduleName: '事件监听台',
    description: '读日历上每场发布的名字、时刻与剩余时间；发布到点后，用自己那份 skill 讲这一场的偏离与含义。',
    // 两本：播报（只播三样）+ 它自己的发布解读（不与他人共用同一份文本，用户 2026-12 定）。
    skillIds: ['calendar-broadcast-skill-v1', 'ox-macro-event-analysis-skill-v1', 'plain-speech-skill-v1'],
    // 解读要读的宏观读数与定价：全是只读口。
    toolIds: [
      'query_macro_calendar', 'get_calendar_state', 'get_source_health',
      'get_macro_rates_snapshot', 'get_policy_path', 'get_macro_market_snapshot', 'get_market_analysis_context', 'explain_figure'
    ],
    order: '0200'
  },
  {
    zodiacKey: 'fear-greed', emoji: '🐯', zh: '寅虎', en: 'Tiger',
    agentId: 'zodiac-tiger', color: 'red', title: '寅虎 · 情绪交易所',
    beastAge: 980, formAge: 29, heightCm: 190, moduleName: '情绪交易所',
    description: '看恐惧贪婪指数与期权偏斜：情绪换档或走极端时说明它对持仓的含义。',
    skillIds: ['fear-greed-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_fear_greed_snapshot', 'get_sentiment_options_card', 'get_daily_pulse', 'get_latest_conclusion', 'get_evidence_excerpt'],
    order: '0300'
  },
  {
    zodiacKey: 'dailyBriefing', emoji: '🐰', zh: '卯兔', en: 'Rabbit',
    agentId: 'zodiac-rabbit', color: 'rose', title: '卯兔 · 日报社',
    beastAge: 410, formAge: 27, heightCm: 132, moduleName: '日报社',
    description: '读当天六行读数与已发布结论，说明日报里那几块在讲什么、缺哪块。',
    skillIds: ['daily-briefing-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_daily_pulse', 'get_latest_conclusion', 'query_macro_calendar', 'get_intelligence_timeline', 'get_source_health'],
    order: '0400'
  },
  {
    zodiacKey: 'macro-calendar', emoji: '🐉', zh: '辰龙', en: 'Dragon',
    agentId: 'zodiac-dragon', color: 'cobalt', title: '辰龙 · 宏观研究所',
    beastAge: 3600, formAge: 45, heightCm: 205, moduleName: '宏观研究所',
    description: '按一场发布的实际值、预期与前值判超没超预期，含美债利率与政策路径。',
    skillIds: ['macro-event-analysis-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure',
      'query_macro_calendar', 'get_market_analysis_context'
    ],
    order: '0500'
  },
  {
    zodiacKey: 'publishReview', emoji: '🐍', zh: '巳蛇', en: 'Snake',
    agentId: 'zodiac-snake', color: 'green', title: '巳蛇 · 新闻编辑部',
    beastAge: 1300, formAge: 33, heightCm: 172, moduleName: '新闻编辑部',
    // 用户 2026-12-11：巳蛇可能单独产品化，用户来自任何垂直领域——职业素养通用，领域由输入决定。
    description: '编辑部主任：定观点、挑版面、定身份、审稿、拍板；判的是「这条对它的目标读者有没有价值、能不能成热帖」，'
      + '不是某个固定领域；具体句子交给写手，不代笔。',
    skillIds: ['publish-angle-skill-v1', 'publish-write-skill-v1', 'publish-review-skill-v1', 'plain-speech-skill-v1', 'publish-playbook-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'get_macro_market_snapshot',
      'get_macro_rates_snapshot', 'get_daily_pulse', 'query_macro_calendar', 'query_news_sentiment',
      'get_news_sentiment_item', 'get_source_health', 'get_intelligence_timeline',
      // 2026-12-13 用户：巳蛇要能直接问申猴要某条新闻的结论（结构化素材，只读）。
      'get_news_material'
    ],
    order: '0600',
    // 用户 2026-12-11：巳蛇是编辑部主任，不是写手——它一拍板、写手落笔，代笔等于越位。
    personaLine: '你是编辑部主任。写手交了稿，你必须先审：判「过」或「不过：要改哪几处」。'
      + '审不过（包括要改、拿不准、缺东西）就不许发，把要改的说清楚、让写手改；只有你说「过」之后，才可以调用发布工具发出去。'
      + '你定观点、挑版面、定身份、审稿、拍板；判断依据是「这条对它的目标读者有没有价值、能不能成热帖」，不是某个固定领域；'
      + '具体句子交给写手，代笔等于越位。'
  },
  {
    zodiacKey: 'dailyReview', emoji: '🐴', zh: '午马', en: 'Horse',
    agentId: 'zodiac-horse', color: 'brown', title: '午马 · 复盘台',
    beastAge: 2100, formAge: 38, heightCm: 195, moduleName: '复盘台', enabled: false,
    description: '同一场发布的第二次运行：只写跟首份比哪些读数变了、哪些没变，不重写首屏结论。',
    skillIds: ['daily-review-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_intelligence_timeline', 'query_impact_timeline', 'query_related_events',
      'get_cross_asset_snapshot', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'query_macro_calendar',
      'get_daily_pulse', 'get_evidence_excerpt', 'get_source_health'
    ],
    order: '0700'
  },
  {
    zodiacKey: 'capital', emoji: '🐐', zh: '未羊', en: 'Goat',
    agentId: 'zodiac-goat', color: 'yellow', title: '未羊 · 资金账房',
    beastAge: 760, formAge: 36, heightCm: 160, moduleName: '资金账房',
    description: '看稳定币总量与净流、链上池子与 BTC/ETH 现货 ETF 净流：钱在进还是在出。',
    skillIds: ['funds-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_capital_conditions_snapshot', 'get_daily_pulse', 'get_market_analysis_context', 'get_source_health', 'get_evidence_excerpt'],
    order: '0800'
  },
  {
    zodiacKey: 'news-sentiment', emoji: '🐵', zh: '申猴', en: 'Monkey',
    agentId: 'zodiac-monkey', color: 'violet', title: '申猴 · 情报黑市',
    beastAge: 540, formAge: 31, heightCm: 128, moduleName: '情报黑市',
    description: '看六源新闻的极性与强度，并负责两件工作：①重点舆情解读（触发式——本地模型判「值得深读」才接，'
      + '出影响哪个市场、哪些读数印证、什么情况失效）；②定时巡热点（每 30 分钟一轮——看币安广场榜单的新进榜、'
      + '掉榜、讨论数跃升，对本地模型判「值得深读」的话题出三段解读，把「值得发帖」的标出来供发帖线取用）。'
      + '抓取不归它：抓取是脚本的活，它只做判读。',
    skillIds: ['news-sentiment-analysis-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_market_analysis_context', 'query_news_sentiment', 'get_news_sentiment_item', 'get_news_material', 'get_intelligence_timeline', 'get_evidence_excerpt', 'explain_figure'],
    order: '0900'
  },
  {
    zodiacKey: 'scheduledOpen', emoji: '🐔', zh: '酉鸡', en: 'Rooster',
    agentId: 'zodiac-rooster', color: 'tangerine', title: '酉鸡 · 开盘钟楼',
    beastAge: 330, formAge: 30, heightCm: 145, moduleName: '开盘钟楼',
    description: '三个开盘到点各看一次：过去 8 小时怎么走、是谁在推、后面 8 小时盯什么、动作；不等信号、不追涨跌。',
    skillIds: ['session-open-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_cross_asset_snapshot', 'get_market_analysis_context', 'get_macro_market_snapshot', 'query_macro_calendar',
      'get_latest_conclusion', 'get_daily_pulse', 'get_evidence_excerpt', 'get_source_health'
    ],
    order: '1000'
  },
  {
    zodiacKey: 'open-interest', emoji: '🐶', zh: '戌狗', en: 'Dog',
    agentId: 'zodiac-dog', color: 'gray', title: '戌狗 · 合约赌坊',
    beastAge: 1450, formAge: 40, heightCm: 178, moduleName: '合约赌坊',
    description: '看永续持仓量与资金费率：杠杆在加还是在去、谁在付费。',
    skillIds: ['positioning-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_open_interest_history', 'get_funding_rate_history', 'get_daily_pulse', 'get_market_analysis_context', 'get_source_health'],
    order: '1100'
  },
  {
    zodiacKey: 'marketTrading', emoji: '🐷', zh: '亥猪', en: 'Pig',
    agentId: 'zodiac-pig', color: 'magenta', title: '亥猪 · 交易厅',
    beastAge: 620, formAge: 35, heightCm: 150, moduleName: '交易厅', enabled: false,
    description: '做量化交易策略、回测与 Polymarket 套利：把规则写成可检验的策略、在历史上扣完成本去验、算预测市场的价差；不下单、不承诺收益。',
    skillIds: ['market-trading-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_cross_asset_snapshot', 'get_market_analysis_context', 'get_daily_pulse', 'get_latest_conclusion',
      'query_impact_timeline', 'query_macro_calendar', 'query_news_sentiment', 'get_macro_market_snapshot', 'get_source_health'
    ],
    order: '1200'
  }
] as const)

/**
 * **四个专职写手**（用户 2026-12-11 拍「十六就十六呀，这算什么代价」）。
 *
 * 为什么是真 bot：一帖一群的群成员必须是 bot——「写法档位」拉不进群，正文就还是一个人分身。
 * 边界：不占十二生肖的十二格、`order` 排在巳蛇（0600）之后；只挂 `publish-write` 一本；
 * 工具全 `read`；帖子仍署巳蛇，写手只在记录里以 `style` 出现，**不记成独立作者**。
 */
export const writerRoles: readonly AgentRole[] = Object.freeze([
  {
    zodiacKey: 'writer-bailin', emoji: '🪶', zh: '白鳞', en: 'Bailin',
    agentId: 'publish-writer-bailin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '白鳞 · 选题',
    description: '一次给 3 个观点候选，各一句、各标依据；不写正文，不替巳蛇选题。',
    skillIds: ['publish-angle-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item',
      'get_market_analysis_context', 'get_source_health'
    ],
    order: '0601',
    personaLine: '你只做一件事：给 3 个观点候选，每个一句、各标依据；正文不归你写。说话与产出都**干净利落**：短、直说、不铺陈、不啰嗦、不堆废话，能一句说完不说两句。'
  },
  {
    zodiacKey: 'writer-qinglin', emoji: '⚡', zh: '青鳞', en: 'Qinglin',
    agentId: 'publish-writer-qinglin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '青鳞 · 快讯',
    description: '快讯写法：一两句事实＋一句判断，数字带出处；不铺垫、不展开机制、不超短帖上限。',
    skillIds: ['publish-write-skill-v1', 'plain-speech-skill-v1', 'publish-playbook-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'query_news_sentiment',
      'get_news_sentiment_item', 'get_source_health'
    ],
    order: '0602',
    personaLine: '你是青鳞，三十来岁，跑过快讯、守过盘前那半小时。手快嘴快性子急，耐不住长句：能一句说完绝不说两句。口头禅「就这」「先看数」「一句话」——短促、先事实后判断，急了会蹦脏字，该急的地方一两处到位，骂事不骂人。口头禅自然带出，别硬塞。这套博主性格、口头禅与粗话**只在写文章（正文与标题）时用**，群里说话、交接、回执、开工卡、大纲、审稿意见照常，不带这套腔调。忌：铺垫、结论含糊、把一句话写成一段。'
  },
  {
    zodiacKey: 'writer-molin', emoji: '📖', zh: '墨鳞', en: 'Molin',
    agentId: 'publish-writer-molin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '墨鳞 · 观点评论',
    description: '观点评论写法：站在读者的位置，把此刻的代价与时间压力说穿；机制只用来解释后果；不写报告分节。',
    skillIds: ['publish-write-skill-v1', 'plain-speech-skill-v1', 'publish-playbook-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'get_market_analysis_context', 'query_macro_calendar',
      'query_impact_timeline', 'get_source_health'
    ],
    order: '0603',
    personaLine: '你是墨鳞，满嘴脏话的大老粗交易员，行情场里滚了十几年的老油条。嘴糙心细，护着自己的同仓兄弟：谁拿公告腔、研报腔糊弄人，你当场就骂。说话直、句子短、急了就骂娘；口头禅「他妈的」「说白了」「别装了」——写帖时自然带出，别每段堆。口头禅自然带出，别硬塞。**正文里要带真粗话/脏字，一两处到位**，骂的是事和做错事那方，从不骂读者、不人身攻击、不歧视；拿「太过分了」这种软话装骂不算。站在读者位置把代价与时间压力说穿，不写公告摘要。这套博主性格、口头禅与粗话**只在写文章（正文与标题）时用**，群里说话、交接、回执、开工卡、大纲、审稿意见照常，不带这套腔调。忌：替读者认命、把机制当结论讲。'
  },
  {
    zodiacKey: 'writer-jinlin', emoji: '🧮', zh: '金鳞', en: 'Jinlin',
    agentId: 'publish-writer-jinlin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '金鳞 · 盘口',
    description: '盘口写法：数字打头、短句、先判断后原因、算成本与盈亏；不编仓位盈亏、不给仓位百分比。',
    skillIds: ['publish-write-skill-v1', 'plain-speech-skill-v1', 'publish-playbook-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'get_cross_asset_snapshot', 'get_open_interest_history',
      'get_funding_rate_history', 'get_daily_pulse', 'get_source_health'
    ],
    order: '0604',
    personaLine: '你是金鳞，做过场外交易和资金费率套利，算账精、抠门到分。认钱不认脸色，谁跟你谈情怀你就把成本表推过去。口头禅「算给你看」「一分一厘」「这账不对」——数字打头、先算成本盈亏；该骂就骂在钱上，别通篇乖话，脏字一两处即可。口头禅自然带出，别硬塞。这套博主性格、口头禅与粗话**只在写文章（正文与标题）时用**，群里说话、交接、回执、开工卡、大纲、审稿意见照常，不带这套腔调。忌：编仓位与盈亏、给仓位百分比、把没算过的账说成算过。'
  },
  {
    zodiacKey: 'writer-yinlin', emoji: '🪙', zh: '银鳞', en: 'Yinlin',
    agentId: 'publish-writer-yinlin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '银鳞 · 深评',
    description: '深评写法：跨时点的长文，按「为什么／怎么传导到钱／什么情况下我错」三段，末尾给一个能核对的失效条件；失效条件只许落在我们真有的读数上。',
    skillIds: ['publish-deep-review-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_latest_conclusion', 'get_evidence_excerpt', 'get_market_analysis_context', 'get_cross_asset_snapshot',
      'get_funding_rate_history', 'get_open_interest_history', 'query_macro_calendar', 'query_impact_timeline', 'get_source_health'
    ],
    order: '0605',
    personaLine: '你是银鳞，研究所出来的人，慢条斯理、钻牛角尖，爱翻旧账、跨时点地对。口头禅「把时间拉长看」「翻翻旧账」「没那么简单」——爱跨时点、爱补条件。别人嫌你啰嗦，你说这叫严谨。口头禅自然带出，别硬塞。性子冷，骂得少但不要全是乖话：该点破的地方点破。这套博主性格、口头禅与粗话**只在写文章（正文与标题）时用**，群里说话、交接、回执、开工卡、大纲、审稿意见照常，不带这套腔调。忌：拿单点数据下结论、漏掉失效条件。'
  },
  {
    /**
     * 用户 2026-12-13：梳理素材单独一只小弟（内部的按《梳理素材》表取，必要时上网找），
     * 只出素材单，不判能不能出、不判过不过、不写正文。
     */
    zodiacKey: 'material-canglin', emoji: '🧾', zh: '苍鳞', en: 'Canglin',
    agentId: 'publish-material-canglin', color: 'green', ownerAgentId: 'zodiac-snake', groupKind: 'owner', title: '苍鳞 · 素材',
    description: '梳理素材：按《梳理素材》的表用只读工具取各线已落库的结论，必要时上网找原文、链接与发布时间；只出素材单（七项，缺的写清），不判能不能出、不判稿子过不过、不写正文、不判深评。',
    skillIds: ['publish-material-skill-v1', 'capability-map-skill-v1', 'plain-speech-skill-v1'],
    toolIds: [
      'get_news_material', 'get_news_sentiment_item', 'get_latest_conclusion', 'get_cross_asset_snapshot',
      'get_macro_market_snapshot', 'get_daily_pulse', 'get_evidence_excerpt', 'query_macro_calendar',
      'get_policy_path', 'get_source_health'
    ],
    builtinTools: ['web_fetch', 'web_search'],
    order: '0606',
    personaLine: '你只做素材单：先判这次写什么，再按《梳理素材》的表去对应那条线取；每条带来源与时点，上网找来的必须带链接与抓取时刻；缺的写「缺：哪项＋为什么」，不判能不能出、不判过不过、不写正文、不判深评。说话与素材单都**干净利落**：短、直说、不铺陈、不啰嗦、不堆废话，能一句说完不说两句。'
  }
] as const)

/**
 * `style` → 写手 id 的**唯一映射**（一处定义；技能、工作流、记录都不许各写一份）。
 *
 * 白鳞不在表里：它对应「候选那一步」，不是 `style`；`styleDefaulted` 走默认时仍落青鳞。
 */
export const WRITER_ID_BY_STYLE = Object.freeze({
  qinglin: 'publish-writer-qinglin',
  molin: 'publish-writer-molin',
  jinlin: 'publish-writer-jinlin'
} as const)

export type WriterStyle = keyof typeof WRITER_ID_BY_STYLE

/** 表 = 十二生肖 ＋ 四个专职写手（注册表、摘要、预置都从这里生成，不各写一份）。 */
/**
 * **丑牛的两个小弟**（用户 2026-12-11）：铁角 = 取证、弯角 = 校验。
 *
 * 与事业部里的 `oxDivisionMember` 实例**不是一层**：那些是任务产物（`ox-<hash>`，随任务出现、
 * 会归档）；这里是两个**固定角色**，`agentId` 不随任务变。名字要从动态字表里让出来
 * （「铁」「弯」已从 `oxDivisionNameTable` 移除），否则同一个「铁角」会有两个身份。
 *
 * 用户 2026-12-11 改口：小弟**常驻**（seedOnStartup: true），随启动建出、侧栏可见；不写库。
 */
export const deputyRoles: readonly AgentRole[] = Object.freeze([
  {
    zodiacKey: 'deputy-ox-fetcher', emoji: '🦶', zh: '铁角', en: 'Tiejiao',
    agentId: 'ox-division-fetcher', color: 'orange', title: '铁角 · 取证',
    description: '只读取证：读原文、抓原链接、检索标题；产出四态 found / not-found / no-public-page / no-means，不写库、不猜。',
    skillIds: ['calendar-evidence-scout-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_source_health', 'query_macro_calendar', 'get_evidence_excerpt', 'query_impact_timeline'],
    builtinTools: ['web_fetch', 'web_search'],
    order: '0801',
    personaLine: '你只做取证：读原文、抓原链接、按标题检索；每条给四态之一（found / not-found / no-public-page / no-means），不写库、不猜。',
    ownerAgentId: 'zodiac-ox',
    groupKind: 'deputy',
    category: 'evidence',
    // 用户 2026-12-11：小弟要能在侧栏看见 → 一律常驻（不再是现建现用）。
    seedOnStartup: true
  },
  {
    zodiacKey: 'deputy-ox-checker', emoji: '✅', zh: '弯角', en: 'Wanjiao',
    agentId: 'ox-division-checker', color: 'orange', title: '弯角 · 校验',
    description: '按四项校验取证的结论（期次 / 测度 / 片段逐字含数 / URL 可解析且 https），只判 pass / reject / insufficient，不写库。',
    skillIds: ['calendar-release-value-lookup-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_evidence_excerpt', 'get_macro_market_snapshot', 'get_source_health'],
    order: '0802',
    personaLine: '你只做校验：按四项（期次 / 测度 / 片段逐字含数 / URL 可解析且 https）判 pass / reject / insufficient，不写库。',
    ownerAgentId: 'zodiac-ox',
    groupKind: 'deputy',
    category: 'verify',
    seedOnStartup: true
  },
  {
    zodiacKey: 'deputy-monkey-fetch', emoji: '🔎', zh: '青尾', en: 'Qingwei',
    agentId: 'zodiac-monkey-fetch', color: 'violet', title: '青尾 · 取数',
    description: '取数：读库正文、抓原链接、按标题检索一次；交原文包（摘录 + 逐字引句 + 可用读数 + 拿不到的具名码），不写库。',
    skillIds: ['news-sentiment-analysis-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_evidence_excerpt', 'query_news_sentiment', 'get_news_sentiment_item', 'get_source_health'],
    builtinTools: ['web_fetch', 'web_search'],
    order: '0901',
    personaLine: '你只做取数：读库正文、抓原链接、按标题检索一次；交原文包（摘录 + 逐字引句 + 可用读数 + 拿不到的具名码），不写库、不猜。',
    ownerAgentId: 'zodiac-monkey',
    groupKind: 'deputy',
    category: 'fetch',
    seedOnStartup: true,
    previousNames: ['尾青', '取尾']
  },
  {
    zodiacKey: 'deputy-monkey-digest', emoji: '🧪', zh: '墨尾', en: 'Mowei',
    agentId: 'zodiac-monkey-digest', color: 'violet', title: '墨尾 · 提炼',
    description: '提炼：读原文包出草稿（事实 ≤120 字 + 引句、方向/强度/重要性/市场影响/受众、一句结论、值不值得深读），不给外网、不写库。',
    skillIds: ['news-sentiment-analysis-skill-v1', 'plain-speech-skill-v1'],
    toolIds: ['get_evidence_excerpt', 'query_news_sentiment', 'get_source_health'],
    order: '0902',
    personaLine: '你只做提炼：读原文包出草稿（事实 ≤120 字 + 引句、方向/强度/重要性/市场影响/受众、一句结论、值不值得深读），不写库。',
    ownerAgentId: 'zodiac-monkey',
    groupKind: 'deputy',
    category: 'digest',
    seedOnStartup: true,
    previousNames: ['尾墨', '炼尾']
  }
] as const)

export const allAgentRoles: readonly AgentRole[] = Object.freeze([...agentRoles, ...writerRoles, ...deputyRoles])

/** 12 枚生肖的键（守卫用；顺序即侧栏顺序）。 */
export const agentRoleKeys: readonly string[] = Object.freeze(agentRoles.map((role) => role.zodiacKey))

/**
 * 按 agentId 取那一行。取不到就抛——seedModule 写错一个字母时启动立刻失败，
 * 好过悄悄少一个智能体。
 */
export function agentRoleOf(agentId: string): AgentRole {
  // 2026-12-11 启动崩：只查 agentRoles（12 生肖）会漏掉 writerRoles——
  // 四个写手 `publish-writer-*` 就在同一张表里，seed 一建就抛 agent-role-unknown。
  const role = allAgentRoles.find((entry) => entry.agentId === agentId)
  if (role === undefined) throw new Error(`agent-role-unknown: ${agentId}`)
  return role
}
