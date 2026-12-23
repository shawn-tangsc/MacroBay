import type { ReactElement } from 'react'

import { Button, Switch } from 'antd'

import { Segmented } from '@platform/ui/components/segmented'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeSlotView, StreamStatusView } from '../contracts/connectionState'
import type { ConnectionFailureCode, SyncPolicy } from '../contracts/states'
import { useRetrospectText } from '../i18n'
import { failureLabelKey } from './exchangeConnectionPanelModel'

const STRATEGY_VALUES: readonly SyncPolicy[] = ['manual', 'balanced', 'realtime']

export type StreamDisplayStatus = 'live' | 'reconnecting' | 'blocked'

/** 一连接多市场流按最差状态聚合；connecting 不显示（原型无此档），disabled 忽略。 */
export function aggregateStreamStatus(streams: readonly StreamStatusView[]): StreamDisplayStatus | null {
  const active = streams.filter((item) => item.status !== 'disabled')
  if (active.some((item) => item.status === 'blocked')) return 'blocked'
  if (active.some((item) => item.status === 'reconnecting')) return 'reconnecting'
  if (active.some((item) => item.status === 'connecting')) return null
  if (active.some((item) => item.status === 'live')) return 'live'
  return null
}

export function ConnectionSyncSection(props: Readonly<{
  slot: ExchangeSlotView
  isStream: boolean
  busy: string | null
  onPolicyChange: (value: string) => void
  onTradeSyncChange: (enabled: boolean) => void
  onRefresh: () => void
  onResync: () => void
}>): ReactElement {
  const { t } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const { slot } = props
  const effectiveDesc = t(`retrospect.settings.strategy.${slot.effectivePolicy}Desc`)
  return <section className="retrospect-settings__section" aria-label={t('retrospect.settings.sync')}>
    <h3>{t('retrospect.settings.sync')}</h3>
    <div className="retrospect-settings__field">
      <span className="retrospect-settings__field-label">{t('retrospect.settings.strategy')}</span>
      <Segmented
        ariaLabelKey="retrospect.settings.strategy"
        items={[
          { value: 'follow', labelKey: 'retrospect.settings.strategy.follow' },
          ...STRATEGY_VALUES.map((value) => ({ value, labelKey: `retrospect.settings.strategy.${value}` }))
        ]}
        onChange={props.onPolicyChange}
        resolveText={t}
        value={slot.syncPolicy ?? 'follow'} />
    </div>
    <p className="retrospect-settings__hint">
      {t(slot.syncPolicy === null ? 'retrospect.settings.strategy.followDesc' : 'retrospect.settings.strategy.ownDesc')}
    </p>
    <p className="retrospect-settings__hint">
      {t('retrospect.settings.strategy.effectiveLine', {
        tier: t(`retrospect.settings.strategy.${slot.effectivePolicy}`),
        desc: effectiveDesc
      })}
    </p>
    <div className="retrospect-settings__switch-row" data-retrospect-trade-sync="true">
      <span>{t('retrospect.settings.tradeSync')}</span>
      <Switch
        aria-label={t('retrospect.settings.tradeSync')}
        checked={slot.tradeSyncEnabled}
        disabled={props.busy !== null || !slot.enabled}
        onChange={props.onTradeSyncChange} />
    </div>
    {!slot.enabled ? <p className="retrospect-settings__hint">{t('retrospect.settings.enableConnectionFirst')}</p> : null}
    <p className="retrospect-settings__hint">{t('retrospect.settings.tradeSyncDesc')}</p>
    <p className="retrospect-settings__meta">
      {slot.tradeSyncEnabled ? t('retrospect.settings.neverSynced') : t('retrospect.settings.tradeSyncOff')}
    </p>
    {slot.lastError === null
      ? null
      : <p className="retrospect-settings__meta">
        {t('retrospect.settings.tradeSyncError', {
          error: t(failureLabelKey(slot.lastError.code as ConnectionFailureCode))
        })}
      </p>}
    {slot.effectivePolicy === 'realtime' && slot.enabled
      ? props.isStream
        ? (() => {
          if (!slot.tradeSyncEnabled) return null
          const streamStatus = aggregateStreamStatus(slot.streams)
          if (streamStatus === null) return null
          return <div className="retrospect-settings__stream-row">
            <span>{t('retrospect.settings.streamLive')}</span>
            <StatusPill
              labelKey={streamStatus === 'live'
                ? 'retrospect.settings.streamPillLive'
                : streamStatus === 'reconnecting'
                  ? 'retrospect.settings.streamPillReconnecting'
                  : 'retrospect.settings.streamPillFallback'}
              resolveText={t}
              tone={streamStatus === 'live' ? 'ok' : 'warn'} />
            {streamStatus === 'reconnecting'
              ? <span className="retrospect-settings__meta">{t('retrospect.settings.streamReconnectingLine')}</span>
              : null}
            {streamStatus === 'blocked'
              ? <span className="retrospect-settings__meta">{t('retrospect.settings.streamFallbackLine')}</span>
              : null}
          </div>
        })()
        : <div className="retrospect-settings__stream-row">
          <span>{t('retrospect.settings.pollLabel')} · {t('retrospect.settings.pollPill')}</span>
          <span className="retrospect-settings__meta">{t('retrospect.settings.pollLine')}</span>
        </div>
      : null}
    <div className="retrospect-settings__actions">
      <Button
        disabled={props.busy !== null || !slot.enabled}
        loading={props.busy === 'refresh'}
        onClick={props.onRefresh}
        type="default">
        {props.busy === 'refresh' ? t('retrospect.settings.refreshBusy') : t('retrospect.settings.refresh')}
      </Button>
      <Button
        disabled={props.busy !== null || !slot.enabled || !slot.tradeSyncEnabled}
        loading={props.busy === 'resync'}
        onClick={props.onResync}
        type="default">
        {props.busy === 'resync' ? t('retrospect.settings.resyncBusy') : t('retrospect.settings.resync')}
      </Button>
    </div>
    {!slot.enabled
      ? <>
        <p className="retrospect-settings__hint">{t('retrospect.settings.refreshReason')}</p>
        <p className="retrospect-settings__hint">{t('retrospect.settings.resyncReasonDisabled')}</p>
      </>
      : slot.tradeSyncEnabled
        ? null
        : <p className="retrospect-settings__hint">{t('retrospect.settings.resyncReasonOff')}</p>}
    <p className="retrospect-settings__meta">
      {slot.lastSnapshotAt === null
        ? t('retrospect.settings.neverSnapshot')
        : t('retrospect.settings.lastSnapshot', { time: formatTime(slot.lastSnapshotAt, 'minute') })}
    </p>
    <p className="retrospect-settings__meta">
      {slot.lastResyncAt === null
        ? t('retrospect.settings.neverResync')
        : t('retrospect.settings.lastResync', { time: formatTime(slot.lastResyncAt, 'minute') })}
    </p>
  </section>
}

export function CredentialActionsSection(props: Readonly<{
  busy: string | null
  onClear: () => void
  onStartEdit: () => void
}>): ReactElement {
  const { t } = useRetrospectText()
  return <section className="retrospect-settings__section" aria-label={t('retrospect.settings.credOps')}>
    <h3>{t('retrospect.settings.credOps')}</h3>
    <div className="retrospect-settings__actions">
      <Button disabled={props.busy !== null} onClick={props.onStartEdit} type="default">
        {t('retrospect.settings.changeCreds')}
      </Button>
      <Button danger disabled={props.busy !== null} loading={props.busy === 'clear'} onClick={props.onClear} type="default">
        {t('retrospect.settings.clearCreds')}
      </Button>
    </div>
  </section>
}
