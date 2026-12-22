import { useEffect, useState } from 'react'

import type { DailyBriefingSettingsClient } from './dailyBriefingSettingsClient'

/**
 * 日报「AI 编辑」那一段的**读写**：读者可改的两样（使用 AI 编辑 / 允许补查）与它们的状态。
 *
 * 从屏幕组件里拆出来，是因为抽屉屏只借这段数据、不再渲染旧组件；脏判据也由它一处给出：
 * `dirty = 草稿 ≠ 已存值`，保存成功把基线前进，读失败没有草稿（不脏）。
 */

type AiDraft = Readonly<{
  editorialEnabled: boolean
  webSearchEnabled: boolean
  webSearchAuthorizedAt?: string
}>

export type DailyBriefingAiSettingsState = Readonly<{
  state: 'loading' | 'ready' | 'load-failed' | 'save-failed'
  saving: boolean
  save: () => Promise<boolean>
  reload: () => void
  draft: AiDraft | null
  /** True when the reader has edited something that a save would write. */
  dirty: boolean
  update: (patch: Partial<AiDraft>) => void
  webSearchSupported: boolean
  webSearchBlocked: boolean
  clearWebSearchBlocked: () => void
}>

/** Reads and writes the brief's editorial preference: on/off and WebSearch. */
export function useDailyBriefingAiSettings(input: Readonly<{
  client: Pick<DailyBriefingSettingsClient, 'getSettings' | 'saveSettings'>
  /** The host defers reading until its surface opens; default is to read immediately. */
  enabled?: boolean
}>): DailyBriefingAiSettingsState {
  const [state, setState] = useState<'loading' | 'ready' | 'load-failed' | 'save-failed'>('loading')
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<AiDraft | null>(null)
  // What was read, kept to answer "did the reader change anything".
  const [loaded, setLoaded] = useState<AiDraft | null>(null)
  const [webSearchSupported, setWebSearchSupported] = useState(false)
  const [webSearchBlocked, setWebSearchBlocked] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (input.enabled === false) return
    let active = true
    setState('loading')
    setDraft(null)
    setWebSearchBlocked(false)
    void (async () => {
      const settings = await input.client.getSettings().catch(() => undefined)
      if (!active) return
      if (!settings || settings.state !== 'available') {
        setState('load-failed')
        return
      }
      const next = {
        editorialEnabled: settings.view.settings.editorialEnabled,
        webSearchEnabled: settings.view.settings.webSearchEnabled,
        ...(settings.view.settings.webSearchAuthorizedAt ? { webSearchAuthorizedAt: settings.view.settings.webSearchAuthorizedAt } : {})
      }
      setLoaded(next)
      setDraft(next)
      setWebSearchSupported(settings.view.webSearchSupported)
      setState('ready')
    })()
    return () => { active = false }
  }, [input.client, reloadKey, input.enabled])

  return {
    state,
    saving,
    draft,
    webSearchSupported,
    webSearchBlocked,
    clearWebSearchBlocked() { setWebSearchBlocked(false) },
    dirty: Boolean(draft && loaded && JSON.stringify(draft) !== JSON.stringify(loaded)),
    update(patch) { setDraft((current) => current ? { ...current, ...patch } : current) },
    reload() { setReloadKey((count) => count + 1) },
    async save() {
      if (!draft) return false
      setSaving(true)
      try {
        // A switch that would spend requests needs a usable search provider: refuse rather than
        // save a preference the next run would silently drop.
        if (draft.webSearchEnabled && !(await webSearchReady())) {
          setWebSearchBlocked(true)
          return false
        }
        const result = await input.client.saveSettings(draft)
        if (result.state === 'available') {
          // The saved values are the new baseline: without this, a successful save followed by a
          // close would ask "discard your changes?" about edits that are already stored.
          setLoaded(draft)
          setState('ready')
          return true
        }
        setState('save-failed')
        return false
      } catch {
        setState('save-failed')
        return false
      } finally {
        setSaving(false)
      }
    }
  }
}

async function webSearchReady(): Promise<boolean> {
  const api = window.platform?.webSearch
  if (!api) return false
  try {
    const [settings, providers] = await Promise.all([api.getSettings(), api.listProviders()])
    const rows = providers as Array<{ id: string; enabled: boolean; hasApiKey: boolean }>
    const search = rows.find((row) => row.id === settings.defaultSearchProviderId)
    const fetch = rows.find((row) => row.id === settings.defaultFetchProviderId)
    return Boolean(search?.enabled && (search.id === 'fetch' || search.hasApiKey) && fetch?.enabled)
  } catch { return false }
}
