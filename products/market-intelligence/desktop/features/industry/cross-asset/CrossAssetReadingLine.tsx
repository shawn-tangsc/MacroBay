import type { ReactElement } from 'react'

import type { productText } from '../../../shared/i18n/productText'
import type { CrossAssetReading } from '../../../../contracts/crossAssetObservationContracts'
import { crossAssetMagnitudeValue, crossAssetSignedValue } from './crossAssetFormat'

type Text = typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['dashboard']['crossAsset']

/** Fills a copy template's placeholders: the sentence structure stays in the i18n registry, word order included. */
function fill(template: string | undefined, values: Readonly<Record<string, string>>): string {
  // 契约里的 id 若还没有文案，这里返回空串而不是抛：一句没登记的 id 不该把整块判读打崩。
  if (template === undefined) return ''
  return Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template)
}

/**
 * The reading line under the chart (design 142 §6, the reader's choice: B1).
 *
 * One line spanning the panel, no card: a single rule above it and 6px of padding, so it reads as a footnote
 * to the chart rather than as another block competing with the analysis beside it. It carries the verdict,
 * the scenarios that are one leg away ("不像 钱变贵（黄金涨了 0.86%）"), the relative returns, and the ρ
 * backing with its own horizon — and nothing else.
 *
 * Two rules it must keep:
 *
 * - **ρ is never shown outside 24H.** The correlation is always the 24h/5m one, so putting it beside a 1H or
 *   7D judgement would mix horizons in one sentence — the same mistake as the daily-rate row that stated two
 *   trading days at once. The non-24H state says why instead.
 * - **It never states a verdict it cannot back.** Missing or stale legs, and combinations no scenario
 *   describes, come out as the product saying it cannot tell — with the leg named — rather than as a guess.
 */
export function CrossAssetReadingLine({ reading, text }: { reading: CrossAssetReading; text: Text }): ReactElement | null {
  const copy = text.reading
  /**
   * **没有命中任何一个剧本时，整块不画**（用户 2026-11-26 的截图）。
   *
   * 那一段的每一句都在复述「什么都没发生」——看不出是哪一种、几条线都在自己的平常波动里、最接近的是 X
   * 但 Y 没走成——读者扫过去只得到一句「没有消息」，却占掉图下一整行。有判断才占这行位置。
   *
   * 缺腿 / 数据停更 / 窗口不判 **不在此列**：那三种是在说「为什么判不出」，是内容，不是空话
   * （缺腿时还要列出「能排除哪一个」，用户 2026-11-24 定的 A 案）。
   */
  if (reading.state === 'undetermined' && reading.reason === 'no-match') return null
  const scenarioName = (id: string): string => (copy.scenarios as Record<string, string>)[id] ?? id
  const legName = (leg: string): string => (copy.legs as Record<string, string>)[leg] ?? leg
  const refutedText = (scenario: string, leg: string, direction?: string): string => {
    const value = direction === undefined ? '' : (copy.directions as Record<string, string>)[direction] ?? direction
    const legReading = reading.state === 'judged' ? reading.legs.find(item => item.leg === leg) : undefined
    return fill(copy.refuted, {
      scenario: scenarioName(scenario), leg: legName(leg),
      // "没变化" needs no number, so the number lives in the direction phrase rather than in this template.
      direction: value.replace('{value}', legReading === undefined ? '' : crossAssetMagnitudeValue(legReading.returnPercent, '%')).trim()
    })
  }
  /** The verdict with the scenario name emphasised where it actually falls in the translated sentence. */
  const verdict = (): ReactElement => {
    if (reading.state !== 'judged') {
      // 「认不出组合」已在上面的早退里整块不画，所以这里只剩「为什么判不出」那三种；键照旧从表里取
      // （与同文件其它 `as Record<string, string>` 一样：文案的唯一出处是 `productText`）。
      return <p className="mi-cross-asset__reading-verdict" data-reading-reason={reading.reason}>
        {fill((copy.undetermined as Record<string, string>)[reading.reason], { leg: reading.leg === undefined ? '' : legName(reading.leg) })}
      </p>
    }
    const name = scenarioName(reading.scenario)
    const sentence = fill(copy.verdict, { scenario: name, story: copy.stories[reading.scenario] })
    const at = sentence.indexOf(name)
    return <p className="mi-cross-asset__reading-verdict" data-reading-scenario={reading.scenario}>
      {sentence.slice(0, at)}<b>{name}</b>{sentence.slice(at + name.length)}
    </p>
  }
  const correlation = reading.state === 'judged' ? reading.correlation : undefined
  return <section className="mi-cross-asset__reading" data-cross-asset-region="reading" data-reading-state={reading.state}>
    <h3>{copy.title}</h3>
    {verdict()}
    {reading.state === 'judged'
      ? reading.notices.map(notice => <small key={notice} data-reading-notice={notice}>{(copy.notices as Record<string, string>)[notice] ?? notice}</small>)
      : null}
    {/* Only the scenarios one leg away are worth naming: two legs off is plainly "not it".
        With a verdict, each near miss gets a row with its leg and number. Without one (a missing or
        stale leg) the reader gets exactly what those legs *do* rule out — every entry is disproven by a leg that
        arrived, so it holds whatever the missing one would have said (user, 2026-11-24: do not stop
        the whole reading when only one leg is absent).
        A combination no scenario describes draws none of this: that branch returns early (see the top). */}
    {reading.state === 'judged'
      ? <ul className="mi-cross-asset__reading-refuted">
        {reading.refuted.map(item => <li key={`${item.scenario}-${item.leg}`} data-reading-refuted={item.scenario}>
          {refutedText(item.scenario, item.leg, reading.legs.find(leg => leg.leg === item.leg)?.direction)}
        </li>)}
      </ul>
      : reading.refuted.length > 0
        ? <ul className="mi-cross-asset__reading-refuted" data-reading-ruled-out={reading.refuted.length}>
          {reading.refuted.map(item => <li key={`${item.scenario}-${item.leg}`} data-reading-ruled-out={item.scenario}>
            {fill(copy.ruledOut, { scenario: scenarioName(item.scenario), leg: legName(item.leg) })}
          </li>)}
        </ul>
        : null}
    {reading.state === 'judged' ? <p className="mi-cross-asset__reading-relative">{fill(copy.relative, {
      btcMinusIndex: reading.relativeReturns.btcMinusIndex === null ? text.windowNoData : crossAssetSignedValue(reading.relativeReturns.btcMinusIndex, text.pp),
      ethMinusBtc: reading.relativeReturns.ethMinusBtc === null ? text.windowNoData : crossAssetSignedValue(reading.relativeReturns.ethMinusBtc, text.pp)
    })}</p> : null}
    {/* ρ belongs to the 24h window only; outside it the sentence above already said why there is none. */}
    {correlation !== undefined ? <small className="mi-cross-asset__reading-correlation" data-reading-correlation={correlation.state}>
      {correlation.state === 'available'
        ? fill(copy.correlation, {
          value: correlation.value.toFixed(2), window: correlation.window, interval: correlation.interval,
          samples: String(correlation.sampleCount), expected: String(correlation.expectedCount)
        })
        : copy.correlationUnavailable}
    </small> : null}
  </section>
}
