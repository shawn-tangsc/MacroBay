import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { Button, Switch } from 'antd'
import { Check, Info } from 'lucide-react'

import { useConfirm } from '@platform/ui/components/confirm'
import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { Segmented } from '@platform/ui/components/segmented'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeCatalogViewEntry } from '../contracts/exchangeCatalog'
import type {
  ConnectionTestView,
  ExchangeSlotView,
  RetrospectStateView
} from '../contracts/connectionState'
import type { EgressIpResult } from '../contracts/egressIp'
import { useRetrospectText } from '../i18n'
import { retrospectConnectionClient } from '../ui/read/connectionClient'
import { ExchangeCredentialSection } from './ExchangeCredentialSection'
import { ConnectionStatusSection, PermissionChecksSection } from './ExchangeStatusSections'
import { ConnectionSyncSection, CredentialActionsSection } from './ExchangeSyncSections'
import {
  failureLabelKey,
  missingRequiredFieldIds,
  planFocusTarget,
  statusTone,
  type PanelNotice
} from './exchangeConnectionPanelModel'

import './exchangeConnectionPanel.css'

export type ExchangeConnectionPanelProps = Readonly<{
  onState?: (state: Readonly<{ dirty: boolean; saving?: boolean; failure?: string; save?: () => void }>) => void
  onOpenSourceConfig?: (sourceId: string) => void
  /** 不透明聚焦目标（settings-hub 只透传不解析；由本配置面按合同解释）。 */
  focusTarget?: string
}>

const STRATEGY_VALUES = ['manual', 'balanced', 'realtime'] as const

export function ExchangeConnectionPanel(props: ExchangeConnectionPanelProps): ReactElement {
  const { t, localize } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const confirm = useConfirm()
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [state, setState] = useState<RetrospectStateView | null>(null)
  const [catalog, setCatalog] = useState<readonly ExchangeCatalogViewEntry[]>([])
  const [selectedExchangeId, setSelectedExchangeId] = useState<string | undefined>(undefined)
  const [formFields, setFormFields] = useState<Readonly<Record<string, string>>>({})
  const [editing, setEditing] = useState(false)
  const [testResult, setTestResult] = useState<ConnectionTestView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<PanelNotice | null>(null)
  const [formNotice, setFormNotice] = useState<PanelNotice | null>(null)
  const [removedNotice, setRemovedNotice] = useState(false)
  const [egressIp, setEgressIp] = useState<EgressIpResult | null>(null)
  const egressRequestRef = useRef(0)
  const [pendingFocus, setPendingFocus] = useState<'heading' | 'form' | 'tradeSync' | null>(null)
  const appliedFocusRef = useRef<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement | null>(null)
  const firstFieldRef = useRef<HTMLInputElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async (showLoading: boolean) => {
    if (showLoading) setPhase('loading')
    try {
      const [nextState, nextCatalog] = await Promise.all([
        retrospectConnectionClient.getState(),
        retrospectConnectionClient.getExchangeCatalog()
      ])
      setState(nextState)
      setCatalog(nextCatalog)
      setPhase('ready')
    } catch {
      if (showLoading) setPhase('error')
      else setNotice({ tone: 'danger', key: 'retrospect.settings.operationFailed' })
    }
  }, [])

  useEffect(() => { void load(true) }, [load])

  const requestEgressIp = useCallback(async () => {
    const requestId = egressRequestRef.current + 1
    egressRequestRef.current = requestId
    setEgressIp(null)
    try {
      const result = await retrospectConnectionClient.getEgressIp()
      if (egressRequestRef.current === requestId) setEgressIp(result)
    } catch {
      if (egressRequestRef.current === requestId) {
        setEgressIp({ state: 'unavailable', reason: 'network-error', checkedAt: new Date().toISOString() })
      }
    }
  }, [])

  // 只在配置面打开（挂载）时取一次；切换连接卡、改状态、测试连接都不重新探测。
  useEffect(() => {
    void requestEgressIp()
    return () => { egressRequestRef.current += 1 }
  }, [requestEgressIp])

  const slots = state?.slots ?? []
  const activeExchangeId = selectedExchangeId ?? slots[0]?.exchangeId
  const slot = slots.find((item) => item.exchangeId === activeExchangeId) ?? slots[0]
  const catalogEntry = catalog.find((entry) => entry.exchangeId === slot?.exchangeId)
  const pendingEntries = catalog.filter((entry) => entry.listCategory === 'pending')

  useEffect(() => {
    if (props.focusTarget === undefined || phase !== 'ready' || slots.length === 0) return
    if (appliedFocusRef.current === props.focusTarget) return
    const plan = planFocusTarget(props.focusTarget, slots)
    if (plan === null) return
    appliedFocusRef.current = props.focusTarget
    setSelectedExchangeId(plan.exchangeId)
    setEditing(false)
    setFormFields({})
    setTestResult(null)
    setNotice(null)
    setFormNotice(null)
    setRemovedNotice(false)
    setPendingFocus(plan.focus)
  }, [phase, props.focusTarget, slots])

  useEffect(() => {
    if (pendingFocus === null) return
    if (pendingFocus === 'heading') titleRef.current?.focus()
    else if (pendingFocus === 'form') firstFieldRef.current?.focus()
    else containerRef.current?.querySelector<HTMLElement>('[data-retrospect-trade-sync] [role=switch]')?.focus()
    setPendingFocus(null)
  }, [pendingFocus, activeExchangeId, editing, phase])

  useEffect(() => {
    if (contentRef.current !== null) contentRef.current.scrollTop = 0
  }, [activeExchangeId])

  const noticeForError = useCallback((errorCode: string): PanelNotice => {
    if (errorCode === 'permission-insufficient') {
      return { tone: 'danger', key: failureLabelKey('permission-insufficient') }
    }
    const key = `retrospect.settings.error.${errorCode}`
    return { tone: 'danger', key: t(key) === key ? 'retrospect.settings.operationFailed' : key }
  }, [t])

  const resetForSlot = (exchangeId: string, event?: React.MouseEvent<HTMLButtonElement>): void => {
    if (event !== undefined) event.currentTarget.focus()
    if (exchangeId !== activeExchangeId) {
      setSelectedExchangeId(exchangeId)
      setEditing(false)
      setFormFields({})
      setTestResult(null)
      setNotice(null)
      setFormNotice(null)
      setRemovedNotice(false)
    }
  }

  if (phase === 'loading') {
    return <div className="retrospect-settings"><LoadingState fill label={t('retrospect.settings.loading')} /></div>
  }
  if (phase === 'error' || state === null || slot === undefined) {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void load(true) } }}
      reasonCode="unreadable"
      size="md"
      state="error" />
  }

  const labelOfField = (current: ExchangeSlotView, fieldId: string): string => {
    const field = current.credentialFields.find((item) => item.id === fieldId)
    return field === undefined ? fieldId : localize(field.label)
  }
  const missingNotice = (ids: readonly string[], current: ExchangeSlotView): PanelNotice => ({
    tone: 'danger',
    key: 'retrospect.settings.formMissing',
    params: { field: ids.map((id) => labelOfField(current, id)).join(t('retrospect.settings.listSeparator')) }
  })
  const onFieldChange = (fieldId: string, value: string): void => {
    setFormFields((previous) => ({ ...previous, [fieldId]: value }))
    setTestResult(null)
    setNotice(null)
    setFormNotice(null)
  }
  const onTest = async (current: ExchangeSlotView): Promise<void> => {
    const missing = missingRequiredFieldIds(formFields, current)
    if (missing.length > 0) { setFormNotice(missingNotice(missing, current)); return }
    setBusy('test')
    setNotice(null)
    setFormNotice(null)
    setTestResult(null)
    try {
      const result = await retrospectConnectionClient.testConnection({
        ...(current.connectionId === null ? { exchangeId: current.exchangeId } : { connectionId: current.connectionId }),
        fields: formFields
      })
      if (!result.ok) {
        setFormNotice(result.errorCode === 'missing-field' && result.missingFields !== undefined
          ? missingNotice(result.missingFields, current)
          : noticeForError(result.errorCode))
        return
      }
      setTestResult(result.value)
    } catch {
      setFormNotice({ tone: 'danger', key: 'retrospect.settings.operationFailed' })
    } finally {
      setBusy(null)
    }
  }
  const onSave = async (current: ExchangeSlotView): Promise<void> => {
    const missing = missingRequiredFieldIds(formFields, current)
    if (missing.length > 0) { setFormNotice(missingNotice(missing, current)); return }
    if (testResult === null || !testResult.canSave) return
    setBusy('save')
    try {
      let connectionId = current.connectionId
      if (connectionId === null) {
        const saved = await retrospectConnectionClient.saveConnection({ exchangeId: current.exchangeId })
        if (!saved.ok) { setFormNotice(noticeForError(saved.errorCode)); return }
        connectionId = saved.value.slots.find((item) => item.exchangeId === current.exchangeId)?.connectionId ?? null
        if (connectionId === null) { setFormNotice({ tone: 'danger', key: 'retrospect.settings.saveFailed' }); return }
      }
      const result = await retrospectConnectionClient.setCredentials({ connectionId, fields: formFields })
      if (!result.ok) { setFormNotice({ tone: 'danger', key: 'retrospect.settings.saveFailed' }); return }
      setState(result.value)
      setEditing(false)
      setFormFields({})
      setTestResult(null)
      setNotice(null)
      setFormNotice(null)
    } catch {
      setFormNotice({ tone: 'danger', key: 'retrospect.settings.saveFailed' })
    } finally {
      setBusy(null)
    }
  }
  const onSavedTest = async (current: ExchangeSlotView): Promise<void> => {
    if (current.connectionId === null) return
    setBusy('test')
    setNotice(null)
    setFormNotice(null)
    try {
      const result = await retrospectConnectionClient.testConnection({ connectionId: current.connectionId })
      if (!result.ok) { setFormNotice(noticeForError(result.errorCode)); return }
      setTestResult(result.value)
      await load(false)
    } catch {
      setFormNotice({ tone: 'danger', key: 'retrospect.settings.operationFailed' })
    } finally {
      setBusy(null)
    }
  }
  const runAction = async (
    action: () => Promise<Readonly<{ ok: true; value: RetrospectStateView }> | Readonly<{ ok: false; errorCode: string }>>,
    busyKey: string
  ): Promise<void> => {
    setBusy(busyKey)
    try {
      const result = await action()
      if (!result.ok) {
        setNotice(noticeForError(result.errorCode))
        await load(false)
        return
      }
      setState(result.value)
    } catch {
      setNotice({ tone: 'danger', key: 'retrospect.settings.operationFailed' })
    } finally {
      setBusy(null)
    }
  }
  const onClear = (current: ExchangeSlotView): void => {
    if (current.connectionId === null) return
    confirm({
      title: t('retrospect.settings.clearTitleFor', { exchange: localize(current.displayName) }),
      description: t('retrospect.settings.clearBody'),
      confirmLabel: t('retrospect.settings.confirmClear'),
      cancelLabel: t('retrospect.settings.cancel'),
      tone: 'danger',
      onConfirm: async () => {
        setBusy('clear')
        try {
          const result = await retrospectConnectionClient.clearCredentials({ connectionId: current.connectionId! })
          if (!result.ok) { setNotice(noticeForError(result.errorCode)); return }
          setState(result.value)
          setEditing(false)
          setFormFields({})
          setTestResult(null)
          setRemovedNotice(true)
          setNotice(null)
          setFormNotice(null)
        } catch {
          setNotice({ tone: 'danger', key: 'retrospect.settings.operationFailed' })
        } finally {
          setBusy(null)
        }
      }
    })
  }
  const onResync = (current: ExchangeSlotView): void => {
    if (current.connectionId === null) return
    confirm({
      title: t('retrospect.settings.resyncTitle'),
      description: t('retrospect.settings.resyncBody'),
      confirmLabel: t('retrospect.settings.confirmResync'),
      cancelLabel: t('retrospect.settings.cancel'),
      tone: 'default',
      onConfirm: async () => {
        await runAction(
          () => retrospectConnectionClient.resyncTrades({ connectionId: current.connectionId! }),
          'resync'
        )
      }
    })
  }

  const canEnable = slot.hasCredentials && slot.permissions.every((item) => item.status === 'available')
  const isStream = catalogEntry?.listCategory === 'implemented' && catalogEntry.sync.realtime === 'stream'
  const credentialMode = !slot.hasCredentials || editing ? 'form' : 'saved'
  const showSavedSections = slot.hasCredentials && !editing

  return <div className="retrospect-settings" ref={containerRef}>
    <h2 className="retrospect-settings__title" ref={titleRef} tabIndex={-1}>{t('retrospect.settings.title')}</h2>

    {notice !== null
      ? <InlineNotice resolveText={t} tone={notice.tone} wrap>{t(notice.key, notice.params)}</InlineNotice>
      : null}

    <section className="retrospect-settings__section" aria-label={t('retrospect.settings.connectionsLabel')}>
      <div className="retrospect-settings__section-head">
        <h3>{t('retrospect.settings.connectedGroup')} {slots.length}</h3>
        <Popover
          lines={[{ labelKey: 'retrospect.settings.connectionsInfo' }]}
          resolveText={t}
          trigger={(triggerProps) => <IconButton
            {...triggerProps}
            ariaLabelKey="retrospect.settings.infoAria"
            icon={Info}
            resolveText={t}
            size="sm" />} />
      </div>
      <div className="retrospect-settings__cards" role="group" aria-label={t('retrospect.settings.connectionsLabel')}>
        {slots.map((item) => {
          const selected = item.exchangeId === slot.exchangeId
          const summary = !item.hasCredentials
            ? t('retrospect.settings.configure')
            : item.status === 'failed' && item.failureCode !== null
              ? t(failureLabelKey(item.failureCode))
              : item.lastSuccessAt !== null
                ? t('retrospect.settings.connMetaSynced', { time: formatTime(item.lastSuccessAt, 'minute') })
                : t('retrospect.settings.neverSynced')
          return <button
            aria-pressed={selected}
            className={`retrospect-settings__card${selected ? ' retrospect-settings__card--selected' : ''}`}
            data-connection-card={item.exchangeId}
            key={item.exchangeId}
            onClick={(event) => resetForSlot(item.exchangeId, event)}
            type="button">
            <span className="retrospect-settings__card-top">
              <span className="retrospect-settings__card-check" aria-hidden="true">{selected ? <Check size={14} /> : null}</span>
              <span className="retrospect-settings__card-name">{localize(item.displayName)}</span>
              <StatusPill
                labelKey={`retrospect.settings.status.${item.status}`}
                resolveText={t}
                tone={statusTone(item.status)} />
            </span>
            <span className="retrospect-settings__card-meta">{summary}</span>
          </button>
        })}
      </div>
      <div className="retrospect-settings__waitlist">
        <div className="retrospect-settings__section-head">
          <h3>{t('retrospect.settings.waitlistTitle')} {pendingEntries.length}</h3>
        </div>
        <p className="retrospect-settings__hint">{t('retrospect.settings.waitlistDescription')}</p>
        <ul className="retrospect-settings__waitlist-rows">
          {pendingEntries.map((entry) => <li className="retrospect-settings__waitlist-row" key={entry.exchangeId}>
            <span>{localize(entry.displayName)}</span>
            <StatusPill labelKey="retrospect.settings.waitlistStatus" resolveText={t} tone="muted" />
          </li>)}
        </ul>
      </div>
    </section>

    <section className="retrospect-settings__section" aria-label={t('retrospect.settings.globalDefault')}>
      <div className="retrospect-settings__section-head">
        <h3>{t('retrospect.settings.globalDefault')}</h3>
        <span className="retrospect-settings__meta">
          {t('retrospect.settings.globalDefaultCurrent', { tier: t(`retrospect.settings.strategy.${state.syncDefaults.policy}`) })}
        </span>
      </div>
      <Segmented
        ariaLabelKey="retrospect.settings.globalDefault"
        items={STRATEGY_VALUES.map((value) => ({ value, labelKey: `retrospect.settings.strategy.${value}` }))}
        onChange={(value) => { void runAction(() => retrospectConnectionClient.setSyncPolicy({ policy: value as 'manual' | 'balanced' | 'realtime' }), 'policy') }}
        resolveText={t}
        value={state.syncDefaults.policy} />
      <p className="retrospect-settings__hint">{t(`retrospect.settings.strategy.${state.syncDefaults.policy}Desc`)}</p>
      <p className="retrospect-settings__hint">{t('retrospect.settings.globalDefaultDescription')}</p>
    </section>

    <div className="retrospect-settings__content" ref={contentRef}>
      {removedNotice && !slot.hasCredentials
        ? <InlineNotice resolveText={t} tone="info" wrap>{t('retrospect.settings.credentialsRemoved')}</InlineNotice>
        : null}
      {showSavedSections
        ? <ConnectionStatusSection
          busy={busy}
          canEnable={canEnable}
          onToggleEnabled={(enabled) => {
            if (slot.connectionId === null) return
            void runAction(
              () => retrospectConnectionClient.setConnectionEnabled({ connectionId: slot.connectionId!, enabled }),
              'enable'
            )
          }}
          slot={slot} />
        : null}
      <ExchangeCredentialSection
        busy={busy}
        egressIp={egressIp}
        editing={editing}
        firstFieldRef={firstFieldRef}
        formFields={formFields}
        key={`${slot.exchangeId}:${credentialMode}`}
        notice={formNotice}
        onCancelEdit={() => {
          setEditing(false)
          setFormFields({})
          setTestResult(null)
          setNotice(null)
          setFormNotice(null)
        }}
        onFieldChange={onFieldChange}
        onNotice={setFormNotice}
        onRequestEgressIp={() => { void requestEgressIp() }}
        onSave={() => { void onSave(slot) }}
        onTest={() => { void (slot.hasCredentials && !editing ? onSavedTest(slot) : onTest(slot)) }}
        slot={slot}
        testResult={testResult} />
      {showSavedSections
        ? <PermissionChecksSection slot={slot} />
        : null}
      {showSavedSections
        ? <ConnectionSyncSection
          busy={busy}
          isStream={isStream}
          onPolicyChange={(value) => {
            if (slot.connectionId === null) return
            void runAction(
              () => retrospectConnectionClient.setSyncPolicy({
                connectionId: slot.connectionId!,
                policy: value === 'follow' ? null : value as 'manual' | 'balanced' | 'realtime'
              }),
              'policy'
            )
          }}
          onRefresh={() => {
            if (slot.connectionId === null) return
            void runAction(() => retrospectConnectionClient.refreshSnapshot({ connectionId: slot.connectionId! }), 'refresh')
          }}
          onResync={() => onResync(slot)}
          onTradeSyncChange={(enabled) => {
            if (slot.connectionId === null) return
            void runAction(
              () => retrospectConnectionClient.setTradeSyncEnabled({ connectionId: slot.connectionId!, enabled }),
              'tradeSync'
            )
          }}
          slot={slot} />
        : null}
      {showSavedSections
        ? <CredentialActionsSection
          busy={busy}
          onClear={() => onClear(slot)}
          onStartEdit={() => {
            setEditing(true)
            setFormFields({})
            setTestResult(null)
            setNotice(null)
            setFormNotice(null)
          }} />
        : null}
    </div>
  </div>
}
