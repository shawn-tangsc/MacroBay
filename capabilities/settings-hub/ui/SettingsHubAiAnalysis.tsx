import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'

import { Switch } from 'antd'

import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { helpTrigger } from '@platform/ui/components/popover'
import { LoadingState } from '@platform/ui/components/loading'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { SettingsSection } from '@platform/ui/components/settings-section'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { resolveSettingsHubText } from './settingsHubText'
import type { SettingsHubPaneState } from './settingsHubTypes'

/**
 * 通用设置 · AI 分析（用户 2026-12-19 更正：「AI 分析的开启关闭，是通用的」）。
 *
 * 读写走已登记的产品服务方法 `marketAnalysis.getSettings` / `marketAnalysis.saveSettings`
 * （经 `invokeRegisteredMethod` 查生成路由，能力层不写产品 id）；与产品分析时间线的
 * `MarketAnalysisSettingsDialog` 读同一份存储。开关先改草稿，底部保存栏由抽屉壳统一给。
 */
const GET_SETTINGS_METHOD = 'marketAnalysis.getSettings'
const SAVE_SETTINGS_METHOD = 'marketAnalysis.saveSettings'

type AiAnalysisDraft = Readonly<{ enabled: boolean }>

function enabledOf(value: unknown): boolean | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const enabled = (value as { enabled?: unknown }).enabled
  return typeof enabled === 'boolean' ? enabled : undefined
}

export function SettingsHubAiAnalysis({ onState }: Readonly<{
  onState?: (state: SettingsHubPaneState) => void
}>): ReactElement {
  const language = useShellLanguage()
  const t = useCallback(
    (key: Parameters<typeof resolveSettingsHubText>[1]): string => resolveSettingsHubText(language, key),
    [language]
  )
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [saved, setSaved] = useState<AiAnalysisDraft>()
  const [draft, setDraft] = useState<AiAnalysisDraft>()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string>()

  const load = useCallback((): void => {
    setPhase('loading')
    setFailure(undefined)
    void invokeRegisteredMethod(GET_SETTINGS_METHOD)
      .then((raw) => {
        const enabled = enabledOf(raw)
        if (enabled === undefined) {
          setPhase('error')
          return
        }
        setSaved({ enabled })
        setDraft({ enabled })
        setPhase('ready')
      })
      .catch(() => { setPhase('error') })
  }, [])

  useEffect(() => { load() }, [load])

  const dirty = draft !== undefined && saved !== undefined && draft.enabled !== saved.enabled
  const save = useCallback((): void => {
    if (draft === undefined || saved === undefined || saving || draft.enabled === saved.enabled) return
    setSaving(true)
    setFailure(undefined)
    void invokeRegisteredMethod(SAVE_SETTINGS_METHOD, { enabled: draft.enabled })
      .then((raw) => {
        const enabled = enabledOf(raw)
        if (enabled === undefined || enabled !== draft.enabled) {
          setFailure(t('settingsHub.aiAnalysisSaveFailed'))
        } else {
          setSaved({ enabled })
        }
      })
      .catch(() => { setFailure(t('settingsHub.aiAnalysisSaveFailed')) })
      .finally(() => { setSaving(false) })
  }, [draft, saved, saving, t])

  const emitted = useRef<SettingsHubPaneState>({ dirty: false })
  const onStateRef = useRef(onState)
  useEffect(() => { onStateRef.current = onState })
  useEffect(() => {
    const state: SettingsHubPaneState = {
      dirty,
      saving,
      ...(failure === undefined ? {} : { failure }),
      save
    }
    emitted.current = state
    onStateRef.current?.(state)
  }, [dirty, saving, failure, save])
  useEffect(() => {
    const report = onStateRef.current
    return () => { report?.({ ...emitted.current, dirty: false }) }
  }, [])

  if (phase === 'loading') return <LoadingState fill label={t('settingsHub.loading')} />
  if (phase === 'error') {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: load }}
      reasonCode="unreadable"
      state="error" />
  }

  return <div className="settings-hub__ai-analysis" data-settings-ai-analysis="true">
    {failure === undefined ? null : <InlineNotice tone="danger">{failure}</InlineNotice>}
    <SettingsSection title={t('settingsHub.aiAnalysisTitle')} variant="flat">
      <SettingsRow
        rowClassName="settings-hub__row"
        copyClassName="settings-hub__row-label"
        controlWrapperClassName="settings-hub__row-control"
        label={<span className="settings-hub__row-label-with-info">
          <strong>{t('settingsHub.aiAnalysisEnabled')}</strong>
          {helpTrigger({ text: t('settingsHub.aiAnalysisEnabledHint') })}
        </span>}>
        <Switch
          aria-label={t('settingsHub.aiAnalysisEnabled')}
          checked={draft?.enabled ?? false}
          disabled={saving}
          onChange={(enabled) => {
            setFailure(undefined)
            setDraft((current) => current === undefined ? current : { ...current, enabled })
          }} />
      </SettingsRow>
    </SettingsSection>
  </div>
}
