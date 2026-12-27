import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterDirection, RoosterMissingDataView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { formatRoosterPrice, useRoosterTime } from '../../shared/rooster/roosterFormat'
import { confidenceReasonKeys, directionTone, verdictStatusTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export type RoosterHeroBanner = Readonly<{ tone: 'info' | 'bad' | 'warn'; text: string }>

function noCallCodeKey(code: NonNullable<RoosterCallView['noCallReason24hCode']>): string {
  switch (code) {
    case 'price-unavailable': return 'priceUnavailable'
    case 'price-history-unavailable': return 'priceHistoryUnavailable'
    case 'sigma-unavailable': return 'sigmaUnavailable'
  }
}

function directionClass(direction: RoosterDirection): string {
  switch (direction) {
    case 'bullish': return 'up'
    case 'bearish': return 'down'
    case 'range': return 'flat'
    case 'no-call': return 'nocall'
  }
}

function missingReasonOf(gap: RoosterMissingDataView, resolveText: ResolveText): string {
  if (gap.reasonText !== undefined && gap.reasonText !== '') return gap.reasonText
  switch (gap.state) {
    case 'empty': return resolveText(`${BASE}.reason.empty`)
    case 'closed': return resolveText(`${BASE}.reason.closed`)
    case 'disabled': return resolveText(`${BASE}.reason.disabled`)
    default: return resolveText(`${BASE}.reason.readFailed`)
  }
}

function ConfidenceLine({ call, resolveText, separator }: Readonly<{
  call: RoosterCallView
  resolveText: ResolveText
  separator: string
}>): ReactElement | null {
  if (call.direction24h === 'no-call' || call.confidence === null) return null
  const why = confidenceReasonKeys(call)
    .map((reason) => resolveText(`${BASE}.confidence.reasons.${reason.key}`, reason.params))
    .filter((text) => text !== '')
    .join(separator)
  const level = resolveText(`${BASE}.confidence.${call.confidence}`)
  return <div className="line">{resolveText(`${BASE}.confidence.label`, { level, why })}</div>
}

function CallCard({ call, resolveText }: Readonly<{ call: RoosterCallView; resolveText: ResolveText }>): ReactElement {
  const locale = useShellLanguage()
  const time = useRoosterTime()
  const separator = resolveText(`${BASE}.common.separator`)
  const dash = resolveText(`${BASE}.common.dash`)
  const noCall = call.direction24h === 'no-call'
  const allocation = call.allocation24h === null ? dash : resolveText(`${BASE}.alloc.${call.allocation24h}`)
  const undetermined = call.invalidation.find((entry) => entry.checkState === 'undetermined')
  const price = call.startPrice === null ? dash : formatRoosterPrice(call.startPrice, locale)
  const upper = call.keyLevels.above === null ? dash : formatRoosterPrice(call.keyLevels.above.price, locale)
  const lower = call.keyLevels.below === null ? dash : formatRoosterPrice(call.keyLevels.below.price, locale)
  const lastLine = call.changeSinceLast.kind === 'hold' && call.changeSinceLast.allocationChanged
    ? `${resolveText(`${BASE}.more.compare.holdAlloc`)}${call.changeSinceLast.text === '' ? '' : ` · ${call.changeSinceLast.text}`}`
    : call.changeSinceLast.kind === 'flip' || call.changeSinceLast.kind === 'hold'
      ? call.changeSinceLast.text
      : resolveText(`${BASE}.more.compare.${call.changeSinceLast.kind}`)
  const observedText = call.statusDetail === null
    ? ''
    : call.statusDetail.observedText ?? resolveText(`${BASE}.call.noData`)
  const invalidationText = call.invalidation.length === 0
    ? dash
    : call.invalidation.map((entry) => entry.sentence).join(separator)
  const noCallReason = call.noCallReason24hCode !== null
    ? resolveText(`${BASE}.call.noCallCodes.${noCallCodeKey(call.noCallReason24hCode)}`)
    : call.noCallReason24h ?? dash
  if (noCall) {
    return (
      <article className="call nocall">
        <div className="call-head">
          <span className="sym">{call.symbol}</span>
          <StatusPill tone={directionTone(call.direction24h)} labelKey={`${BASE}.dir.${call.direction24h}`} resolveText={resolveText} />
        </div>
        <div className="line">{noCallReason}</div>
        <div className="levels">
          <span className="lv"><span className="lbl">{resolveText(`${BASE}.call.upper`)}</span><b>{upper}</b></span>
          <span className="lv"><span className="lbl">{resolveText(`${BASE}.call.lower`)}</span><b>{lower}</b></span>
        </div>
      </article>
    )
  }
  return (
    <article className={`call ${directionClass(call.direction24h)}${call.status === 'invalidated' ? ' is-invalid' : ''}`}>
      <div className="call-head">
        <span className="sym">{call.symbol}</span>
        <StatusPill tone={directionTone(call.direction24h)} labelKey={`${BASE}.dir.${call.direction24h}`} resolveText={resolveText} />
        <StatusPill tone={verdictStatusTone(call.status)} labelKey={`${BASE}.status.${call.status}`} resolveText={resolveText} />
        <span className="size">{resolveText(`${BASE}.call.allocLabel`, { value: allocation })}</span>
      </div>
      <div className="levels">
        <span className="lv"><span className="lbl">{resolveText(`${BASE}.call.price`)}</span><b>{price}</b></span>
        <span className="lv"><span className="lbl">{resolveText(`${BASE}.call.upper`)}</span><b>{upper}</b></span>
        <span className="lv"><span className="lbl">{resolveText(`${BASE}.call.lower`)}</span><b>{lower}</b></span>
      </div>
      <div className="why">
        <span className="lbl">{resolveText(`${BASE}.call.why`)}</span>
        {call.why === '' ? dash : call.why}
      </div>
      <div className="inv">
        <span className="lbl">{resolveText(`${BASE}.call.invalidation`)}</span>
        {invalidationText}
      </div>
      {undetermined === undefined ? null : <div className="small">{resolveText(`${BASE}.call.unknownText`)}</div>}
      {call.statusDetail === null ? null : (
        <div className="trig">
          {resolveText(`${BASE}.call.invalidatedText`, {
            time: time.compact(call.statusDetail.triggeredAt),
            sentence: call.statusDetail.sentence,
            observed: observedText
          })}
        </div>
      )}
      {call.status === 'expired' ? <div className="small">{resolveText(`${BASE}.call.expiredText`)}</div> : null}
      <ConfidenceLine call={call} resolveText={resolveText} separator={separator} />
      <div className="line">
        <em>{resolveText(`${BASE}.call.last`)}{resolveText(`${BASE}.common.colon`)}</em>{lastLine}
      </div>
    </article>
  )
}

export function RoosterCallsSection({ revision, resolveText, banners = [] }: Readonly<{
  revision: RoosterRevisionView
  resolveText: ResolveText
  banners?: readonly RoosterHeroBanner[]
}>): ReactElement {
  const time = useRoosterTime()
  const separator = resolveText(`${BASE}.common.separator`)
  const missingBanners: RoosterHeroBanner[] = revision.missingData.length === 0 ? [] : [{
    tone: 'warn',
    text: resolveText(`${BASE}.more.missingData`, {
      text: revision.missingData
        .map((gap) => resolveText(`${BASE}.more.gaps.item`, { label: gap.label, reason: missingReasonOf(gap, resolveText) }))
        .join(separator)
    })
  }]
  const meta = revision.manualRefresh
    ? resolveText(`${BASE}.hero.manual`, { time: time.time(revision.publishedAt), version: revision.version })
    : resolveText(`${BASE}.hero.published`, { time: time.time(revision.publishedAt) })
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>{resolveText(`${BASE}.hero.kicker`, { date: time.date(revision.scheduledFor) })}</h2>
      </div>
      <div className="panel-b">
        <div className="meta">
          <span>{meta}</span>
          <span>·</span>
          <span>{resolveText(`${BASE}.hero.data`, { time: time.time(revision.dataCutoff) })}</span>
          <span>·</span>
          <span>{resolveText(`${BASE}.hero.assets`)}</span>
          <span>·</span>
          <span>{resolveText(`${BASE}.hero.basis`)}</span>
          <StatusPill tone="ok" labelKey={`${BASE}.hero.publishedPill`} resolveText={resolveText} />
        </div>
        {[...missingBanners, ...banners].map((banner, index) => (
          <div className={`banner${banner.tone === 'info' ? ' info' : banner.tone === 'bad' ? ' bad' : ''}`} key={index}>{banner.text}</div>
        ))}
        <div className="calls">
          {revision.calls.map((call) => (
            <CallCard key={call.instrument} call={call} resolveText={resolveText} />
          ))}
        </div>
      </div>
    </section>
  )
}
