/**
 * **重要性**（新闻重量）的唯一定义——1–5，2026-12-09 用户纠正后重写。
 *
 * 用户的纠正（原话意思）：重要性是**这条新闻本身有多重、相关的人有多在意**，不能只用「对加密
 * 市场的影响」来衡量；它是**第一道闸**——先判「值不值得继续给申猴分析」，也决定「后续值不值得
 * 交给巳蛇这类角色去发帖」。市场影响是**另一个维度**，不参与这个分。
 *
 * 这就是为什么本文件里两个东西并列：`importance`（重量）与 `marketImpact`（市场影响）。
 * 过去把两者合成一个「强度 4 = 影响 BTC/ETH」，导致「某国重大政策」被判低、「小币暴涨」被判高，
 * 且读者看到的是同一列数字、两种含义。
 *
 * **热点线与新闻线共用这一份**（`products/market-intelligence/contracts/` 下），不许各写一份：
 * 两处各写一份，改一处另一处不动，就是「同一件事两个分数」。
 */

export type NewsImportance = 1 | 2 | 3 | 4 | 5

/** 五档判据：锚在**这件事有多重**，不是「对 BTC 的价格影响有多大」。 */
export const NEWS_IMPORTANCE_SCALE: Readonly<Record<NewsImportance, string>> = Object.freeze({
  1: '与加密无关，或纯背景科普：没有具体主体、没有可核对的动作',
  2: '单个小项目/小币种的常规消息：相关的人不多，行业层面无关',
  3: '一个板块或一家可辨认的机构出了事：关注这个板块的人该知道',
  4: '大机构/主权/头部交易所级别的事件，或金额与规模在绝对量上罕见：行业里多数人该知道',
  5: '改变格局：跨行业、破纪录、多年未见、系统性风险或重大政策落地'
})

/**
 * 判这一问时**看什么**（写进题面，也写进审阅口径）：
 * 主体地位、金额与规模的绝对量级、罕见程度、波及人数与范围、是否已被广泛讨论。
 * 讨论数只是参考，不是主判据——「新人宝典」讨论 2634 也是科普，判 1 是对的。
 */
export const NEWS_IMPORTANCE_CRITERIA: readonly string[] = Object.freeze([
  '涉及主体的地位：主权/头部交易所/大型机构 vs 小项目',
  '金额与规模的绝对量级（不是相对 BTC 的价格影响）',
  '罕见程度：首次、多年未见、破纪录',
  '波及人数与范围：一个项目 / 一个板块 / 整个行业 / 跨行业',
  '是否已被广泛讨论（参考项，不是主判据）'
])

/** 题面里必须写明的一句：不许拿「是否影响 BTC/ETH」当这一问的依据。 */
export const NEWS_IMPORTANCE_EXCLUSION = '不要用「是否影响 BTC/ETH 或主流资产」当这一问的依据——那是「市场影响」，是另一个维度，单独问。'

/**
 * 两道闸的刻度。数值是**刻度不是随手定的**：
 * - `interpretAt = 3`：3 档是「一个板块/一家可辨认的机构出了事」，这事值得一个人工解读；
 *   1–2 档是科普与小项目常规消息，解读出来的东西没有读者会拿去用，白花钱。
 * - `pushAt = 4`：到 4 档才是「行业里多数人该知道」，配上市场影响为「是」才推手机——
 *   手机是打扰渠道，只给「够重 + 确实动了一个市场」的组合。
 */
export const NEWS_IMPORTANCE_GATE = Object.freeze({
  /** 重要性 ≥ 此值才值得给申猴做解读。 */
  interpretAt: 3,
  /** 重要性 ≥ 此值**且**市场影响为「是」才推手机。 */
  pushAt: 4
})

/** 值不值得继续深解读：只认重要性，不看市场影响。 */
export function deservesInterpretation(importance: NewsImportance | undefined): boolean {
  return importance !== undefined && importance >= NEWS_IMPORTANCE_GATE.interpretAt
}

/** 该不该推手机：重要性够重**且**确实动了市场。 */
export function deservesPhonePush(importance: NewsImportance | undefined, marketImpact: boolean | undefined): boolean {
  return importance !== undefined && importance >= NEWS_IMPORTANCE_GATE.pushAt && marketImpact === true
}

/**
 * 后续十二生肖（巳蛇发帖等）读的也是**重要性**这个字段，不是市场影响——写在这里防以后再混：
 * 一个「议会通过某法案」的新闻可以重要性 5、市场影响「否」，它值得发帖讲，但不该按「影响 BTC」去筛。
 */
export const NEWS_IMPORTANCE_CONSUMERS_NOTE =
  '下游（申猴解读、巳蛇发帖等）读 importance；marketImpact 只用于推送与写「影响哪个市场」。'
