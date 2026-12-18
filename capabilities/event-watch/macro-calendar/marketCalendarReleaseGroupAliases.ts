/**
 * **同一场发布的分项归一个组**（用户 2026-12-09「关联成利率发布」，Chief 定「组内三行」）。
 *
 * FOMC 十二月会议在库里是「一场发布、三个分项、四个身份」：
 * - 03:00 政策声明（`evt.monetary-policy-statement`）＋ 源标题身份「美联储FOMC公布利率决议和经济预期摘要」
 *   ——同刻同事的两个身份，合成一行（主名用名表名，源标题进详情）；
 * - 03:00 联邦基金利率（`US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE`）——单独一行；
 * - 03:30 新闻发布会（`evt.monetary-policy-press-conference`）＋ 源标题身份「沃什召开货币政策新闻发布会」；
 * - 会期日 `US.FOMC.<日期>`（日期型、无时刻）也属于这一场。
 *
 * 这张表与 `marketCalendarReleaseGroupByMetricKey` 分开，是因为后者里的每个码都必须在运行时
 * 名称表里（守卫判据），而这里混着事件码、源标题与日期码形——它们是**显示层的组关系**，
 * 不是指标身份。判据只此一处：`releaseGroupOfEvent` 一个函数回答「这条属于哪一场发布」。
 */
export const fomcDecisionReleaseGroup = 'us-fomc-decision' as const

export const releaseGroupAliasPolicy = Object.freeze({
  /** 码 → 组。事件码与利率值都在这里；日期码形见 `fomcDatedCodePrefix`。 */
  byMetricKey: Object.freeze({
    'evt.monetary-policy-statement': fomcDecisionReleaseGroup,
    'evt.monetary-policy-press-conference': fomcDecisionReleaseGroup,
  } as Readonly<Record<string, string>>),
  /**
   * 利率值那一行按**码族前缀**认（`US.FEDERAL_FUNDS_BENCHMARK.`）：它是产品目录那套码，
   * 不该进运行时名称表（守卫判据），而这一行确实属于这一场发布；写前缀而不是逐码登记，
   * 测度变了（`.RATE` → 另一个）也不会漏。
   */
  byMetricPrefix: Object.freeze({
    'US.FEDERAL_FUNDS_BENCHMARK.': fomcDecisionReleaseGroup
  } as Readonly<Record<string, string>>),
  /** 官方 FOMC 的日期身份（`US.FOMC.2026-12-09`）：表里放不下逐个日期，按码形认。 */
  fomcDatedCodePrefix: 'US.FOMC.',
  /**
   * 源标题 → 组。这两条在源里**没有 indicator id**（实测 `indicator_id` 为空、映射表也没有），
   * 所以只能按源原文标题认；标题是源数据（逐字引用），不是我们编的词表。
   */
  bySourceTitle: Object.freeze({
    '美联储FOMC公布利率决议和经济预期摘要': fomcDecisionReleaseGroup,
    '美联储主席沃什召开货币政策新闻发布会': fomcDecisionReleaseGroup
  } as Readonly<Record<string, string>>),
  /** 组的主码：官网等「这场发布对应哪个码」的地方读它（政策声明 → 美联储货币政策页）。 */
  primaryCodeByGroup: Object.freeze({
    [fomcDecisionReleaseGroup]: 'evt.monetary-policy-statement'
  } as Readonly<Record<string, string>>),
  /** 组头（当日列表分组标题）；与 `mkDay` 的其他组标题同形。 */
  displayName: Object.freeze({
    [fomcDecisionReleaseGroup]: Object.freeze({ zh: '利率发布', en: 'Fed rate decision' })
  } as Readonly<Record<string, Readonly<{ zh: string; en: string }>>>)
})

export function releaseGroupOfMetricKey(metricKey: string | undefined): string | undefined {
  if (metricKey === undefined || metricKey === '') return undefined
  const direct = releaseGroupAliasPolicy.byMetricKey[metricKey]
  if (direct !== undefined) return direct
  for (const [prefix, group] of Object.entries(releaseGroupAliasPolicy.byMetricPrefix)) {
    if (metricKey.startsWith(prefix)) return group
  }
  return metricKey.startsWith(releaseGroupAliasPolicy.fomcDatedCodePrefix) ? fomcDecisionReleaseGroup : undefined
}

export function releaseGroupOfSourceTitle(title: string | undefined): string | undefined {
  if (title === undefined) return undefined
  return releaseGroupAliasPolicy.bySourceTitle[title.trim()]
}

/** 一条事件属于哪一场发布：先认码，认不出再认源标题（源身份行没有码）。 */
export function releaseGroupOfEvent(event: Readonly<{ eventNameKey?: string; title?: string }>): string | undefined {
  return releaseGroupOfMetricKey(event.eventNameKey) ?? releaseGroupOfSourceTitle(event.title)
}

export function releaseGroupPrimaryCode(group: string): string | undefined {
  return releaseGroupAliasPolicy.primaryCodeByGroup[group]
}

export function releaseGroupDisplayName(group: string, locale: 'zh' | 'en'): string | undefined {
  const names = releaseGroupAliasPolicy.displayName[group]
  return names === undefined ? undefined : names[locale]
}
