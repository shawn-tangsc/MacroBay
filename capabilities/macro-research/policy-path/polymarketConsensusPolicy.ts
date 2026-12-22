/**
 * 盘口共识的概念→模板/换算档位表（从产品 macro-calendar/polymarketConsensus.ts 拆出，本体随
 * `macro-research` 的 `metricCatalog` 与盘口读层共用）。
 */
export const polymarketConsensusPolicy = Object.freeze({
  eventsEndpoint: 'https://gamma-api.polymarket.com/events',
  /**
   * **概念** → slug 模板：按模板拼出这一期的 slug 直接 `?slug=` 查，不走搜索。
   * 搜索结果的顺序与期间无关，按标题匹配会漏场（非农那一场标题甚至不带年份）。
   * `{month}` 是英文全拼小写、`{year}` 四位年份。
   *
   * 按**概念**建表（M4），不按码：季调/未季调是同一个市场，模板只取决于「这是哪个指标」。
   * 按码建的时候，换一次口径就得回来搬一行——漏了就是「市场开着、我们没去查」，卡上却写「盘未开」，
   * 今晚那个 PCE 故障就是这么来的。
   */
  slugTemplateByConcept: Object.freeze({
    'US.CPI.YOY': '{month}-inflation-us-annual',
    'US.CORE_CPI.YOY': 'core-cpi-yoy-{month}-{year}',
    'US.CORE_PCE.YOY': 'core-pce-yoy-{month}-{year}',
    'US.NONFARM.CHANGE': 'how-many-jobs-added-in-{month}-{year}'
  } as const),
  /**
   * 档位标签是「100k to 125k」这种**绝对人数**，而卡片的口径是千（`+165K`）。
   * 换算只在这里做一次，别让读出来的数带着绝对人数流进渲染层。同样按概念建。
   */
  valueDivisorByConcept: Object.freeze({
    'US.NONFARM.CHANGE': 1000
  } as const)
} as const)
