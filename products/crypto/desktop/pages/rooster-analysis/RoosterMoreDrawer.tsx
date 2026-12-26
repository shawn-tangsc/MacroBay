import type { ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterDataState, RoosterReadingsView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { formatRoosterPrice, useRoosterTime } from '../../shared/rooster/roosterFormat'
import { directionTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function stateMessage(state: Exclude<RoosterDataState, 'available'>, reasonCode: string | undefined, resolveText: ResolveText): string {
  if (state === 'missing') {
    return resolveText(`${BASE}.more.evidence.missing`, {
      reason: reasonCode === undefined ? resolveText(`${BASE}.more.evidence.noReason`) : reasonCode
    })
  }
  if (state === 'empty') return resolveText(`${BASE}.more.evidence.empty`)
  if (state === 'closed') return resolveText(`${BASE}.more.evidence.closed`)
  return resolveText(`${BASE}.more.evidence.disabled`)
}

function EvidenceSection({ readings, resolveText }: Readonly<{ readings: RoosterReadingsView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.evidence.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.evidence.sub`)}</p>
      {/* state-ternary: reviewed — 读不到与有读数都只画同一块冻结读数，读不到时不画列表、不补 0 */}
      {readings.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.more.evidence.unavailable`)}</div>
      ) : (
        <>
          {readings.asOf === null ? null : (
            <div className="rooster-more__meta">{resolveText(`${BASE}.more.evidence.asOf`, { time: time.time(readings.asOf) })}</div>
          )}
          {readings.domains.map((domain) => (
            <div className="rooster-more__domain" key={domain.domain}>
              <h4>{domain.label}</h4>
              {/* state-ternary: reviewed — 按域状态分别画读数列表或缺失说明，缺失原因来自读模型 */}
              {domain.state === 'available' ? (
                <ul className="rooster-more__readings">
                  {domain.items.map((item) => (
                    <li key={item.key}>
                      <span className="rooster-more__reading-label">{item.label}</span>
                      <b>{item.value}</b>
                      {item.sourceLabel === null ? null : <span className="rooster-panel__meta">{item.sourceLabel}</span>}
                      {item.observedAt === null ? null : <span className="rooster-panel__meta">{time.time(item.observedAt)}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rooster-panel__missing">{stateMessage(domain.state, domain.reasonCode, resolveText)}</div>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  )
}

function CompareSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.compare.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.compare.sub`)}</p>
      {calls.map((call) => (
        <div className="rooster-more__compare" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.changeSinceLast.kind === 'first' || call.changeSinceLast.kind === 'unread' ? (
            <span>{resolveText(`${BASE}.more.compare.${call.changeSinceLast.kind}Why`)}</span>
          ) : (
            <span>{call.changeSinceLast.text}</span>
          )}
        </div>
      ))}
    </section>
  )
}

function CounterSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.counter.title`)}</h3>
      {calls.map((call) => (
        <div className="rooster-more__counter" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.counterEvidence === null ? (
            <div className="rooster-panel__missing">{resolveText(`${BASE}.more.counter.none`)}</div>
          ) : (
            <>
              <div><em>{resolveText(`${BASE}.more.counter.label`)}</em>：{call.counterEvidence.text}</div>
              {call.weighBack === null ? null : (
                <div><em>{resolveText(`${BASE}.more.counter.weigh`)}</em>：{call.weighBack}</div>
              )}
              {call.counterEvidence.sources.length === 0 ? null : (
                <div className="rooster-panel__source">{call.counterEvidence.sources.join(resolveText(`${BASE}.common.separator`))}</div>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  )
}

function FlipSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.flip.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.flip.sub`)}</p>
      {calls.map((call) => (
        <div className="rooster-more__flip" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.flipConditions.length === 0 ? (
            <div className="rooster-panel__missing">{resolveText(`${BASE}.more.flip.none`)}</div>
          ) : (
            <ul>
              {call.flipConditions.map((condition, index) => (
                <li key={index}>
                  {condition.text}
                  {' '}
                  <StatusPill
                    tone={directionTone(condition.toDirection)}
                    labelKey={`${BASE}.dir.${condition.toDirection}`}
                    resolveText={resolveText}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

function VersionsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.versions.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.versions.rule`)}</p>
      <ul className="rooster-more__versions">
        {revision.versions.map((entry) => (
          <li key={entry.version}>
            <b>{resolveText(`${BASE}.version.label`, { version: entry.version })}</b>
            <span className="rooster-panel__meta">
              {time.compact(entry.publishedAt)}
              {entry.manualRefresh ? ` · ${resolveText(`${BASE}.more.record.manual`)}` : ''}
            </span>
            {entry.version === revision.version ? (
              <StatusPill tone="info" labelKey={`${BASE}.more.versions.current`} resolveText={resolveText} />
            ) : null}
          </li>
        ))}
      </ul>
      {revision.diff === null ? (
        revision.version === 1 && revision.versions.length <= 1 ? (
          <div className="rooster-panel__note">{resolveText(`${BASE}.more.versions.onlyOne`)}</div>
        ) : revision.version === 1 ? (
          <div className="rooster-panel__note">{resolveText(`${BASE}.more.versions.noPrevious`)}</div>
        ) : (
          <div className="rooster-panel__missing">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
        )
      ) : 'unavailable' in revision.diff ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
      ) : (
        <div className="rooster-more__diff">
          <div className="rooster-more__meta">
            {resolveText(`${BASE}.more.versions.diff`, { from: revision.diff.fromVersion, to: revision.diff.toVersion })}
          </div>
          <ul>
            {revision.diff.lines.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </div>
      )}
    </section>
  )
}

function RecordSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const locale = useShellLanguage()
  const first = revision.calls[0]
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.record.title`)}</h3>
      <dl className="rooster-more__record">
        <dt>{resolveText(`${BASE}.more.record.id`)}</dt>
        <dd>{time.full(revision.scheduledFor)}</dd>
        <dt>{resolveText(`${BASE}.more.record.pub`)}</dt>
        <dd>{time.full(revision.publishedAt)}</dd>
        <dt>{resolveText(`${BASE}.more.record.data`)}</dt>
        <dd>{time.full(revision.dataCutoff)}</dd>
        {first === undefined ? null : (
          <>
            <dt>{resolveText(`${BASE}.more.record.exp`)}</dt>
            <dd>{time.full(first.expiresAt['24h'])}</dd>
          </>
        )}
        <dt>{resolveText(`${BASE}.more.record.snap`)}</dt>
        <dd>{revision.snapshot.id} · {revision.snapshot.sha256.slice(0, 8)}…</dd>
        <dt>{resolveText(`${BASE}.more.record.start`)}</dt>
        <dd>
          {revision.calls.map((call) => `${call.symbol} ${formatRoosterPrice(call.startPrice, locale)}`).join(' · ')}
        </dd>
      </dl>
      <div className="rooster-panel__note">{resolveText(`${BASE}.more.record.note`)}</div>
    </section>
  )
}

function GapsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.gaps.title`)}</h3>
      {revision.missingData.length === 0 ? (
        <div className="rooster-panel__note">{resolveText(`${BASE}.more.gaps.none`)}</div>
      ) : (
        <ul className="rooster-more__gaps">
          {revision.missingData.map((gap, index) => (
            <li key={index}>
              {gap.label}
              {gap.reasonCode === undefined ? '' : `：${gap.reasonCode}`}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function RoosterMoreDrawer({ open, onClose, revision, resolveText }: Readonly<{
  open: boolean
  onClose: () => void
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      mode="modal"
      size="large"
      titleKey={`${BASE}.more.drawerTitle`}
      resolveText={resolveText}
    >
      <div className="rooster-more">
        <EvidenceSection readings={revision.readings} resolveText={resolveText} />
        <CompareSection calls={revision.calls} resolveText={resolveText} />
        <CounterSection calls={revision.calls} resolveText={resolveText} />
        <FlipSection calls={revision.calls} resolveText={resolveText} />
        <VersionsSection revision={revision} resolveText={resolveText} />
        <RecordSection revision={revision} resolveText={resolveText} />
        <GapsSection revision={revision} resolveText={resolveText} />
        <section className="rooster-more__section">
          <h3>{resolveText(`${BASE}.more.boundary.title`)}</h3>
          <p className="rooster-more__sub">{resolveText(`${BASE}.more.boundary.text`)}</p>
        </section>
      </div>
    </Drawer>
  )
}
