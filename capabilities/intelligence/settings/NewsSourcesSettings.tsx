import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  BusinessSettingsContent,
  notifySettingsRevision,
  SourcesUiProvider,
  toSaveProfileInput,
  upsertProfile
} from '@capabilities/data-sources/ui'
import type { IntelligenceSourceProfile, SettingsView } from '@capabilities/data-sources'

import { createNewsSourcesSettingsClient } from './newsSourcesClient'
import { newsProviderNamesBySource, newsSourceEnabledById } from './newsSourcesModel'
import { createNewsSourcesRuntime } from './newsSourcesRuntime'
import { newsSentimentSourceNames, resolveNewsSentimentSettingsText } from './newsSentimentSettingsText'
import { useNewsSourceCadence } from './useNewsSourceCadence'

/**
 * intelligence 设置面 · **舆情源项配置**（2026-12-19 S2）。
 *
 * `NEWS_SENTIMENT_SOURCE_IDS` 里全部新闻源（含 X 长文）的开关与采集频率档：与旧「业务设置 → 舆情」
 * 屏同一份数据、同一份渲染（复用 data-sources 的通用展示件），写入走同一批方法与 payload：
 * `intelligence.readCellEnabled` / `intelligence.setCellEnabled`（`{ cellId, enabled }`）与
 * `intelligenceSources.saveProfile`（`toSaveProfileInput` 同一份形状）。
 */
export function NewsSourcesSettings(): ReactElement {
  const language = useShellLanguage()
  const resolveText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveNewsSentimentSettingsText(language, key, params),
    [language]
  )
  const client = useMemo(() => createNewsSourcesSettingsClient(), [])
  const runtime = useMemo(() => createNewsSourcesRuntime(resolveText), [resolveText])

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [view, setView] = useState<SettingsView>()
  const [profiles, setProfiles] = useState<readonly IntelligenceSourceProfile[]>([])
  const [cellEnabled, setCellEnabled] = useState<Readonly<Record<string, boolean>>>({})
  const [saveFailure, setSaveFailure] = useState(false)

  const load = useCallback(() => {
    setStatus('loading')
    void Promise.all([client.readSettingsView(), client.listProfiles(), client.readCellEnabled()])
      .then(([nextView, nextProfiles, nextCells]) => {
        setView(nextView)
        setProfiles(nextProfiles)
        setCellEnabled(nextCells)
        setStatus('ready')
      })
      .catch(() => { setStatus('error') })
  }, [client])

  useEffect(() => { load() }, [load])

  const cadence = useNewsSourceCadence()
  const providerNamesBySource = useMemo(() => newsProviderNamesBySource(view as never), [view])
  const sourceEnabled = useMemo(() => newsSourceEnabledById(view as never), [view])

  const presetValues: Record<string, string> = {}
  const builtinCadence = new Set<string>()
  for (const group of view?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) {
        if (!source.enabled || source.visibility === 'pending' || source.unavailable !== undefined) continue
        if (source.collectionOwner === 'product' || (source as { collection?: string }).collection === 'none') {
          builtinCadence.add(source.sourceId)
          continue
        }
        const profile = profiles.find((entry) => entry.sourceId === source.sourceId)
        if (profile !== undefined) presetValues[source.sourceId] = profile.collectionPreset
      }
    }
  }

  const onPresetChange = (sourceId: string, preset: string): void => {
    const base = profiles.find((profile) => profile.sourceId === sourceId)
    if (base === undefined) return
    const next: IntelligenceSourceProfile = { ...base, collectionPreset: preset as never }
    setProfiles((current) => upsertProfile([...current], next))
    setSaveFailure(false)
    void client.saveProfile(toSaveProfileInput(next)).then(
      (detail) => {
        setProfiles((current) => upsertProfile([...current], detail.profile))
        notifySettingsRevision('sources', 'intelligence-news-sources')
      },
      () => {
        setProfiles((current) => upsertProfile([...current], base))
        setSaveFailure(true)
      }
    )
  }

  const onCellToggle = (cellId: string, enabled: boolean): void => {
    setCellEnabled((current) => ({ ...current, [cellId]: enabled }))
    void client.writeCellEnabled(cellId, enabled).then(
      () => { notifySettingsRevision('sources', 'intelligence-news-sources-cell') },
      () => undefined
    )
  }

  if (status === 'loading') {
    return <div className="intelligence-news-sources" data-intelligence-settings="news-sources">
      <LoadingState label={resolveText('settings.intelligenceSources.loading')} fill />
    </div>
  }
  if (status === 'error' || view === undefined) {
    return <div className="intelligence-news-sources" data-intelligence-settings="news-sources">
      <StateView
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: load }}
        reasonCode="unreadable"
        state="error"
      />
    </div>
  }

  return <div className="intelligence-news-sources" data-intelligence-settings="news-sources">
    {saveFailure
      ? <div className="intelligence-notification-form-note" role="status">
        {resolveText('settings.intelligenceSources.saveFailed')}
      </div>
      : null}
    <SourcesUiProvider runtime={runtime}>
      <BusinessSettingsContent
        business="sentiment"
        resolveText={resolveText}
        sourceNames={newsSentimentSourceNames[language]}
        providerNamesBySource={providerNamesBySource}
        isCellEnabled={(cellId) => cellEnabled[cellId]}
        onCellToggle={onCellToggle}
        isSourceEnabled={(sourceId) => sourceEnabled.get(sourceId)}
        presets={presetValues}
        onPresetChange={onPresetChange}
        builtinCadence={builtinCadence}
        cadence={cadence.bySource}
        cadenceAvailable={cadence.available}
      />
    </SourcesUiProvider>
  </div>
}
