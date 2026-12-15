import { useEffect, useState } from 'react'

import { resolveConfiguredModel } from '@platform/ai/model-defaults/configuredDefaultModel'
import type { SafeModelProvider } from '@platform/ai/providers/modelProviderTypes'
import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { Popover } from '@platform/ui/components/popover'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { SettingsSection } from '@platform/ui/components/settings-section'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { Info } from 'lucide-react'
import { Button, Select, Switch } from 'antd'

import type { NewsSentimentSettingsView } from '../../../service/intelligence/schema/newsSentiment'
import { newsSentimentClient } from '../../shared/ipc/newsSentimentClient'
import { openModelSettings } from '../../shared/navigation/productShellNavigation'
import { productText } from '../../shared/i18n/productText'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import './ProcessingSettingsPanel.css'

/**
 * 配置抽屉「内容处理」那一屏：**一个区块一个圆角容器**，容器里的行不再各自带边框/底色，
 * 只用发丝线分隔（用户 2026-11-10：「所有内容，不能有个统一的圆角背景吗？」）。
 *
 * 两个区块：
 * - **翻译偏好**：一行一个字段（自动翻译 / 目标语言 / 翻译模型 / 翻译标题 / 翻译摘要 / 翻译证据摘录），
 *   末行是统计与动作合成的一行（待处理 · 失败 · 已翻译 +「翻译当前筛选结果」）；
 * - **情绪评分**：一行「情绪评分用哪个模型」——开关 + 模型下拉。
 *
 * 这一屏**自己一份实现**，不再借用设置页那张卡（那张卡每个字段一个边框盒子，和抽屉其它屏不像一套）；
 * 设置页那份原样留着，两边互不牵连。数据仍读同一份设置（翻译偏好的 hook、舆情的设置命令）。
 *
 * 四条口径：
 * - 关着只写「规则判断」，**不画灰掉的下拉**——假控件一律不许；
 * - 两处都是**即时保存**（没有草稿态、没有保存按钮），失败当场说、控件留在原值；
 * - 读不到是「未知 / 读不到」+ 原因进 ⓘ，**不落成「规则判断」**；读不到时不给写口；
 * - 行内右侧控件**左缘对齐标签列右边界**（`SettingsRow` 的口径），不是右对齐。
 */
/**
 * 屏内定位（`focus.processing.section`）：挂载时把那一块带进视野一次。
 *
 * 锚点本来就在这一屏的 DOM 上（`data-processing-section`），所以定位放在这一层：
 * 谁画的谁知道自己有几块，抽屉壳不必认识每一屏的分区。
 */
export type ProcessingSection = 'sentiment'

export function ProcessingSettingsPanel({ initialSection }: { initialSection?: ProcessingSection } = {}): React.ReactElement {
  const language = useShellLanguage()
  const copy = productText[language].pages.intelligence.portal.dashboard.configDrawer
  // 「再试一次」这一句是共用词表里的那一句（读不到与失败的下一步都指向它），不另写一条。
  const dataText = productText[language].pages.intelligence.portal.data
  const settingsText = productText[language].pages.intelligence.portal.newsSentiment.settingsModal
  // 表解析器：键 → 句子；这几个动作用的都是文案表里真实存在的完整路径。
  const resolveTextKey = useProductTextKey()
  // 只作初值、只跑一次：读者切到别的块之后，这里不再把他拽回去。
  useEffect(() => {
    if (initialSection === undefined) return undefined
    const anchor = document.querySelector<HTMLElement>(`[data-processing-section="${initialSection}"]`)
    if (anchor === null) return undefined
    anchor.scrollIntoView?.({ block: 'nearest' })
    anchor.setAttribute('data-focused', 'true')
    return () => { anchor.removeAttribute('data-focused') }
  }, [initialSection])
  const sentiment = useSentimentModelSettings()


  return <div className="config-drawer-processing" data-processing-panel="true">
    <div data-processing-section="sentiment">
    <SettingsSection title={copy.groups.sentimentScoring} variant="flat">
      {/* 两行：开关是「是否用模型判断情绪」的总开关，模型是它打开后才有的第二行。
          关着时只在开关那一行的值位写「规则判断」，不画灰掉的下拉。 */}
      <SettingsRow
        controlWrapperClassName="config-drawer__value"
        copyClassName="config-drawer__label"
        label={<>
          {copy.rows.sentimentModelSwitch}
          {sentiment.state === 'unreadable'
            ? <Popover
              content={<span>{copy.values.sentimentUnknownReason}</span>}
              trigger={(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  ariaLabelKey="pages.intelligence.portal.dashboard.configDrawer.reasonAria"
                  ariaLabelParams={{ reason: copy.values.sentimentUnknownReason }}
                  icon={Info}
                  onSelect={() => undefined}
                  resolveText={resolveTextKey}
                  size="sm"
                  variant="plain" />
              )} />
            : null}
        </>}
        rowAttributes={{ 'data-drawer-row': 'sentimentScoring' }}
        rowClassName="config-drawer__row">
        {sentiment.state === 'unreadable' ? <span>{copy.values.autoUnknown}</span> : null}
        {sentiment.state === 'ready'
          ? <Switch
            aria-label={copy.rows.sentimentModelSwitch}
            checked={sentiment.enabled}
            disabled={sentiment.saving}
            onChange={(next) => void sentiment.setEnabled(next)}
            size="small" />
          : null}
        {/* 关着时的状态词跟在开关后面，不占控件列左缘，也不把开关顶到行尾。 */}
        {sentiment.state === 'ready' && !sentiment.enabled
          ? <span>{copy.values.sentimentRuleOnly}</span>
          : null}
      </SettingsRow>
      {sentiment.state === 'ready' && sentiment.enabled
        ? <SettingsRow
          controlWrapperClassName="config-drawer__value"
          copyClassName="config-drawer__label"
          label={copy.rows.sentimentModel}
          rowAttributes={{ 'data-drawer-row': 'sentimentModel' }}
          rowClassName="config-drawer__row">
          <Select
            aria-label={copy.rows.sentimentModel}
            disabled={sentiment.saving}
            onChange={(next) => void sentiment.selectModel(String(next))}
            options={sentimentOptions(sentiment, settingsText)}
            size="small"
            value={sentiment.modelRef} />
        </SettingsRow>
        : null}
      {/* 两条只出一条：保存失败优先（红色），读不到是黄灯——读不到不是失败。 */}
      {sentiment.saveFailed
        ? <InlineNotice
          action={{ labelKey: 'pages.intelligence.portal.data.retry', onSelect: () => void sentiment.retry() }}
          resolveText={resolveTextKey}
          tone="danger">
          {settingsText.failed}
        </InlineNotice>
        : sentiment.state === 'unreadable'
          ? <InlineNotice
            action={{ labelKey: 'pages.intelligence.portal.dashboard.configDrawer.openModelService', onSelect: openModelSettings }}
            resolveText={resolveTextKey}
            tone="caution">
            {copy.unreadable}
          </InlineNotice>
          : null}
    </SettingsSection>
    </div>
  </div>
}


/** 一行一个字段：标签左、控件右，行间一条发丝线（行本身不再带边框/底色）。 */
function FieldRow(props: Readonly<{ label: string; rowKey: string; children: React.ReactNode }>): React.ReactElement {
  return <SettingsRow
    controlWrapperClassName="config-drawer__value"
    copyClassName="config-drawer__label"
    label={props.label}
    rowAttributes={{ 'data-drawer-row': props.rowKey }}
    rowClassName="config-drawer__row">
    {props.children}
  </SettingsRow>
}

/** 读不到：正文只留状态词，原因进 ⓘ（不画 0、不落成「规则判断」）。 */
function Unreadable(props: Readonly<{ reason: string }>): React.ReactElement {
  // 表解析器：不在调用点拿字面量比较（守卫第二条）。这颗的键由配置线注册后再换成真实路径。
  const resolveText = useProductTextKey()
  return <>
    <span>读不到</span>
    <Popover
      content={<span>{props.reason}</span>}
      trigger={(triggerProps) => (
        <IconButton
          {...triggerProps}
          ariaLabelKey="pages.intelligence.portal.dashboard.configDrawer.reasonAria"
          ariaLabelParams={{ reason: props.reason }}
          icon={Info}
          onSelect={() => undefined}
          resolveText={resolveText}
          size="sm"
          variant="plain" />
      )} />
  </>
}



function sentimentOptions(
  state: Extract<SentimentModelState, { state: 'ready' }>,
  settingsText: Readonly<{ fastUnset: string; followFast: string }>
): { value: string; label: string }[] {
  const models = state.providers.flatMap((provider) =>
    provider.models
      .filter((model) => model.capabilities.chat)
      .map((model) => ({ value: `${provider.id}:${model.id}`, label: `${provider.name} · ${model.name}` }))
  )
  const follow = state.defaultFastName === undefined
    ? settingsText.fastUnset
    : settingsText.followFast.replace('{name}', state.defaultFastName)
  return [{ value: '', label: follow }, ...models]
}

type SentimentModelState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'unreadable' }>
  | Readonly<{
    state: 'ready'
    enabled: boolean
    /** `providerId:modelId`；空串＝跟随快速模型（与设置里 `providerId/modelId` 留空同一含义）。 */
    modelRef: string
    providers: readonly SafeModelProvider[]
    defaultFastName?: string
  }>

type SentimentModelActions = {
  saving: boolean
  saveFailed: boolean
  setEnabled: (next: boolean) => Promise<void>
  selectModel: (ref: string) => Promise<void>
  /** 重放上一次失败的写；没有失败过就是空操作。 */
  retry: () => Promise<void>
}

/**
 * 评分模型那一格：读设置 + 两个写动作（开关、下拉）。**写失败不落成成功**——只有服务返回的
 * `NewsSentimentSettingsView` 说了算，失败就留在原值并当场提示。
 */
function useSentimentModelSettings(): SentimentModelState & SentimentModelActions {
  const [state, setState] = useState<SentimentModelState>({ state: 'loading' })
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  /** 失败的那一次写请求；「再试一次」重放它，而不是让读者把开关再拨回去。 */
  const [failedPatch, setFailedPatch] = useState<{ modelScoringEnabled?: boolean; providerId?: string; modelId?: string }>()

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const view = await newsSentimentClient.getSettings()
        const providers = await window.platform?.modelProviders?.list().catch(() => []) as SafeModelProvider[] | undefined
        if (!active) return
        setState(toSentimentModelState(view, providers ?? []))
      } catch {
        if (active) setState({ state: 'unreadable' })
      }
    })()
    return () => { active = false }
  }, [])

  const write = async (patch: { modelScoringEnabled?: boolean; providerId?: string; modelId?: string }): Promise<void> => {
    if (saving || state.state !== 'ready') return
    setSaving(true)
    setSaveFailed(false)
    try {
      const view = await newsSentimentClient.saveSettings(patch)
      setState(toSentimentModelState(view, state.providers))
    } catch {
      setFailedPatch(patch)
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return {
    ...state,
    saving,
    saveFailed,
    setEnabled: (next) => write({ modelScoringEnabled: next }),
    selectModel: (ref) => {
      const [providerId = '', modelId = ''] = ref.split(':')
      return write({ providerId, modelId })
    },
    retry: () => (failedPatch === undefined ? Promise.resolve() : write(failedPatch))
  }
}

function toSentimentModelState(
  view: NewsSentimentSettingsView,
  providers: readonly SafeModelProvider[]
): SentimentModelState {
  const defaultFastName = view.defaultFastModel?.name
  if (!view.settings.modelScoringEnabled) {
    return { state: 'ready', enabled: false, modelRef: '', providers, defaultFastName }
  }
  const { resolution } = view
  if (resolution.source === 'platform-fast') {
    return { state: 'ready', enabled: true, modelRef: '', providers, defaultFastName }
  }
  if (resolution.source === 'explicit') {
    const provider = providers.find((candidate) => candidate.id === resolution.providerId)
    const model = provider?.models.find((candidate) => candidate.id === resolution.modelId)
    // 选了模型却翻不出名字（供应商停用、模型下架）：说「读不到」，不冒充跟随、也不显示裸 id。
    if (model === undefined) return { state: 'unreadable' }
    return {
      state: 'ready',
      enabled: true,
      modelRef: `${resolution.providerId ?? ''}:${resolution.modelId ?? ''}`,
      providers,
      defaultFastName
    }
  }
  return { state: 'unreadable' }
}
