import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import {
  NEWS_SENTIMENT_EVENT_KIND_BOUNDARIES,
  NEWS_SENTIMENT_EVENT_KIND_COUNTER_EXAMPLES,
  NEWS_SENTIMENT_EVENT_KIND_CRITERIA
} from './newsSentimentDirectionPrompt'

/**
 * 量级题面的「按类锚点 + 真实例子」表（用户 2026-12-13：按行业标准分类评分）。
 *
 * 为什么需要它：同一件事在监管类和漏洞类里，7 分与 9 分不是一个意思。统一尺子只能兜底，
 * 分类锚点才是判据；每类再给两个**真实**例子，模型才分得开（few-shot 优于 zero-shot）。
 *
 * 三条约束：
 * 1. **只进题面**：表里任何内容都不许变成代码里的 if 分支去改分数；
 * 2. **可整体替换**：内容由产品经理那份《分类评分表》提供，这里只留结构，空着就只用通用锚点；
 * 3. **类缺席时不报错**：没有该类的锚点就不拼这三句，题面退化成通用版。
 */
export type NewsMagnitudeClassAnchor = Readonly<{
  /** 该类「一般」（4–6）长什么样：一句可核的锚点。 */
  mid?: string
  /** 该类「重大」（7–8）。 */
  major?: string
  /** 该类「系统性」（9–10）。 */
  systemic?: string
  /** 该类最容易误判的点，一句话。 */
  pitfall?: string
  /** 两个真实例子：「一句话事件 → 该给几分，为什么」。 */
  examples?: readonly string[]
}>

/**
 * 内容逐字取自 `docs-private` 里的「21-分类评分表-2026-12-13」设计稿（路径带产品目录，能力层不许点名产品 id，故只引文件名）
 * （产品经理 2026-12-13 定稿）。**措辞就是判据，改一个字都要回去问产品**；这里只做搬运。
 *
 * 唯一的搬运性改动：文档里的「见 §2」「见 §9」这类章节号换成类名（题面里没有章节号）。
 * `capital-flow` 的真库近三天零行，**例子故意留空**——不编例子。
 */
export const NEWS_MAGNITUDE_CLASS_ANCHORS: Readonly<Partial<Record<NewsSentimentEventKind, NewsMagnitudeClassAnchor>>> =
  Object.freeze({
    exploit: Object.freeze({
      mid: '单一协议或小项目，损失百万美元级，能说清恢复路径（有赔付或冻结）。',
      major: '头部协议或千万美元级，或已造成资金外流/暂停提现；审计方或基础设施方承认错误也算这一档。',
      systemic: '跨协议连环、影响主流稳定币锚定、或攻击面落在 BTC/ETH 主网与主流托管。',
      pitfall: '按金额给高分。审计/安全类即使金额大，只要不改行业规则，天花板在 8——它是一次事故，不是一次规则变更。',
      examples: Object.freeze([
        'Accretion承认在7月审计降级后误判Hylo漏洞（真库，2026-12-13，判 7/medium）——金额 986 万美元、审计方认错，头部审计机构 + 千万美元级，7 合理；不给 9，因为它不改规则。',
        '澳大利亚加密货币应用Bamboo冻结提现，导致1850万美元客户资金陷入僵局（真库，判 7/high，但事件类应为 halt）——这类「冻结提现」不是漏洞，应归 halt。'
      ])
    }),
    halt: Object.freeze({
      mid: '单一平台短时暂停后当日内恢复，无客户资金风险。',
      major: '头部平台停提现且未恢复、客户资金千万美元级，或已进入清算。',
      systemic: '多家头部同时停、或已引发挤兑与传染（同一天多个平台出现提现困难）。',
      pitfall: '把「暂停某项业务」当 halt。判据是「客户能不能把自己的钱取出来」；只是停一个新业务，不在此类。',
      examples: Object.freeze([
        '澳大利亚加密货币应用Bamboo冻结提现，导致1850万美元客户资金陷入僵局（真库）——客户资金锁死且未恢复，7–8，因为平台不是头部、金额千万美元级。',
        '摘要在关闭前不足52小时，4132枚ETH和数百万枚代币等待迁移（真库，判 8/high）——已经进入倒计时清算，8 合理。'
      ])
    }),
    listing: Object.freeze({
      mid: '单一交易所上线一个币或一个交易对，币本身市值中等以下。',
      major: '头部交易所上线主流资产的新交易对，或首次上线某类此前没有的品种。',
      systemic: '几乎不给。除非是「首次允许某类资产进入主流交易场所」这种结构变化。',
      pitfall: '把「某基金在某链上线」当上币——那是产品发行，不是交易所上币（归 corporate 或 etf-approval）。',
      examples: Object.freeze([
        '币安将添加3只bStocks证券化证券作为抵押资产（真库）——头部交易所新增抵押品类别，7，因为不是普通币种上新。',
        '纳斯达克将Anthropic、通用汽车、希尔顿……纳入纳斯达克100指数（真库）——指数成分调整不是上币，应归 corporate；这条同时暴露「other 与 listing 混用」的问题。'
      ])
    }),
    delisting: Object.freeze({
      mid: '下架单一小币、或小型 ETF 清算。',
      major: '头部交易所下架主流品种，或一只规模亿美元级的 ETF 被清算。',
      systemic: '一轮系统性退市潮（多家交易所同期下架同类资产）。',
      pitfall: '把「上市公司暂停采矿业务」当下架——那是经营动作，归 corporate。',
      examples: Object.freeze([
        'HAM的HBIT比特币ETF将下架并清算（真库）——规模小的 ETF 清算，4–6。',
        'Delin Holdings暂停美国和阿曼采矿业务，关闭巴拉圭站点，每日比特币产量减少2.02 BTC（真库）——不是下架，归 corporate，量级 4（产量影响小）。'
      ])
    }),
    'etf-approval': Object.freeze({
      mid: '单只非主流资产的 ETF 推出或被拒。',
      major: '首只现货类批文、或大型资管首度进场（管理规模千亿美元级）。',
      systemic: '改变监管框架的批文（例如某主要市场首次把某类资产纳入合规投资品，可复制到多国）。',
      pitfall: '把「扩大实物交易」「提供托管」当获批——那是服务能力，不是审批。',
      examples: Object.freeze([
        'Bitwise推出人工智能基础设施信贷ETF（真库）——与加密主体无关的 ETF 发行，4。',
        '21Shares 扩大对8只美国现货加密货币ETF的实物交易（真库）——不是获批，归 corporate 或 other，量级 4（服务扩展，不改规则）。'
      ])
    }),
    enforcement: Object.freeze({
      mid: '对单一公司或个人的罚款、指控，金额千万美元级以下。',
      major: '对头部交易所/发行方的执法，金额亿美元级，或导致某类业务在某一市场停摆。',
      systemic: '改变行业规则（全国范围禁止某类业务、或确立判例让同类业务集体收缩）。',
      pitfall: '把「冻结了多少钱」当执法——Tether 冻结 70 亿美元是合规动作（配合执法），不是被罚；它属于 capital-flow 或 corporate。',
      examples: Object.freeze([
        '纽约州获得13.7亿美元判决 against NovaTech（真库）——亿美元级判决，7–8。',
        'Tether表示已冻结与非法活动相关的超过70亿美元USDT（真库，被标 enforcement）——归类错：主体没被执法，量级也不该按 70 亿给；按冻结规模给 5，归 capital-flow。'
      ])
    }),
    'macro-release': Object.freeze({
      mid: '常规数据发布，落在预期附近，无市场重估。',
      major: '利率决议、CPI、非农这类一级数据，且偏离预期。',
      systemic: '意外加息/降息、或历史级偏离（例如通胀数据创 40 年新高）。',
      pitfall: '把「文章里提到美联储」当成一次发布。判据是「这条新闻是不是在报一个刚发布出来的数与决议」。',
      examples: Object.freeze([
        'AI趋势 | 量子恐惧动摇加密货币 之际美联储加息 与AI计算面临信用 能源约束（真库，判 8/high）——题面里美联储只是背景，主体是量子恐惧与 AI 算力，归类可疑、量级偏高；按本篇判据应在 5–6。',
        '投资者向贝莱尔比特币ETF注入7.69亿美元，随后美联储加息（真库，判 7）——主体是 ETF 资金流，归 etf-flow，量级按资金流给 7。'
      ])
    }),
    policy: Object.freeze({
      mid: '单一国家提出、尚未生效，或只影响一类细分业务。',
      major: '已通过并生效，影响一类业务的经营方式（如稳定币牌照制度落地）。',
      systemic: '主要经济体立法改变资产类别地位（如把某类资产纳入证券法并适用于全部交易场所）。',
      pitfall: '与 macro-release 混。有数字发布的归 macro-release，只有规则文字的归 policy。',
      examples: Object.freeze([
        '韩国金融信息中心批准首家加密货币场外中介业务（真库，判 7/medium）——这是单个牌照批准，不是政策；按判据归 enforcement 或 corporate，量级 4–5。',
        'FDIC最终确定州银行稳定币规则，最低资本为500万美元，自2027年1月18日起生效（真库）——真正生效的规则，7。'
      ])
    }),
    'market-move': Object.freeze({
      mid: '单一资产日内 5% 级波动，或跌破短期均线。',
      major: 'BTC/ETH 单日 ≥10%、跌破关键位、或全市场同步大幅波动。',
      systemic: '历史级崩盘/暴涨（单日 ≥20%、或引发清算连锁）。',
      pitfall: '把「分析师观点 / 解锁日历 / 迷因」当行情。判据是「价格本身有没有动」。',
      examples: Object.freeze([
        'BNB跌破450美元，24小時內下跌0.11%（真库，判 5/low）——0.11% 不是行情，量级应为 3；这条说明题面没有拦住「微幅波动当新闻」。',
        '以太坊稳定币份额降至46%，创历史新低（真库，判 7）——这是市场份额数据，不是价格波动，归 capital-flow；量级 5。'
      ])
    }),
    'etf-flow': Object.freeze({
      mid: '单日净流入流出亿美元级，或单只产品的小幅变动。',
      major: '头部产品单周十亿美元级，或连续多周的趋势反转。',
      systemic: '创纪录的连续流入/流出，且已改变现货供需（例如连续 20 周净流出后单周巨量回流）。',
      pitfall: '把「单只产品 300 万美元流出」当大事——那是日频噪音，量级 3。',
      examples: Object.freeze([
        '比特币ETFs连续六周流出态势终结 周流入57.1亿美元（真库）——周级十亿美元以上且是趋势反转，7–8。',
        '以太坊现货ETF出现300万美元净流出；富达FETH领跌4300万美元（真库）——4，单日小额。'
      ])
    }),
    'capital-flow': Object.freeze({
      mid: '单一稳定币增发或赎回千万美元级，或交易所净流小幅变化。',
      major: '十亿美元级净流、或一轮集中清算（单小时清算亿美元级）。',
      systemic: '主流稳定币脱锚、或交易所出现系统性挤兑。',
      pitfall: '与 market-move 混（份额、TVL 变化属流量，不是价格）。',
      examples: Object.freeze([])
    }),
    corporate: Object.freeze({
      mid: '中型公司财报或裁员，或小额买币/卖币。',
      major: '头部上市公司大额买币（亿美元级）、破产、或主要交易所裁员过半。',
      systemic: '大型上市公司破产并引发连锁（上下游、托管、借贷平台同时受冲击）。',
      pitfall: '把「指数成分调整」「业务暂停」当市场事件，它们的量级都不该超过 6。',
      examples: Object.freeze([
        '乐观主义开发者 OP Labs 解雇约一半员工（真库）——头部 L2 的核心开发团队裁员过半，7。',
        '威科集团关联公司出售约1.08亿美元TRON Inc.股份（真库）——亿美元级，但主体与加密基础设施关联弱，5。'
      ])
    }),
    other: Object.freeze({
      mid: '与加密间接相关、或行业外的宏观背景。',
      major: '罕见但真重要、且没有现成类可放的事（例如量子计算对密码学的实质威胁有了时间表）。',
      systemic: '一般不给。给 9 必须能说出「为什么不改规则也会改变格局」。',
      pitfall: 'other 是垃圾桶，7 分最多的一类。凡是能归到具体类的一律先归出去；other 里出现 7 分以上，应视为分类失败而不是评分正确。',
      examples: Object.freeze([
        '比特币挖矿难度下降7.18%至134.68 T（真库，判 7）——难度调整是周期性的常规数据，量级应为 3–4；这是 other 里的典型高估。',
        'Finney基金会敦促白宫要求OpenAI和Anthropic向比特币开发者通报密码学漏洞（真库，判 7/high）——罕见且有实质影响，7 合理，也是 other 该给高分的少数情形。'
      ])
    })
  })


/** 通用兜底（不按类）：五个小项的字面判据（产品经理 2026-12-15 清单）。 */
export const NEWS_MAGNITUDE_GENERAL_ANCHORS: readonly string[] = [
  'S1 规模：0 原文没有任何金额或数量（纯定性）；1 不到 1000 万美元；2 1000 万–1 亿美元；3 1 亿美元以上。只看原文写出的金额，不按主体级别推。',
  'S2 波及范围：0 单一项目内部；1 一个平台或一个币种；2 一个板块（一类资产、一类平台）；3 跨市场或跨资产类别。',
  'S3 结构性：0 一次性事件（涨跌、单次转移、单次赔付）；1 改变一个平台的运营方式（停/复提现、下架）；2 改变一类业务的规则（执法确立判例、交易所改规则）；3 改行业制度（立法、框架落地）。',
  'S4 罕见度：0 日常（每日行情、常规更新）；1 一年出现几次；2 多年未见、首次、破纪录。',
  'S5 时效：先看原文有没有写**事件发生时间**——写了就按它算；原文没写就按题面给的 published_at（发布时间，UTC）算，并在依据里写明「按发布时间算」。',
  'S5 档位：3 ≤6 小时；2 6–24 小时；1 24–72 小时；0 超过 72 小时（这种已被时效闸挡掉、不会交给你判）。',
  '只有明确超过 72 小时才给 0；时间算不出来（题面 published_at 也是 unknown、原文又没写）就把 S5= 留空，不要猜、不要填 0。'
]

/**
 * 五个小项「没有对应事实时怎么给 0」（2026-12-20，用户定「失败两个字只能是真的失败」）。
 *
 * 事故：一篇没写金额的铜矿新闻，模型照着旧题面最后一句「判不出哪一项就把等号后留空」
 * 答了 `S1= | 原文没有金额…`，而解析要求 S1–S5 全是 0–3 的整数，于是 `score-missing` 整单失败。
 * 题面自己教了让解析必然拒绝的写法，这是题面的错，不是模型的错。
 *
 * 现在每个小项的「没有事实」都落到它自己的 0 档；只有真的读不到新闻内容（整条判不了）才留空，
 * 且必须在依据里写明读不到什么。**解析的严格口径不动**：缺任何一项仍拼不出分、不拿缺项当 0。
 */
export const NEWS_MAGNITUDE_MISSING_FACT_GUIDANCE: readonly string[] = [
  '【原文给不出对应事实时：按 0 档给，不许留空（五个小项都必须是 0–3 的整数）】',
  'S1：原文没有金额或数量（纯定性）→ S1=0；不要因为「原文没有金额」就留空。',
  'S2：原文看不出波及范围、只能算一个项目内部 → S2=0；没有比「一个项目内部」更广的事实就不往上猜。',
  'S3：原文看不出改变了什么、只是一次性事件 → S3=0。',
  'S4：原文没有「首次 / 破纪录 / 多年未见」的事实 → S4=0（日常）。',
  'S5：原文没写事件发生时间 → 按题面 published_at 算（见上面 S5 两条），时间完全算不出来才留空。',
  '只有真的读不到新闻内容、整条判不了时，才把读不到的那一项留空，并在 `|` 后写明读不到什么（例如 `S1= | 读不到正文`）；不要把「没读到」写成 0。'
]

/**
 * 回答格式：8 行、每行一个键值；S1–S5 每行后面跟一句依据（`|` 之后）。
 *
 * `eventKind`（13 类）2026-12-24 加回：12-16 后准入占位行写死 `other`，候选筛、7 天时效放宽与
 * 跨媒体归并都拿不到输入（S4）。由申猴第一问顺手判、不另开一次调用；这一项只判类，不进分数。
 */
export const IMPACT_GRADE_ANSWER_FORMAT = [
  'S1=0-3 | 一句依据',
  'S2=0-3 | 一句依据',
  'S3=0-3 | 一句依据',
  'S4=0-3 | 一句依据',
  'S5=0-3 | 一句依据',
  'systemic=是/否',
  'sensitivity=高/中/低',
  'eventKind=13 类之一 | 一句依据'
]

/**
 * 拼量级那一问的 system 消息（用户 2026-12-15 改清单式）。
 *
 * 顺序：答题格式 → 五个小项判据 → 缺事实怎么给 0 → 该类参考（有才拼）→ 两个独立字段 → 硬话。
 * `eventKind` 缺席或该类空着时只给通用判据——**不报错、不猜类**。
 */
export function magnitudeSystemFor(eventKind: NewsSentimentEventKind | undefined): string {
  const lines: string[] = [
    '你只做打分与归类。严格按下面 8 行回答，每行一个键；不要 JSON、不要解释段落、不要加标题。',
    ...IMPACT_GRADE_ANSWER_FORMAT,
    '',
    '【五个小项，各 0–3 的整数；S1–S5 后面 `|` 之后写一句依据（原文里有什么支撑这个分）】',
    ...NEWS_MAGNITUDE_GENERAL_ANCHORS,
    ...NEWS_MAGNITUDE_MISSING_FACT_GUIDANCE,
    '',
    '【事件类 eventKind：13 类闭集，只选一个，只判类、不参与上面的分数】',
    ...NEWS_SENTIMENT_EVENT_KINDS.map(kind => `${kind} = ${NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind]}`),
    '类间边界：',
    ...NEWS_SENTIMENT_EVENT_KIND_BOUNDARIES,
    '真库反例（这些是以前判错的行，不要重复）：',
    ...NEWS_SENTIMENT_EVENT_KIND_COUNTER_EXAMPLES,
    '只能写上面 13 个值之一（原样英文小写）；都套不上就写 other，不要留空、不要自造类；`|` 之后写一句依据（原文哪句话让你归到这一类）。'
  ]
  const anchor = eventKind === undefined ? undefined : NEWS_MAGNITUDE_CLASS_ANCHORS[eventKind]
  if (anchor !== undefined) {
    const reference: string[] = []
    if (anchor.mid !== undefined) reference.push(`这一类的「一般」：${anchor.mid}`)
    if (anchor.major !== undefined) reference.push(`这一类的「重大」：${anchor.major}`)
    if (anchor.systemic !== undefined) reference.push(`这一类的「系统性」：${anchor.systemic}`)
    if (reference.length > 0) {
      lines.push('', '【这一类的量级感（给 S1/S3 打分时参考，不是直接换算分数）】', ...reference)
    }
    if (anchor.examples !== undefined && anchor.examples.length > 0) {
      lines.push('这一类的真实例子（照着它们的量级感判）：')
      for (const example of anchor.examples) lines.push(`- ${example}`)
    }
    if (anchor.pitfall !== undefined) lines.push(`最容易误判：${anchor.pitfall}`)
  }
  lines.push(
    '',
    '【两个独立字段，不参与上面的小项、也不许换算进任何一项】',
    'systemic：这条新闻的主体是不是系统节点——央行/主权机构、头部交易所、主流稳定币发行方、BTC/ETH 本身、大型上市公司。只判主体，不判影响。',
    'sensitivity：市场会不会因此重新估值。高＝会改仓位或定价；中＝会讨论但不改仓；低＝与市场基本无关。',
    '五个小项各判各的整数，互不推导。原文没有对应事实就按 0 档给（例如没写金额给 S1=0），不要留空，不要编一个数；只有真的读不到新闻内容、整条判不了时才留空并写明读不到什么。'
  )
  return lines.join('\n')
}

/** 事件类闭集（供题面自检与用例断言「13 类都能取到结构」）。 */
export const NEWS_MAGNITUDE_CLASS_KINDS = NEWS_SENTIMENT_EVENT_KINDS
