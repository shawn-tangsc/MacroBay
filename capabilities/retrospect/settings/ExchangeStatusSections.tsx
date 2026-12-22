import type { ReactElement } from 'react'

import { Switch } from 'antd'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeSlotView, PermissionCheckView } from '../contracts/connectionState'
import { useRetrospectText } from '../i18n'
import { failureErrorKey, missingPermissionTitles, permissionTone, statusTone } from './exchangeConnectionPanelModel'

export function ConnectionStatusSection(props: Readonly<{
  slot: ExchangeSlotView
  busy: string | null
  canEnable: boolean
  onToggleEnabled: (enabled: boolean) => void
}>): ReactElement {
  const { language, t, localize } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const { slot } = props
  const errorSentence = slot.status === 'failed' && slot.failureCode !== null
    ? t(failureErrorKey(slot.failureCode), {
      missing: missingPermissionTitles(slot.permissions, language).join(t('retrospect.settings.listSeparator'))
    })
    : null
  return <section className="retrospect-settings__section" aria-label={t('retrospect.settings.connectionStatus')}>
    <h3>{t('retrospect.settings.connectionStatus')}</h3>
    <div className="retrospect-settings__status-row">
      <span className="retrospect-settings__status-name">{localize(slot.displayName)}</span>
      <StatusPill labelKey={`retrospect.settings.status.${slot.status}`} resolveText={t} tone={statusTone(slot.status)} />
    </div>
    <p className="retrospect-settings__meta">
      {slot.lastTestAt === null
        ? t('retrospect.settings.neverChecked')
        : t('retrospect.settings.lastTest', { time: formatTime(slot.lastTestAt, 'minute') })}
    </p>
    <p className="retrospect-settings__meta">
      {slot.lastSuccessAt === null
        ? t('retrospect.settings.neverSynced')
        : t('retrospect.settings.lastSyncAt', { time: formatTime(slot.lastSuccessAt, 'minute') })}
    </p>
    {errorSentence === null
      ? null
      : <div className="retrospect-settings__error">
        <p className="retrospect-settings__meta">{t('retrospect.settings.lastError')}</p>
        <InlineNotice resolveText={t} tone="danger" wrap>{errorSentence}</InlineNotice>
      </div>}
    {slot.status === 'disabled' && !slot.enabled
      ? <InlineNotice resolveText={t} tone="info" wrap>{t('retrospect.settings.error.disabled')}</InlineNotice>
      : null}
    {slot.writeFlags.length > 0
      ? <InlineNotice resolveText={t} tone="caution" wrap>{t('retrospect.settings.writeKeyWarning')}</InlineNotice>
      : null}
    <div className="retrospect-settings__switch-row">
      <span>{t(slot.enabled ? 'retrospect.settings.disable' : 'retrospect.settings.enable')}</span>
      <Switch
        aria-label={t(slot.enabled ? 'retrospect.settings.disable' : 'retrospect.settings.enable')}
        checked={slot.enabled}
        disabled={props.busy !== null || (!slot.enabled && !props.canEnable)}
        onChange={props.onToggleEnabled} />
    </div>
    {!slot.enabled && !props.canEnable
      ? <p className="retrospect-settings__hint">{t('retrospect.settings.enableRequirement')}</p>
      : null}
  </section>
}

export function PermissionChecksSection(props: Readonly<{ slot: ExchangeSlotView }>): ReactElement {
  const { t } = useRetrospectText()
  return <section className="retrospect-settings__section" aria-label={t('retrospect.settings.readChecks')}>
    <h3>{t('retrospect.settings.readChecks')}</h3>
    <PermissionRows permissions={props.slot.permissions} />
  </section>
}

export function PermissionRows(props: Readonly<{ permissions: readonly PermissionCheckView[] }>): ReactElement {
  const { t, localize } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  return <ul className="retrospect-settings__check-rows">
    {props.permissions.map((item) => <li className="retrospect-settings__check-row" key={item.id}>
      <span>{localize(item.title)}</span>
      <StatusPill
        labelKey={`retrospect.settings.check.${item.status}`}
        resolveText={t}
        tone={permissionTone(item.status)} />
      {item.checkedAt === null
        ? null
        : <span className="retrospect-settings__meta">
          {t('retrospect.settings.checksAt', { time: formatTime(item.checkedAt, 'minute') })}
        </span>}
    </li>)}
  </ul>
}
