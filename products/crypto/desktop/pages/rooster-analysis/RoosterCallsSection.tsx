import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { formatRoosterPrice } from '../../shared/rooster/roosterFormat'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import { confidenceReasonKeys, directionTone, verdictStatusTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function noCallCodeKey(code: NonNullable<RoosterCallView['noCallReason24hCode']>): string {
  switch (code) {
    case 'price-unavailable': return 'priceUnavailable'
    case 'price-history-unavailable': return 'priceHistoryUnavailable'
    case 'sigma-unavailable': return 'sigmaUnavailable'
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
  return (
    <div className="rooster-call__line rooster-call__confidence">
      {resolveText(`${BASE}.confidence.label`, { level, why })}
    </div>
  )
}

function CallCard({ call, resolveText }: Readonly<{ call: RoosterCallView; resolveText: ResolveText }>): ReactElement {
  const locale = useShellLanguage()
  const time = useRoosterTime()
  const separator = resolveText(`${BASE}.common.separator`)
  const noCall = call.direction24h === 'no-call'
  const statusTone = verdictStatusTone(call.status)
  const statusLabel = resolveText(`${BASE}.status.${call.status}`)
  const allocation = call.allocation24h === null ? null : resolveText(`${BASE}.alloc.${call.allocation24h}`)
  const undetermined = call.invalidation.find((entry) => entry.checkState === 'undetermined')
  const hasLevels = call.startPrice !== null || call.keyLevels.above !== null || call.keyLevels.below !== null
  const lastLine = call.changeSinceLast.kind === 'hold' && call.changeSinceLast.allocationChanged
    ? `${resolveText(`${BASE}.more.compare.holdAlloc`)}${call.changeSinceLast.text === '' ? '' : ` · ${call.changeSinceLast.text}`}`
    : call.changeSinceLast.kind === 'flip' || call.changeSinceLast.kind === 'hold'
      ? call.changeSinceLast.text
      : resolveText(`${BASE}.more.compare.${call.changeSinceLast.kind}`)
  const observedText = call.statusDetail === null
    ? ''
    : call.statusDetail.observedValue === null
      ? resolveText(`${BASE}.call.noData`)
      : resolveText(
        call.statusDetail.observedKind === 'reading' ? `${BASE}.call.observedReading` : `${BASE}.call.observedPrice`,
        { value: formatRoosterPrice(call.statusDetail.observedValue, locale) }
      )
  return (
    <article className={`rooster-call rooster-call--${call.direction24h}`}>
      <div className="rooster-call__head">
        <span className="rooster-call__symbol">{call.symbol}</span>
        <StatusPill tone={directionTone(call.direction24h)} labelKey={`${BASE}.dir.${call.direction24h}`} resolveText={resolveText} />
        {call.status === 'pending-review' ? null : (
          <StatusPill tone={statusTone} labelKey={`${BASE}.status.${call.status}`} resolveText={resolveText} />
        )}
        {allocation === null || noCall ? null : (
          <span className="rooster-call__size">{resolveText(`${BASE}.alloc.label`, { value: allocation })}</span>
        )}
      </div>
      {hasLevels ? (
        <div className="rooster-call__levels">
          {call.startPrice === null ? null : (
            <span><em>{resolveText(`${BASE}.call.price`)}</em><b>{formatRoosterPrice(call.startPrice, locale)}</b></span>
          )}
          {call.keyLevels.above === null ? null : (
            <span><em>{resolveText(`${BASE}.call.upper`)}</em><b>{formatRoosterPrice(call.keyLevels.above.price, locale)}</b></span>
          )}
          {call.keyLevels.below === null ? null : (
            <span><em>{resolveText(`${BASE}.call.lower`)}</em><b>{formatRoosterPrice(call.keyLevels.below.price, locale)}</b></span>
          )}
        </div>
      ) : null}
      {noCall ? (
        <div className="rooster-call__line rooster-call__nocall">
          <b>{resolveText(`${BASE}.call.noCallTitle`)}</b>
          {call.noCallReason24hCode !== null ? (
            <span>{resolveText(`${BASE}.call.noCallCodes.${noCallCodeKey(call.noCallReason24hCode)}`)}</span>
          ) : call.noCallReason24h === null ? null : <span>{call.noCallReason24h}</span>}
        </div>
      ) : null}
      <div className="rooster-call__line">
        <em>{resolveText(`${BASE}.call.why`)}</em>{resolveText(`${BASE}.common.colon`)}{call.why}
      </div>
      {call.invalidation.length > 0 ? (
        <div className="rooster-call__line rooster-call__invalidation">
          <em>{resolveText(`${BASE}.call.invalidation`)}</em>
          <ul>
            {call.invalidation.map((entry, index) => (
              <li key={index}>{entry.sentence}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {undetermined === undefined ? null : (
        <div className="rooster-call__line rooster-call__note">{resolveText(`${BASE}.call.unknownText`)}</div>
      )}
      {call.statusDetail === null ? null : (
        <div className="rooster-call__line rooster-call__note rooster-call__note--bad">
          {resolveText(`${BASE}.call.invalidatedText`, {
            time: time.compact(call.statusDetail.triggeredAt),
            sentence: call.statusDetail.sentence,
            observed: observedText
          })}
        </div>
      )}
      {call.status === 'expired' ? (
        <div className="rooster-call__line rooster-call__note">{resolveText(`${BASE}.call.expiredText`)}</div>
      ) : null}
      {call.confidence === null ? null : (
        <ConfidenceLine call={call} resolveText={resolveText} separator={separator} />
      )}
      {noCall ? null : (
        <div className="rooster-call__line rooster-call__last">
          <em>{resolveText(`${BASE}.call.last`)}</em>{resolveText(`${BASE}.common.colon`)}{lastLine}
        </div>
      )}
    </article>
  )
}

export function RoosterCallsSection({ revision, resolveText }: Readonly<{
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  const time = useRoosterTime()
  const metaLine = revision.manualRefresh
    ? resolveText(`${BASE}.hero.manual`, {
      time: time.time(revision.publishedAt),
      version: revision.version
    })
    : `${resolveText(`${BASE}.hero.kicker`, { date: time.date(revision.scheduledFor) })} · ${resolveText(`${BASE}.hero.published`, { time: time.time(revision.publishedAt) })}`
  return (
    <section className="rooster-panel rooster-hero">
      <div className="rooster-hero__meta">
        <span>{metaLine}</span>
        <span>·</span>
        <span>{resolveText(`${BASE}.hero.data`, { time: time.time(revision.dataCutoff) })}</span>
        <span>·</span>
        <span>{resolveText(`${BASE}.hero.basis`)}</span>
        <StatusPill tone="ok" labelKey={`${BASE}.hero.publishedPill`} resolveText={resolveText} />
      </div>
      <div className="rooster-hero__calls">
        {revision.calls.map((call) => (
          <CallCard key={call.instrument} call={call} resolveText={resolveText} />
        ))}
      </div>
    </section>
  )
}
