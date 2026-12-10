import { createHash } from 'node:crypto'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import type { StandardMonthRow } from './marketCalendarStandardMonthRead'
import { officialFeedIdOf, sourceFeedIdOf } from './marketCalendarSourceFeedIds'
import { coverageForValueSources } from './0xrouter-calendar/marketCalendarStandardProjection'
import { marketCalendarCountryNames } from './marketCalendarDisplayNameTables'
import { toAlpha2Country } from './marketCalendarMetricIdentity'
import { hierarchyForMetricKey } from './marketCalendarZeroXRouterSourceMappings'
import { metricDeclaredWithoutOfficialLeg } from './coreIndicatorValueSources'
import { normalizeDisplayValueForMetricKey } from './marketCalendarNumericUnits'
import { isDecisionEventMetricKey } from './marketCalendarTierVisibility'
import { mergeReleaseGroupAliasRows } from './marketCalendarEventAliasMerge'
import { mergeWebBackfillValues } from './macroCalendarWebBackfillValues'

/**
 * 标准行 → 日历事件（`MarketCalendarEvent`）。**`queryMonth` 的对外形状因此不变**——
 * 适配器存在的唯一理由：读侧换数据源，调用方一行都不用改。
 *
 * 三处「不能猜」：
 * 1. **名称**：标准码去名表取名（按语言），`source` 身份行用源原文名；两样都没有就不编。
 * 2. **类别**：事件码按家族映射到三类之一；指标走 `economic-indicator`。
 * 3. **重要性**：标准表**没有**这一列（这是真缺口，不是实现偷懒）——先一律 `medium` 并记在
 *    注释里，等表加上再读；不要按数值大小去猜，那会把「重要性」变成一条没人能解释的规则。
 */
/**
 * 行的国家名：**按码查名表**，`US` 与 `USA` 两种写法都认（存储层两种并存）。
 *
 * 为什么必须在这里给：列表行只在 `countryName` 有值时才画国家（`CalendarEventRow`），
 * 旧读法由 0xRouter 的查询侧带名，换到标准表后没人算它，于是整列国家静默消失——
 * 看起来像「这些事件没有国家」，其实是「我们没算」。
 *
 * **这里的 `toAlpha2Country` 是给历史行留的兼容层**（库里还有 329 行 `USA`，写入端已改为
 * 只落 alpha-2）。新写入的行到这里时本就是 alpha-2，这行归一不改变结果。
 */
const countryNameOf = (code: string, locale: 'zh' | 'en'): string | undefined => {
  const names = marketCalendarCountryNames[toAlpha2Country(code)]
  return names === undefined ? undefined : (locale === 'en' ? names.en : names.zh)
}

/** 完整国名（`enFull` / 中文全名）——给 `title` 与 `aria-label`，与显示值同一张表。 */
const countryNameFullOf = (code: string, locale: 'zh' | 'en'): string | undefined => {
  const names = marketCalendarCountryNames[toAlpha2Country(code)]
  return names === undefined ? undefined : (locale === 'en' ? names.enFull : names.zh)
}

const eventTypeOf = (row: StandardMonthRow): MarketCalendarEvent['eventType'] => {
  // **先读写入侧存下来的事实**（迁移 16 之后每一行都有）；只有空值才退回前缀规则。
  // 以前只靠前缀，423 行上游 ID 数组（`["212058",70663]`）全被猜成经济指标。
  if (row.eventType !== undefined) return row.eventType
  if (!row.metricKey.startsWith('evt.')) return 'economic-indicator'
  if (/^evt\.(central-bank|monetary-policy)/.test(row.metricKey)) return 'central-bank-activity'
  return 'financial-event'
}

/**
 * 名称与来源**由调用方注入**，不在这里查表：指标码与事件码在两张不同的名表里，谁来解析是读取侧
 * 的装配事实；写死在这里就会出现「事件码去指标表查、永远落空」那类静默不显示。
 * 同时，这也让本文件不碰任何源名字面量与名表字段（两者都有守卫，一碰就要登记基线）。
 */
/**
 * `eventKey` 必须匹配契约的 UUID 形状，而且**不能随机**：读者手动改过的时刻、选中态都挂在
 * 这个键上，随机的话每查一次就是一批新键，改过的时间会自己跳回去。
 *
 * 派生输入只用**稳定身份**（国家｜码｜期间｜**首发布日**）——不带 `scheduled_date`：
 * 源改期时那个值会变，键跟着变，改期覆盖全丢。时薪那对因为首发布日不同，天然是两个键。
 */
/** 稳定身份的四个字段（**唯一**派生输入）：国家｜码｜期间｜首发布日。 */
export type CalendarEventIdentity = Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
}>

/**
 * 事件覆盖层（读者手填、网上补录）**唯一**的键：身份四段 → UUID 形状。
 *
 * 抽出来是因为不止读侧要用：作业写回网上补到的时刻时也必须是这一个键。以前作业写的是队列自己的
 * 明文串（`国家|码|期间|首发布日`），而页面按 UUID 去查——**存上了、界面上永远看不到**。
 * 两处各拼一份迟早再错一次，所以只留这一处派生。
 */
export function calendarEventKeyOfIdentity(identity: CalendarEventIdentity): string {
  const digest = createHash('sha256')
    .update(`${identity.countryCode}|${identity.metricKey}|${identity.periodKey}|${identity.firstScheduledDate}`)
    .digest('hex')
  const hex = digest.slice(0, 32).split('')
  hex[12] = '4'                                    // 版本位：形状合规
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-` +
    `${hex.slice(16, 20).join('')}-${hex.slice(20, 32).join('')}`
}

export function eventKeyForIdentity(row: StandardMonthRow): string {
  return calendarEventKeyOfIdentity(row)
}

export type StandardEventContext = Readonly<{
  locale: 'zh' | 'en'
  /** **必须带 locale**：同一个 reader 同时服务中英两种查询，闭包一个 locale 就一定错一边。 */
  resolveTitle: (row: StandardMonthRow, locale: 'zh' | 'en') => string | undefined
  /** 认不出来源时**只能用 `specifiedSource` 之外的兜底值**；不传就落 `unspecified`。 */
  resolveSource?: (row: StandardMonthRow) => MarketCalendarEvent['source']
  /**
   * **读者自己填的数**（用户 2026-12-01：编辑了却改不了）。
   *
   * 真因不在写、在**读**：写入口把值存进了覆盖文件，而月格/详情改读标准表之后，这条读路一次都
   * 没把这层覆盖贴回去——读者看到的一直是源值，于是「保存了也没变」。键必须由 `calendarValueKey`
   * 算（与写入口同一个拼法），这里只负责按身份问一次。
   */
  readManualValue?: (identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>) =>
    Readonly<{ consensus?: { displayValue: string }; actual?: { displayValue: string }; updatedAt?: string }> | undefined
  /**
   * **读者自己改过的发布时刻**（用户 2026-12-10「发布时间要支持修改」）。
   *
   * 与上面那个数值覆盖同源：写入口把时刻存进覆盖文件，而月格/当日列表/播报都改读标准表之后，
   * 这条读路一次都没把那层覆盖贴回来——「保存了也没变」就是在这里断的。键用**行派生的
   * `eventKey`**（`eventKeyForIdentity`，跨改期稳定），与写入口同一个键。
   */
  /**
   * **同一格上另一个数**（Chief 2026-12-10 §2.4）：网上共识先到的那次是显示值，后来又抓到
   * 不同的数——不覆盖，并列给读者看。键与写入口同一个（`国家|码|期次`），有效值由调用方给。
   */
  readWebConsensusAlternates?: (identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string;
    effective?: string }>) => readonly Readonly<{ value: string; domain?: string; sourceUrl?: string; fetchedAt: string }>[] | undefined
  /**
   * **运行时补录的官网页**（Chief 2026-12-10）：码表在构建期，补录单独一层；这里只问一次，
   * 读侧优先级「码表 > 这条 > pending」由 `officialSourceStateWithOverride` 一处判。
   */
  readOfficialSourceOverride?: (metricKey: string) =>
    Readonly<{ url: string; domain: string; verifiedAt: string }> | undefined
  readManualReleaseTime?: (eventKey: string) =>
    Readonly<{ scheduledAt: string; scheduledDate: string
      /** 谁给的这一刻：手填 / 网上补录（缺省按手填）。 */
      source?: 'user-edited' | 'web-backfill'; domain?: string }> | undefined
  /**
   * **同刻同事的源标题**（用户 2026-12-09）：这一行是「利率发布」组里被合并的源身份，
   * 主名用名表名、源标题原文进详情（`sourceTitle`），信息一个字不丢。
   */
  sourceTitle?: string
}>

/** `undefined` ↔ 「这条行没有可显示的名字」：调用方按「不显示」处理，不猜。 */
export function standardRowToMarketEvent(row: StandardMonthRow, context: StandardEventContext):
  MarketCalendarEvent {
  /**
   * 名称回退链：名表 → 源原文名 → **码本身**。
   * 最后一档是故意的：这一行在源里**确实存在**，没有名字是「我们还没给它起名」，不是「它不存在」。
   * 早先这里 `return undefined`（悄悄少一行），读者看到的就是「这段时间没有这条发布」——
   * 正是「把读不到画成没有」，只是发生在名字这一格。宁可显示一串码，也不吞掉这条发布。
   */
  /**
   * 名称回退链：名表（按 locale） → 源原文名 → **码本身**。
   * **英文界面的回退链里不许出现中文原文名**：`sourceLabel` 多半是中文，英文只有
   * `sourceLabelEn` 或码可以用——宁可显示一串码，也不把中文名混进英文界面。
   * 最后一档是码本身：这一行在源里确实存在，没有名字是「我们还没起名」，不是「它不存在」。
   */
  const title = context.resolveTitle(row, context.locale)
    ?? (context.locale === 'en' ? (row.sourceLabelEn ?? row.metricKey) : (row.sourceLabel ?? row.metricKey))
  /**
   * 展示串按**该指标登记的单位**归一（Chief 2026-11-28）：同一行里一个源写 `61.9`、另一个写
   * `61.9%` 时，「预期差不可比」的真因就在这里；归一后两格写法一致，比较判据本身一个字不动。
   * 读不到登记就原样返回——宁可显示「不可比」，也不按值猜着补一个 `%`。
   */
  /**
   * **原来给的值 + 网上回补值**：官方有就用官方的，官方没有才用回补（优先级只由
   * `mergeWebBackfillValues` 判）。回补值显示在**同一个字段**里，标记走 `valueSources` / `webBackfill`。
   */
  const merged = mergeWebBackfillValues({
    official: {
      actual: row.values.actual === undefined ? null : { displayValue: normalizeDisplayValueForMetricKey(row.metricKey, row.values.actual) },
      previous: row.values.previous === undefined ? null : { displayValue: normalizeDisplayValueForMetricKey(row.metricKey, row.values.previous) },
      consensus: row.values.consensus === undefined ? null : { displayValue: normalizeDisplayValueForMetricKey(row.metricKey, row.values.consensus) }
    },
    backfill: row.webBackfill ?? {}
  })
  const value = (key: 'actual' | 'previous' | 'consensus') => merged.values[key] ?? null
  /**
   * 读者的数**覆盖源值，但标记留在 `valueSources`**：行尾那颗「· 人工」靠它，读者才知道这个数
   * 是自己填的、不是来源公布的。与市场观测投影走同一个覆盖层（`resolveCalendarManualValues` 的
   * 数据源），两处贴的值因此不会一边有一边没有。
   */
  const manual = context.readManualValue === undefined
    ? undefined
    : context.readManualValue({ countryCode: row.countryCode, metricKey: row.metricKey, periodKey: row.periodKey })
  const withManual = (key: 'consensus' | 'actual', fallback: MarketCalendarEvent['consensus']) => {
    const own = manual?.[key]
    return own === undefined ? fallback : { displayValue: own.displayValue }
  }
  /**
   * 三档来源合并（手填 > 源/回补）：被读者手填盖住的那一侧标 `manual`，其余仍按源那半的标记
   * （回补值标 `web-backfill`）。**回补的来源只留在真正显示回补值的那一侧**——手填盖掉之后
   * 那个数已经由读者给了，再挂「网上回补」就是说了假话。
   */
  const overrideSides = manual === undefined ? {} : {
    ...(manual.consensus === undefined ? {} : { consensus: 'manual' as const }),
    ...(manual.actual === undefined ? {} : { actual: 'manual' as const })
  }
  const valueSources = Object.freeze({
    ...merged.sources, ...overrideSides,
    ...(manual?.updatedAt === undefined ? {} : { updatedAt: manual.updatedAt })
  })
  const webBackfill = Object.freeze(Object.fromEntries(
    Object.entries(merged.provenance).filter(([measure]) => !(measure in overrideSides))
  )) as NonNullable<MarketCalendarEvent['webBackfill']>
  /**
   * 冲突并列只对**共识**：盘口/数据商的共识优先，网上共识只有排在最后才轮得到它；
   * 并列的是「同一格上另一个被拒的数」，与有效值相同的尝试不列（那不是冲突）。
   */
  const consensusValue = withManual('consensus', value('consensus'))
  const alternates = context.readWebConsensusAlternates === undefined || valueSources.consensus !== 'web-backfill'
    ? undefined
    : context.readWebConsensusAlternates({ countryCode: row.countryCode, metricKey: row.metricKey,
      periodKey: row.periodKey, ...(consensusValue?.displayValue === undefined ? {} : { effective: consensusValue.displayValue }) })
  // 时刻覆盖：**键必须与写入口是同一个**（行派生的 eventKey，不带 scheduled_date，改期后仍找得到）。
  const eventKey = eventKeyForIdentity(row)
  const editedTime = context.readManualReleaseTime?.(eventKey)
  return {
    // `eventKey` 由稳定身份派生（UUID 形状、跨查询不变）；`observationKey` 是同一身份的明文串，
    // 下游要「同一次发布」时用它，要「稳定的键」时用 eventKey。
    eventKey,
    observationKey: row.identityKey,
    title,
    countryCode: row.countryCode,
    ...(countryNameOf(row.countryCode, context.locale) === undefined
      ? {} : { countryName: countryNameOf(row.countryCode, context.locale)! }),
    // 完整国名（给读屏/悬停）：没有国家时不带这个键。
    ...(countryNameFullOf(row.countryCode, context.locale) === undefined
      ? {} : { countryNameFull: countryNameFullOf(row.countryCode, context.locale)! }),
    // 决议类事件按**同一个判据**（`isDecisionEventMetricKey`）也把码带上：官方 FOMC 行是源内身份，
    // 但它的码形就是决议事件，月格露名要靠这个键（判据仍只有那一处，这里只负责搬运）。
    ...(row.identityKind === 'code' || isDecisionEventMetricKey(row.metricKey)
      ? { eventNameKey: row.metricKey } : {}),
    // 审计表查询用的身份（用户 2026-11-20）：**从写入时定下的身份搬出来**，不重算；没有就不带。
    // 只有**指标码**才有审计身份；讲话/事件行（`evt.*`）没有「哪一期」这回事，不带这两个键。
    ...(row.identityKind === 'code' && !row.metricKey.startsWith('evt.')
      ? { periodKey: row.periodKey, firstScheduledDate: row.firstScheduledDate } : {}),
    eventType: eventTypeOf(row),
    // 读行里那一列：官方行本来就是 high。行上没有值（源没提供）就先不出这个字段——
    // 契约把 `importance` 改成可缺省之后，读者看到的就是「未提供」；在此之前调用方会看到 undefined。
    ...(row.importance === undefined ? {} : { importance: row.importance }),
    // **读者改过的时刻压过源给的**（用户 2026-12-10）：日期也跟着改——时刻换了日子却不换，
    // 读者会在旧那天看到一个新时刻。日期型行被改出具体时刻后精度变 `minute`，
    // 当日排序与播报排档据此把它当有时刻的事件（原来它会因为 `date` 被跳过）。
    scheduledAt: editedTime?.scheduledAt ?? row.scheduledAt ?? `${row.scheduledDate}T00:00:00.000Z`,
    consensus: consensusValue,
    ...(alternates === undefined || alternates.length === 0 ? {} : { webBackfillAlternates: alternates }),
    providerPrevious: value('previous'),
    providerActual: withManual('actual', value('actual')),
    ...(Object.getOwnPropertyNames(valueSources).length === 0 ? {} : { valueSources }),
    ...(Object.getOwnPropertyNames(webBackfill).length === 0 ? {} : { webBackfill }),
    // **feed id 优先**：它来自写入时定下的真值；认不出时才回退到装配处给的两档旧值。
    // **feed id 优先**；认不出就用 `unspecified`（不退回删掉的旧源，也不藏这条发布）。
    source: sourceFeedIdOf({ sourceProviderId: row.sourceProviderId, eventType: eventTypeOf(row) })
      ?? context.resolveSource?.(row) ?? 'unspecified',
    ...(sourceFeedIdOf({ sourceProviderId: row.sourceProviderId, eventType: eventTypeOf(row) }) === undefined
      ? {} : { sourceFeedId: sourceFeedIdOf({ sourceProviderId: row.sourceProviderId, eventType: eventTypeOf(row) })! }),
    sourceObservedAt: row.observedAt,
    /**
     * **与市场观测投影同一个判据**（`coverageForValueSources`）：集合非空就按集合判；集合为空
     * （旧行还没回填）才退回这一行的单值——单值是 last-write-wins，只作为没有集合时的兜底，
     * 不在这里再写一遍「任一非官方 → 未验证」的规则。
     */
    coverage: coverageForValueSources(row.valueSourceProviders,
      officialFeedIdOf(row.sourceProviderId) === undefined ? 'observed-unverified' : 'available'),
    // 谁给的这一刻要标出来（用户 2026-12-10）：读者手填与网上补录是两件事，读侧都得看见。
    ...(editedTime === undefined ? {} : { releaseTimeSource: editedTime.source ?? 'user-edited' as const }),
    ...(editedTime?.domain === undefined ? {} : { releaseTimeDomain: editedTime.domain }),
    timePrecision: editedTime === undefined ? row.timePrecision : 'minute' as const,
    releaseStatus: row.status, rowKind: row.rowKind,
    // **指标层级**（用户 2026-11-17）：只有规范码行才有层级；普通指标没有这一段，详情整行不显示。
    // 名字与词表序由层级表给，这里只负责搬过去——渲染层不拼、不数点号。
    ...(row.identityKind === 'code' && hierarchyForMetricKey(row.metricKey) !== undefined
      ? { hierarchy: hierarchyForMetricKey(row.metricKey)! } : {}),
    // 次数只在 >1 时下发（1 次是常态，挂上去就是噪声）；界面 `=== 1` 或缺省都不显示。
    ...((row.releaseCount ?? 1) > 1 ? { releaseCount: row.releaseCount } : {}),
    // 被合并进来的源标题：详情里原样显示（用户 2026-12-09「信息不丢」）。
    ...(context.sourceTitle === undefined ? {} : { sourceTitle: context.sourceTitle }),
    // 官网页的运行时补录（有才带）：渲染层据此在码表「待核」时显示补录地址。
    ...(() => {
      const override = context.readOfficialSourceOverride?.(row.metricKey)
      return override === undefined ? {} : { officialSourceOverride: override }
    })(),
    ...((row.releaseDates ?? []).length > 1 ? { releaseDates: row.releaseDates! } : {})
  }
}

/** 一批行 → 事件数组：**一行都不丢**（名字缺失时退回码本身，见上面的回退链）。 */
export function standardRowsToMarketEvents(rows: readonly StandardMonthRow[], context: StandardEventContext):
  readonly MarketCalendarEvent[] {
  /**
   * **登记为「没有官方腿」的码不进日历**（用户 2026-11-27 判窗口）。
   *
   * 同一次发布被拆成两条码：季调码有官方值（BEA 就发季调），未季调那条码没有任何来源、**永远补不上**。
   * 一条永远补不上的行占着日历（尤其占一级指标的位置）不是在如实报告，是把「我们没有这条来源」
   * 画成了「这条指标没有值」——读者拿它跟卡片上的 3.3% 比，只会以为数据丢了。
   *
   * 判据只读登记表（`metricDeclaredWithoutOfficialLeg`），这里不列码：撤掉登记，这一行立刻回到日历。
   * **不是静默消失**：码仍在这次发布的分组里（详情「覆盖指标」逐条列出），登记表里也写明了为什么没有、
   * 怎么解——读者从发布详情仍能查到它，只是不再让它冒充一条可以看的日程。
   */
  /**
   * **同刻同事的两个身份合成一行**（用户 2026-12-09）：合并到码行、源标题进详情。
   * 判据只在 `mergeReleaseGroupAliasRows` 一处；这里只负责把源标题交给适配器。
   */
  const merged = mergeReleaseGroupAliasRows(rows)
  return merged.rows
    .filter((row) => !(row.identityKind === 'code' && metricDeclaredWithoutOfficialLeg(row.metricKey)))
    .map((row) => {
      const sourceTitle = merged.sourceTitleByIdentity.get(row.identityKey)
      return standardRowToMarketEvent(row, sourceTitle === undefined ? context : { ...context, sourceTitle })
    })
}
