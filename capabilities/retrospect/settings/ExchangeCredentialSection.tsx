import { useState, type ReactElement, type RefObject } from 'react'

import { Button, Input } from 'antd'
import { Copy, Eye, EyeOff, Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { Popover } from '@platform/ui/components/popover'

import type { ConnectionTestView, ExchangeSlotView } from '../contracts/connectionState'
import type { EgressIpResult } from '../contracts/egressIp'
import { useRetrospectText } from '../i18n'
import { retrospectConnectionClient } from '../ui/read/connectionClient'
import { EgressIpRow } from './EgressIpRow'
import {
  credentialPlaceholderKey,
  missingPermissionTitles,
  testNoticeOf,
  type PanelNotice
} from './exchangeConnectionPanelModel'
import { PermissionRows } from './ExchangeStatusSections'

export type ExchangeCredentialSectionProps = Readonly<{
  slot: ExchangeSlotView
  editing: boolean
  busy: string | null
  testResult: ConnectionTestView | null
  formFields: Readonly<Record<string, string>>
  firstFieldRef: RefObject<HTMLInputElement | null>
  notice: PanelNotice | null
  onFieldChange: (fieldId: string, value: string) => void
  onTest: () => void
  onSave: () => void
  onCancelEdit: () => void
  onNotice: (notice: PanelNotice | null) => void
  egressIp: EgressIpResult | null
  onRequestEgressIp: () => void
}>

export function ExchangeCredentialSection(props: ExchangeCredentialSectionProps): ReactElement {
  const { language, t, localize } = useRetrospectText()
  const { slot } = props
  const [visibleFieldId, setVisibleFieldId] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<Readonly<{ fieldId: string; value: string }> | null>(null)
  const [copiedFieldId, setCopiedFieldId] = useState<string | null>(null)
  const showForm = !slot.hasCredentials || props.editing
  const firstRequiredFieldId = slot.credentialFields.find((field) => field.required)?.id
  const testNotice = props.testResult === null ? null : testNoticeOf(props.testResult)
  const testMissing = props.testResult === null ? [] : missingPermissionTitles(props.testResult.permissions, language)
  const headingKey = showForm
    ? (props.editing ? 'retrospect.settings.replaceCreds' : 'retrospect.settings.connect')
    : 'retrospect.settings.creds'

  const revealField = async (fieldId: string): Promise<string | null> => {
    if (slot.connectionId === null) return null
    try {
      const result = await retrospectConnectionClient.revealCredential({ connectionId: slot.connectionId, fieldId })
      if (!result.ok) {
        props.onNotice({ tone: 'danger', key: 'retrospect.settings.revealFailed' })
        return null
      }
      return result.value.value
    } catch {
      props.onNotice({ tone: 'danger', key: 'retrospect.settings.revealFailed' })
      return null
    }
  }
  const onToggleReveal = async (fieldId: string): Promise<void> => {
    props.onNotice(null)
    if (revealed?.fieldId === fieldId) { setRevealed(null); return }
    const value = await revealField(fieldId)
    if (value !== null) setRevealed({ fieldId, value })
  }
  const onCopy = async (fieldId: string): Promise<void> => {
    props.onNotice(null)
    try {
      const value = revealed?.fieldId === fieldId ? revealed.value : await revealField(fieldId)
      if (value === null) return
      await navigator.clipboard.writeText(value)
      setCopiedFieldId(fieldId)
    } catch {
      props.onNotice({ tone: 'danger', key: 'retrospect.settings.copyFailed' })
    }
  }

  return <section className="retrospect-settings__section" aria-label={t(headingKey)}>
    <div className="retrospect-settings__section-head">
      <h3>{t(headingKey)}</h3>
      <Popover
        lines={[
          { labelKey: 'retrospect.settings.infoCredsTitle' },
          { labelKey: 'retrospect.settings.infoCredsP1' },
          { labelKey: 'retrospect.settings.infoCredsP2' }
        ]}
        resolveText={t}
        trigger={(triggerProps) => <IconButton
          {...triggerProps}
          ariaLabelKey="retrospect.settings.infoAria"
          icon={Info}
          resolveText={t}
          size="sm" />} />
    </div>
    {showForm
      ? <div className="retrospect-settings__form">
        <InlineNotice resolveText={t} tone="info" wrap>{t('retrospect.settings.disclosure')}</InlineNotice>
        {props.notice === null
          ? null
          : <InlineNotice resolveText={t} tone={props.notice.tone} wrap>{t(props.notice.key, props.notice.params)}</InlineNotice>}
        <EgressIpRow onRequest={props.onRequestEgressIp} value={props.egressIp} />
        {slot.credentialFields.map((field) => {
          const label = localize(field.label)
          const visible = visibleFieldId === field.id
          return <div className="retrospect-settings__field" key={field.id}>
            <label
              className="retrospect-settings__field-label"
              htmlFor={`retrospect-field-${slot.exchangeId}-${field.id}`}>
              {label}
            </label>
            <div className="retrospect-settings__field-input">
              <Input
                autoComplete="off"
                id={`retrospect-field-${slot.exchangeId}-${field.id}`}
                onChange={(event) => props.onFieldChange(field.id, event.target.value)}
                placeholder={t(credentialPlaceholderKey(field.id))}
                ref={(node) => {
                  if (field.id === firstRequiredFieldId) {
                    props.firstFieldRef.current = node instanceof HTMLInputElement ? node : node?.input ?? null
                  }
                }}
                type={visible ? 'text' : 'password'}
                value={props.formFields[field.id] ?? ''} />
              <IconButton
                ariaLabelKey={visible ? 'retrospect.settings.hideAria' : 'retrospect.settings.showAria'}
                ariaLabelParams={{ field: label }}
                icon={visible ? EyeOff : Eye}
                onSelect={() => setVisibleFieldId(visible ? null : field.id)}
                resolveText={t}
                size="sm" />
            </div>
          </div>
        })}
        <div className="retrospect-settings__actions">
          <Button disabled={props.busy !== null} loading={props.busy === 'test'} onClick={props.onTest} type="default">
            {props.busy === 'test' ? t('retrospect.settings.testing') : t('retrospect.settings.test')}
          </Button>
          <Button
            disabled={props.busy !== null || props.testResult === null || !props.testResult.canSave}
            loading={props.busy === 'save'}
            onClick={props.onSave}
            type="primary">
            {props.busy === 'save' ? t('retrospect.settings.saving') : t('retrospect.settings.save')}
          </Button>
          {props.editing
            ? <Button disabled={props.busy !== null} onClick={props.onCancelEdit} type="text">
              {t('retrospect.settings.cancel')}
            </Button>
            : null}
        </div>
        {testNotice !== null && props.testResult !== null
          ? <InlineNotice resolveText={t} tone={testNotice.tone} wrap>
            {t(testNotice.key, { missing: testMissing.join(t('retrospect.settings.listSeparator')) })}
          </InlineNotice>
          : null}
        {props.testResult === null
          ? null
          : <>
            <div className="retrospect-settings__section-head">
              <h4 className="retrospect-settings__subhead">{t('retrospect.settings.readChecks')}</h4>
            </div>
            <PermissionRows permissions={props.testResult.permissions} />
          </>}
      </div>
      : <div className="retrospect-settings__saved">
        <EgressIpRow onRequest={props.onRequestEgressIp} value={props.egressIp} />
        {props.notice === null
          ? null
          : <InlineNotice resolveText={t} tone={props.notice.tone} wrap>{t(props.notice.key, props.notice.params)}</InlineNotice>}
        {slot.credentialFields.map((field) => {
          const label = localize(field.label)
          const isRevealed = revealed?.fieldId === field.id
          return <div className="retrospect-settings__field" key={field.id}>
            <span className="retrospect-settings__field-label">{label}</span>
            <span className="retrospect-settings__field-value" data-credential-value={field.id}>
              {isRevealed ? revealed.value : field.preview ?? '••••••••'}
            </span>
            <IconButton
              ariaLabelKey={isRevealed ? 'retrospect.settings.hideAria' : 'retrospect.settings.showAria'}
              ariaLabelParams={{ field: label }}
              disabled={props.busy !== null}
              icon={isRevealed ? EyeOff : Eye}
              onSelect={() => { void onToggleReveal(field.id) }}
              resolveText={t}
              size="sm" />
            <IconButton
              ariaLabelKey="retrospect.settings.copyAria"
              ariaLabelParams={{ field: label }}
              disabled={props.busy !== null}
              icon={Copy}
              onSelect={() => { void onCopy(field.id) }}
              resolveText={t}
              size="sm" />
            {copiedFieldId === field.id
              ? <span className="retrospect-settings__copied" role="status">{t('retrospect.settings.copied')}</span>
              : null}
          </div>
        })}
        <div className="retrospect-settings__actions">
          <Button disabled={props.busy !== null} loading={props.busy === 'test'} onClick={props.onTest} type="default">
            {props.busy === 'test' ? t('retrospect.settings.testing') : t('retrospect.settings.test')}
          </Button>
        </div>
        {testNotice !== null && props.testResult !== null
          ? <InlineNotice resolveText={t} tone={testNotice.tone} wrap>
            {t(testNotice.key, { missing: testMissing.join(t('retrospect.settings.listSeparator')) })}
          </InlineNotice>
          : null}
      </div>}
  </section>
}
