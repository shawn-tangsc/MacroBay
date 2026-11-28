import { Calendar } from 'lucide-react'

import { dailyBriefingPolicy, editionNewsTitle, editionNewsTitleIsOriginal, type BriefingConclusionSynthesis, type DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { formatBriefingValue } from '../../../contracts/dailyBriefingFormat'
import { changeLedRowCopy, formatRowChange } from '../../../contracts/dailyBriefingMarkdown'
import type { DailyBriefingText } from './dailyBriefingText'
import { localizedDirectionTerm } from './analysisConclusionDirectionPolicy'
import { briefingDataGroups } from '../../../contracts/dailyBriefingDataGroups'
import { briefingSessionParts } from '../../../contracts/dailyBriefingSession'
import { withWindowHours } from './dailyBriefingWindowText'
import { shortenEventTitle } from './dailyBriefingEventTitle'
import { fallbackLabel, keyMeta, policyOutcomeLabel, rowLabel, toneFor } from './briefingPosterRowCopy'
import { formatShellTimeZoneLabel } from '@platform/ui/time/shellTimeFormat'
import { editorialNotice } from './dailyBriefingEditorialNotice'
import { briefingMacroValueLabel } from '../../../contracts/dailyBriefingMacroValueText'
import { BriefingDataArea } from './BriefingDataArea'
import { paymentDirectionFor, type changeArrowWords as ChangeArrows, type fearGreedBucketWords as FearGreedBuckets, type paymentDirectionWords as PayDirectionWords, type policyGaugeWords } from './dailyBriefingPaymentDirections'

/**
 * The image edition. It deliberately drops the app chrome and the rail: a reader posts one page,
 * so the type is larger, the hierarchy is editorial, and the background is paper rather than the
 * product's dark working surface.
 */
export function DailyBriefingShareCard({ document: doc, text: baseText, locale, eventTitles, readOnly = false, completenessNote, paymentDirectionsCompact, policyWords, changeArrows, fearGreedBuckets, formatTime, timeZone, resolveProductText }: Readonly<{
  document: DailyBriefingDocument
  /** Already produced by the one place that decides completeness; the card only renders it. */
  completenessNote?: string
  text: DailyBriefingText
  locale: 'zh-CN' | 'en-US'
  eventTitles?: Record<string, string>
  /** The funding-direction words, owned by the positioning copy; passed in, never copied here. */
  paymentDirectionsCompact: PayDirectionWords
  /** The dial's hold/rest words, owned by the policy copy; passed in for the same reason. */
  policyWords: policyGaugeWords
  /** The ↑/↓ glyphs, owned by the positioning copy. */
  changeArrows: ChangeArrows
  /** The fear-and-greed band words; the band is derived from the score, never stored. */
  fearGreedBuckets: FearGreedBuckets
  readOnly?: boolean
  formatTime: (value: string, precision?: 'minute' | 'second') => string
  /** 读者时区：空态那句要印「截至 08:00（GMT+8）」，时刻与时区必须来自同一处。 */
  timeZone?: string
  /** ⓘ 的文案解析器：海报里的说明浮层与页面其它 ⓘ 走同一个解析入口，不在这里另拼一句话。 */
  resolveProductText: (key: string) => string
}>): React.ReactElement {
  const text = withWindowHours(baseText, doc.edition.windowHours ?? 24)
  // The same rows the copied text prints, unmodified: one function, two exports, no second opinion.
  // A stale row is marked stale on the row itself; dropping it here made the PNG and the copied text
  // disagree about the same edition (the image lost rows the text still had).
  const groups = briefingDataGroups(doc)
  const rows = [...groups.price, ...groups.readings, ...groups.funds]
  const must = rows.filter((row) => row.importance.tier === 'must')
  const chosen = must.length > 0 ? must : rows.filter((row) => row.importance.tier === 'support')
  const support = rows.filter((row) => row.importance.tier === 'support')
  const conclusion = doc.conclusion
  // 按**发生时间倒序**（用户 2026-11-06）：最新在上，同刻按 id/eventKey 稳定兜底，保证每次渲染一致。
  // 只排渲染这一层：文档里的顺序不动（分析判定的次序另有用途）。
  const newestFirst = <T extends Readonly<{ at: string; id: string }>>(items: readonly T[]): readonly T[] =>
    [...items].sort((left, right) => right.at.localeCompare(left.at) || left.id.localeCompare(right.id))
  const visibleNews = newestFirst(doc.news.items
    .filter((item) => item.visibility !== 'hidden')
    .map((item) => ({ item, at: item.publishedAt, id: item.itemId }))).map((entry) => entry.item)
  const visibleMacro = newestFirst(doc.news.macro
    .filter((item) => item.visibility !== 'hidden')
    .map((item) => ({ item, at: item.scheduledAt, id: item.eventKey }))).map((entry) => entry.item)
  /* 这一屏不写「共几条 / 另有 N 条 / 无法判定 / 一级指标排期」（用户 2026-11-15 要求还原 11-05 版）：
     空窗、判不了重要性、**读不到**三种都**整块不显示**——「不把筛没了说成没有」靠不显示兑现，
     不靠一句解释（用户 2026-11-16：那句「没有宏观发布」不进正文，信息只留「数据缺口与限制」）。 */
  const hasNews = visibleNews.length > 0 || visibleMacro.length > 0
  const hasData = chosen.length > 0
  // What the forecast stands on: the synthesis's own premises and falsifiers, plus the one line that
  // says whether the earlier read held. The audit-only detail also carries the forward view, the
  // catalysts and the overturn threshold; they are rendered under the conclusion, not repeated here.
  const synthesis = conclusion?.synthesisDetail
  const standing = conclusion && synthesis ? basisStanding(synthesis, text) : undefined
  const regimeMarker = synthesis ? regimeChangeMarker(synthesis.regimeChange) : undefined
  const hasBasis = Boolean(conclusion && (conclusion.conditions.length > 0 || conclusion.counterEvidence.length > 0 || standing))
  const keyIds = ['btc', 'eth', 'stablecoin', 'etf-btc'] as const
  const keyRows = keyIds.flatMap((id) => {
    const row = chosen.find((candidate) => candidate.id === id)
    return row && row.value !== null ? [row] : []
  })
  const keySet = new Set(keyRows.map((row) => row.id))
  const reference = rows.filter((row) => row.importance.tier === 'reference')
  const metricRows = [...chosen.filter((row) => !keySet.has(row.id)), ...support, ...reference]
  const footnotes = groupCitations(doc.citations, text)
  const focusEvent = doc.next.focus ?? doc.next.items[0]
  const otherEvents = doc.next.items.filter((item) => item.eventKey !== focusEvent?.eventKey)
  const newsCounts = doc.data.sentiment.news.counts
  const newsTotal = doc.data.sentiment.news.itemCount ?? 0
  // `符合预期` is the baseline, not a third scenario: only the two surprises get a card, and the
  // baseline survives at most as one small footnote when it carries an actionable implication.
  const focusWatch = orderWatch(focusEvent?.watch ?? [], text)
  const watchScenarios = focusWatch.filter((entry) => entry.kind === 'lower' || entry.kind === 'higher')
  const watchBaseline = focusWatch.find((entry) => entry.kind === 'inline' && entry.implication.trim().length > 0)
  // 元信息两段、各带时区（`A0.10`）：统计截止是这一版**统计到哪一刻**，读取时刻是**我们什么时候
  // 读的库**。两者不再是同一个瞬间，合并成一句就会让人以为数据只到读取那一刻。
  const zone = timeZone === undefined ? '' : ` ${formatShellTimeZoneLabel(timeZone)}`
  const metaCutoff = text.metaCutoff
    .replace('{time}', formatTime(doc.edition.periodTime ?? doc.edition.windowEnd, 'minute'))
    .replace('{zone}', zone.trim())
  return <article className="mi-brief-poster">
    <header className="mi-brief-poster__head">
      <div>
        <p className="mi-brief-poster__kicker">MI · DAILY BRIEF</p>
        <h1>{text.title}</h1>
        <p className="mi-brief-poster__meta" data-edition-meta="true">
          {/* 用户 2026-11-06：简报里**不显示具体生成时刻**——「本版读取 …」整段撤掉（正文/导出/复制
              三处同源，一起没了）。`readAt` 仍然写在文档里，排查要用，只是不上版面。 */}
          {doc.edition.date} · <span data-meta-cutoff="true">{metaCutoff}</span>
          {/* 用户 2026-11-06：「本版为补跑生成」也从简报里去掉——正文/导出/复制同源一起消失。
              `isBackfill` 仍写在文档里（排查要用），只是不上版面。 */}
        </p>
        {/* The exported image carries this only when the edition is short; a complete edition says nothing. */}
        {completenessNote ? <p className="mi-brief-poster__completeness" data-completeness-note="true">{completenessNote}</p> : null}
      </div>
      <div className="mi-brief-poster__head-side">
        {readOnly ? <span className="mi-brief-poster__readonly">{text.history.readOnly}</span> : null}
        {/* The masthead used to carry "3 items" here. The body lists those items one by one, so the
            number said the same thing twice and never named what it counted. */}
      </div>
    </header>
    {/* 今天开不开市（schema 18，用户 2026-11-28）：报头粗线之下、日期行之后、「较上一期」之上，
        只写一次。三种日型各一句；名字是源给的英文原名，不翻译；半日市的收盘时刻带「美东时间」
        明标签印出，**不经读者时区换算**——那是交易所时区的事实，换算过就会被读成别的钟点。 */}
    {doc.session ? <p className="mi-brief-poster__session" data-briefing-session={doc.session.dayType}>
      <Calendar className="mi-brief-poster__session-icon" size={16} aria-hidden="true" />
      {/* 名字单独成槽、次一档小字（界面设计 2026-11-28）：和主句同号同重，读者会把「休市」和
          「Thanksgiving Day」读成两个同等重要的词。三段由 `briefingSessionParts` 给，文字出口
          拼成一行，这里只按样式分开渲染——**判断只有一处**。 */}
      <span>{(() => {
        const parts = briefingSessionParts(doc.session, text.session)
        return <>
          {parts.before}
          {/* 名字与它的括号一起降档（界面设计 2026-11-28）：中文周末状态只有两个字，
              不带括号时靠一个空格断句读不通（「今日美股休市 周末」）。带括号之后海报与
              复制文本/推送逐字相同——这一处以前是两种写法，理由是「版式区分」，现在作废。 */}
          {parts.name === undefined ? null : <small className="mi-brief-poster__session-name" data-briefing-session-name="true">{text.session.namePart.replace('{name}', parts.name)}</small>}
          {parts.after === '' ? null : ` · ${parts.after}`}
        </>
      })()}</span>
    </p> : null}
    {/* 没有 AI 解读的那一期：屏幕、导出图、复制文本三处说同一句（r17）。海报就是导出的那张图，
        所以这句话写在这里，导出自动带上。 */}
    {editorialNotice(doc.provenance.editorialFailure, text) ? <p className="mi-brief-poster__ai-notice" data-editorial-notice={editorialNotice(doc.provenance.editorialFailure, text)!.case}>{editorialNotice(doc.provenance.editorialFailure, text)!.sentence}</p> : null}
    {doc.comparison ? <p className="mi-brief-poster__comparison">{comparisonText(doc, text, locale)}</p> : null}
    {doc.lede.text ? <p className="mi-brief-poster__lede">{doc.lede.text}</p> : null}

    {hasNews ? <section className="mi-brief-poster__news-section">
      {visibleNews.length > 0 ? <h2>{text.sections.news}</h2> : null}
      {visibleNews.map((item) => <div className="mi-brief-poster__news" key={item.itemId}>
        <span data-polarity={item.polarity}>{clockWithZone(item.publishedAt, formatTime)}</span>
        <div>
          <p>{editionNewsTitle(item, doc.edition.locale)}{editionNewsTitleIsOriginal(item, doc.edition.locale) ? <span className="mi-brief-poster__news-original">{text.newsOriginal}</span> : null}{item.why ? <span className="mi-brief-poster__news-focus">{text.newsFocus}</span> : null}</p>
          {item.why ? <small>{item.why}</small> : null}
        </div>
        <span className="mi-brief-poster__news-source">{item.sourceName}</span>
      </div>)}
      {visibleMacro.length > 0 ? <h3 className="mi-brief-poster__macro-head">{text.sections.macro}</h3> : null}
      {/* 无解析的行**结构上**就是一段（`02` v2.133 B 案）：根节点标 `data-macro-parse`，
          `absent` 的行里根本不生成解析容器（不是隐藏、不是留空），用例靠选择器区分，不靠肉眼。 */}
      {visibleMacro.map((item) => <div className="mi-brief-poster__macro" key={item.eventKey} data-macro-parse={item.why ? 'present' : 'absent'}>
        <span data-polarity="macro">{releaseStamp(item, item.scheduledAt, text.macro.timeNotPublished, formatTime, 'poster')}</span>
        <div>
          <p>{macroCountry(item, text) ? `${macroCountry(item, text)} · ` : ''}{eventTitles && item.titleKey ? eventTitles[item.titleKey] ?? item.title : item.title}{item.lifecycleState === 'cancelled' ? <span className="mi-brief-poster__macro-cancelled">{text.macro.cancelled}</span> : null}</p>
          {/* 没有实际值就**整格不渲染**（用户 2026-11-06）：不占位、不写破折号、不写「未拿到」——
              正文里出现"没数据/没拿到"会让读者觉得这张简报不可信。事件本身照旧显示（时刻、国家、名称）。 */}
          {(() => {
            const value = briefingMacroValueLabel({ actual: text.macro.actual, webValue: text.macroWebValue }, item)
            if (value === undefined) return null
            return <small>{value}{item.surprise.direction !== 'consensus-unavailable' ? ` · ${text.macro.surprise[item.surprise.direction]}` : ''}{item.consensus ? ` · ${text.macro.consensus} ${item.consensus}` : ''}{item.previous ? ` · ${text.macro.previous} ${item.previous}` : ''}</small>
          })()}
          {/* 11-05 那一版就有这句解读（用户 2026-11-15 要求还原）：指标行写「为什么重要」。 */}
          {item.why ? <small className="mi-brief-poster__news-reason">{item.why}</small> : null}
        </div>
      </div>)}
      {/* 不再有"共 N 条（另 M 条未列出）"（用户 2026-11-06）：AI 判定有用的全部显示，
          所以这句话在正文与导出里都不该存在——它描述的截断已经不存在了。 */}

    </section> : null}

    {hasData ? <section className="mi-brief-poster__data-section">
      <h2>{text.sections.data}</h2>
      {/* 必须显示的读数超过阈值：全部照印，另外说一句"今天信息较多"——不许为了版面删行。 */}
      {must.length > dailyBriefingPolicy.denseDayMustRows ? <p className="mi-brief-poster__dense-day">{text.denseDay}</p> : null}
      <BriefingDataArea groups={groups} text={text} locale={locale} formatTime={formatTime} paymentDirectionsCompact={paymentDirectionsCompact} policyWords={policyWords} changeArrows={changeArrows} fearGreedBuckets={fearGreedBuckets} resolveProductText={resolveProductText} />
    </section> : null}

    {newsTotal > 0 ? <p className="mi-brief-poster__news-summary">{text.visuals.news} · {text.newsCount.replace('{count}', String(newsTotal))}{text.labelSeparator}{text.polarity.bearish} {newsCounts?.bearish ?? 0} · {text.polarity.bullish} {newsCounts?.bullish ?? 0} · {text.polarity.mixed} {newsCounts?.mixed ?? 0} · {text.polarity.neutral} {newsCounts?.neutral ?? 0}</p> : null}

    {conclusion ? <section className="mi-brief-poster__conclusion">
      <h2>{text.sections.conclusion}</h2>
        <p className="mi-brief-poster__summary"><span className="mi-brief-poster__direction" data-direction={conclusion.direction}>{localizedDirectionTerm(conclusion.direction, locale)}</span>{regimeMarker ? <><span className="mi-brief-poster__regime" data-regime-change="true">{text.conclusion.regimeChanged}</span><span>{text.labelSeparator}{regimeMarker.title}</span></> : null}{conclusion.summary}</p>
        {conclusion.translation ? <p className="mi-brief-poster__translation">{text.translated} · {conclusion.translation}</p> : null}
        {synthesis ? <div className="mi-brief-poster__forward">
          <p className="mi-brief-poster__outlook"><span className="mi-brief-poster__forward-label">{text.conclusion.outlook}</span>{synthesis.outlook}</p>
          {synthesis.watch.length > 0 ? <div className="mi-brief-poster__watch">
            <span className="mi-brief-poster__forward-label">{text.conclusion.watch}</span>
            <ul>{synthesis.watch.map((entry) => <li key={entry}>{entry}</li>)}</ul>
          </div> : null}
          <p className="mi-brief-poster__overturn"><span className="mi-brief-poster__forward-label">{text.conclusion.whatWouldChange}</span>{synthesis.whatWouldChange}</p>
        </div> : null}
        {conclusion.invalidations[0] ? <p className="mi-brief-poster__invalidate">{text.conclusion.invalidation}{text.labelSeparator}{conclusion.invalidations[0].text}</p> : null}
    </section> : null}

    {hasBasis && conclusion ? <section className="mi-brief-poster__basis">
      <h2>{text.sections.basis}</h2>
      {standing ? <p className="mi-brief-poster__standing" data-standing={standing.kind}><b>{standing.label}</b>{text.labelSeparator}{standing.text}</p> : null}
      <div className="mi-brief-poster__basis-grid">
        {conclusion.conditions.length > 0 ? <div className="mi-brief-poster__basis-card cond"><h3>{text.conclusion.conditions}</h3><p>{conclusion.conditions.join(' · ')}</p></div> : null}
        {conclusion.counterEvidence.length > 0 ? <div className="mi-brief-poster__basis-card counter"><h3>{text.conclusion.counter}</h3><p>{conclusion.counterEvidence.map((claim) => `${claim.statement}${claim.citations.length ? ` [${claim.citations.join('][')}]` : ''}`).join(' · ')}</p></div> : null}
      </div>
    </section> : null}

    {/* R44：整周有事件、却一条已分级的都没有时，这一栏**有话说**（句子取签字文案）；
        零事件与「确实没有高影响」两种空态仍然整块不渲染（用户 2026-11-15）。 */}
    {doc.next.items.length > 0 || doc.next.focus || doc.next.note === 'next-7d-importance-unknown' ? <section className="mi-brief-poster__next">
      <div className="mi-brief-poster__next-head">
        <h2>{text.sections.next}</h2>
        {doc.next.items.length + (doc.next.focus ? 1 : 0) > 0
          ? <span>{text.next.count.replace('{count}', String(doc.next.items.length + (doc.next.focus ? 1 : 0)))}</span>
          : null}
      </div>
      {doc.next.note === 'next-7d-importance-unknown' ? <p>{text.nextImportanceUnknown.sentence}</p> : null}
      {focusEvent ? <div className="mi-brief-poster__next-focus">
        <div className="mi-brief-poster__next-focus-head">
          <span className="mi-brief-poster__next-tag">{text.next.focus}</span>
          <time>{releaseStamp(focusEvent, focusEvent.at, text.macro.timeNotPublished, formatTime, 'next')}</time>
        </div>
        <h3>{nextTitle(focusEvent, eventTitles, locale)}</h3>
        <p className="mi-brief-poster__next-meta">{nextMeta(focusEvent, text)}</p>
        {focusEvent.why ? <p className="mi-brief-poster__next-why"><b>{text.next.why}</b> {focusEvent.why}</p> : null}
        {watchScenarios.length > 0 || watchBaseline ? <div className="mi-brief-poster__next-watch-block">
          {watchScenarios.length > 0 ? <div className="mi-brief-poster__next-watch-grid" data-watch-count={watchScenarios.length}>
            {watchScenarios.map((entry) => <div className="mi-brief-poster__next-watch" data-watch-kind={entry.kind} key={entry.key}>
              <span>{entry.label}</span><b>{entry.implication}</b>
            </div>)}
          </div> : null}
          {watchBaseline ? <p className="mi-brief-poster__next-watch-baseline" data-watch-baseline="true">
            {text.next.watchInline}{text.labelSeparator}{watchBaseline.implication}
          </p> : null}
        </div> : null}
        <small className="mi-brief-poster__next-soon">{text.next.soon.replace('{days}', String(daysUntil(focusEvent.at, doc.edition.windowEnd)))}</small>
      </div> : null}
      {otherEvents.length > 0 ? <div className="mi-brief-poster__next-rows">
        {otherEvents.map((item) => <div className="mi-brief-poster__next-row" key={item.eventKey}>
          <time>{releaseStamp(item, item.at, text.macro.timeNotPublished, formatTime, 'next')}</time>
          <div>
            <b>{nextCountry(item, text) ? `${nextCountry(item, text)} · ` : ''}{nextTitle(item, eventTitles, locale)}</b>
            {item.importance === undefined
              ? null
              : <span className="mi-brief-poster__next-pill">{text.next.importance[item.importance]}</span>}
          </div>
          <span>{[item.consensus ? `${text.next.expected} ${item.consensus}` : '', item.previous ? `${text.next.previous} ${item.previous}` : ''].filter(Boolean).join(' · ')}</span>
        </div>)}
      </div> : null}
    </section> : null}


    {footnotes.length > 0 ? <div className="mi-brief-poster__footnotes">
      {footnotes.map((entry) => <span key={entry.key}>
        <b>{entry.indexes.map((index) => `[${index}]`).join('')}</b>{entry.statement ? `${entry.statement} · ` : ''}{entry.source}{entry.observedAt ? ` · ${formatTime(entry.observedAt, 'minute')}` : ''}
      </span>)}
    </div> : null}

    <footer className="mi-brief-poster__foot">
      <span>{text.citations}</span>
      <span>MI · DAILY BRIEF · {formatTime(doc.provenance.readAt, 'minute')}</span>
    </footer>
  </article>
}

function nextTitle(item: DailyBriefingDocument['next']['items'][number], eventTitles: Record<string, string> | undefined, locale: 'zh-CN' | 'en-US'): string {
  const raw = eventTitles && item.titleKey ? eventTitles[item.titleKey] ?? item.title : item.title
  return shortenEventTitle(raw, locale)
}

function nextTime(value: string, formatTime: (value: string, precision?: 'minute' | 'second') => string): string {
  const [date, time, ...zone] = formatTime(value, 'minute').split(' ')
  return [date.slice(5), time, ...zone].filter(Boolean).join(' ')
}

/**
 * 发布时刻那一格（宏观栏与「接下来」共用）。
 *
 * 来源公布了时刻就画时刻；只公布了日期（`MI-1-R39` §4）就画**日期 + 那一个词**（与日历详情同一句，
 * 由 `text.macro.timeNotPublished` 给）。`scheduledAt` / `at` 只是排序位，任何情况下都不许被印成时刻——
 * 惯例推算的时刻不是来源公布的时刻。
 */
function releaseStamp(
  item: Readonly<{ releaseTimeNotPublished?: true; releaseDate?: string }>,
  at: string,
  word: string,
  formatTime: (value: string, precision?: 'minute' | 'second') => string,
  shape: 'poster' | 'next'
): React.ReactNode {
  if (!item.releaseTimeNotPublished || !item.releaseDate) {
    return shape === 'poster' ? macroTime(at, formatTime) : nextTime(at, formatTime)
  }
  const date = shape === 'poster' ? item.releaseDate : item.releaseDate.slice(5)
  return shape === 'poster' ? <>{date}<br />{word}</> : `${date} ${word}`
}

function comparisonText(doc: DailyBriefingDocument, text: DailyBriefingText, locale: 'zh-CN' | 'en-US'): string {
  const comparison = doc.comparison
  if (!comparison) return ''
  const parts = [comparison.directionChanged
    ? text.comparison.directionChanged.replace('{from}', localizedDirectionTerm(comparison.previousDirection ?? doc.conclusion?.direction ?? 'undecided', locale)).replace('{to}', localizedDirectionTerm(doc.conclusion?.direction ?? 'undecided', locale))
    : text.comparison.sameDirection]
  if (comparison.fundingBtcDelta !== undefined) parts.push(text.comparison.funding.replace('{value}', `${comparison.fundingBtcDelta >= 0 ? '+' : ''}${comparison.fundingBtcDelta.toFixed(4)}pp`))
  if (comparison.stablecoinDelta !== undefined) parts.push(text.comparison.stablecoin.replace('{value}', formatBriefingValue({ number: comparison.stablecoinDelta, format: 'flow-usd' }, '—', locale)))
  if (comparison.etfBtcDelta !== undefined) parts.push(text.comparison.etf.replace('{value}', formatBriefingValue({ number: comparison.etfBtcDelta, format: 'flow-usd' }, '—', locale)))
  if (comparison.newMacroEvents) parts.push(text.comparison.newMacro.replace('{count}', String(comparison.newMacroEvents)))
  return `${text.comparison.label} · ${parts.join(' · ')}`
}

function macroCountry(item: DailyBriefingDocument['news']['macro'][number], text: DailyBriefingText): string {
  const code = item.countryCode ?? ''
  return (text.countries as Record<string, string>)[code] ?? item.countryName ?? ''
}

function nextCountry(item: DailyBriefingDocument['next']['items'][number], text: DailyBriefingText): string {
  const code = item.countryCode
  const label = code ? text.countries[code as keyof DailyBriefingText['countries']] : undefined
  if (label) return label
  if (item.countryName && item.countryName !== code) return item.countryName
  return code ?? ''
}

function daysUntil(at: string, from: string): number {
  const diff = Date.parse(at) - Date.parse(from)
  return Number.isFinite(diff) ? Math.max(0, Math.floor(diff / 86_400_000)) : 0
}




export const SOURCE_LABELS: Readonly<Record<string, string>> = {
  'defillama-stablecoins': 'DefiLlama Stablecoins',
  'binance-futures-positioning': 'Binance Futures',
  'cryptoetf-etf-flows': 'CryptoETF',
  'alternative-fear-greed': 'Alternative.me',
  'coindesk-rss': 'CoinDesk RSS'
}

type Citation = DailyBriefingDocument['citations'][number]

function groupCitations(citations: readonly Citation[], text: DailyBriefingText): readonly Readonly<{ key: string; indexes: readonly number[]; statement?: string; source: string; observedAt?: string }>[] {
  const groups = new Map<string, { indexes: number[]; statement?: string; source: string; observedAt?: string }>()
  for (const entry of citations) {
    const statement = entry.statement ? entry.statement.length > 80 ? `${entry.statement.slice(0, 80)}…` : entry.statement : undefined
    const source = citationSource(entry, text)
    const key = `${statement ?? ''}|${source}|${entry.observedAt ?? ''}`
    const group = groups.get(key) ?? { indexes: [], ...(statement ? { statement } : {}), source, ...(entry.observedAt ? { observedAt: entry.observedAt } : {}) }
    group.indexes.push(entry.index)
    groups.set(key, group)
  }
  return [...groups.entries()].map(([key, value]) => Object.freeze({ key, indexes: Object.freeze([...value.indexes]), ...(value.statement ? { statement: value.statement } : {}), source: value.source, ...(value.observedAt ? { observedAt: value.observedAt } : {}) }))
}

export function citationSource(entry: Readonly<{ refId: string; sourceLabel?: string }>, text: DailyBriefingText): string {
  if (entry.sourceLabel) return SOURCE_LABELS[entry.sourceLabel] ?? entry.sourceLabel
  if (entry.refId.startsWith('query:defillama-stablecoins')) return 'DefiLlama Stablecoins'
  /* 0xRouter 那条分支删了（2026-11-13 切换）：refId 若还带旧前缀，这条会把新数据贴成旧标签；
     若前缀换了，它又匹配不上、掉到「分析」。标签统一走 `sourceLabel` → SOURCE_LABELS。 */
  if (entry.refId.startsWith('macro-calendar')) return text.citationSources.macroCalendar
  if (entry.refId.startsWith('news')) return text.citationSources.news
  return text.citationSources.analysis
}

type WatchKind = 'lower' | 'inline' | 'higher' | 'other'
type WatchEntry = Readonly<{ key: string; kind: WatchKind; label: string; implication: string }>

function nextMeta(item: DailyBriefingDocument['next']['items'][number], text: DailyBriefingText): string {
  const country = nextCountry(item, text)
  return [
    ...(item.importance === undefined ? [] : [text.next.importance[item.importance]]),
    country,
    item.consensus ? `${text.next.expected} ${item.consensus}` : '',
    item.previous ? `${text.next.previous} ${item.previous}` : ''
  ].filter(Boolean).join(' · ')
}

/**
 * The model writes the watch conditions as free text, and its third one (`inline with consensus`)
 * used to leak into the Chinese poster because only the two English phrases were mapped. Map the
 * conditions so the two surprises lead the row in low → high order; `inline` is the baseline, and
 * an unrecognized phrase is dropped rather than printed raw.
 */
function orderWatch(
  watch: readonly Readonly<{ condition: string; implication: string }>[],
  text: DailyBriefingText
): readonly WatchEntry[] {
  const rank: Readonly<Record<WatchKind, number>> = { lower: 0, higher: 1, inline: 2, other: 3 }
  return watch
    .map((entry, index) => ({ key: `${index}:${entry.condition}`, implication: entry.implication, ...watchLabel(entry.condition, text) }))
    .sort((left, right) => rank[left.kind] - rank[right.kind])
}

function watchLabel(condition: string, text: DailyBriefingText): Readonly<{ kind: WatchKind; label: string }> {
  // Chinese conditions are matched on the raw string: word boundaries do not apply to CJK text.
  if (/高于|超出|上行|超预期/.test(condition)) return { kind: 'higher', label: text.next.watchHigher }
  if (/低于|不及|下行|弱于/.test(condition)) return { kind: 'lower', label: text.next.watchLower }
  if (/符合|持平|一致|如期/.test(condition)) return { kind: 'inline', label: text.next.watchInline }
  const normalized = condition.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (/\b(higher|above|beat|beats|exceed|exceeds|greater|upside)\b/.test(normalized)) return { kind: 'higher', label: text.next.watchHigher }
  if (/\b(lower|below|miss|misses|less|downside)\b/.test(normalized)) return { kind: 'lower', label: text.next.watchLower }
  if (/\b(inline|consensus|expected|expectations|meets?|neutral|flat)\b/.test(normalized)) return { kind: 'inline', label: text.next.watchInline }
  return { kind: 'other', label: /[a-z]/i.test(condition) ? text.next.watchOther : condition.trim() }
}

function macroTime(value: string, formatTime: (value: string, precision: 'minute') => string): React.ReactNode {
  const [date, ...rest] = formatTime(value, 'minute').split(' ')
  return <>{date}<br />{rest.join(' ')}</>
}

function clockWithZone(value: string, formatTime: (value: string, precision: 'minute') => string): string {
  const [date, time, ...zone] = formatTime(value, 'minute').split(' ')
  return `${date}\n${[time, ...zone].filter(Boolean).join(' ')}`
}

/**
 * The call-changing marker. The model writes the no-change sentinel when nothing moved, and a chip
 * that always says "view changed" is worse than no chip, so the sentinel renders nothing.
 */
function regimeChangeMarker(value: string): Readonly<{ title: string }> | undefined {
  const text = value.trim()
  if (text.length === 0) return undefined
  if (/^(?:无重要变化|无变化|没有变化|no\s+(?:material\s+|important\s+)?change)/i.test(text)) return undefined
  return { title: text }
}

/**
 * One line for what the earlier read deserved: held, overturned, or partly both.
 *
 * The two lists are rendered together because splitting them into two paragraphs repeats the same
 * point twice; a reader only needs to know whether the basis still stands.
 */
function basisStanding(
  synthesis: BriefingConclusionSynthesis,
  text: DailyBriefingText
): Readonly<{ kind: 'held' | 'overturned' | 'partly'; label: string; text: string }> | undefined {
  const held = synthesis.confirmed.filter((entry) => entry.trim().length > 0)
  const refuted = synthesis.refuted.filter((entry) => entry.trim().length > 0)
  if (held.length === 0 && refuted.length === 0) return undefined
  if (refuted.length === 0) return { kind: 'held', label: text.conclusion.basisHeld, text: held.join(' · ') }
  if (held.length === 0) return { kind: 'overturned', label: text.conclusion.basisOverturned, text: refuted.join(' · ') }
  return { kind: 'partly', label: text.conclusion.basisPartlyHeld, text: `${held.join(' · ')} · ${refuted.join(' · ')}` }
}
