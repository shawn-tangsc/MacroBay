import { useCallback, useEffect, useId, useMemo, useState } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { SettingsSection } from '@platform/ui/components/settings-section'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { Info } from 'lucide-react'
import { Input } from 'antd'

import {
  interestTopicLinesOf,
  newsInterestProfilePolicy
} from '../contracts/newsInterestProfile'
import { createNewsInterestProfileClient } from './newsInterestProfileClient'
import { resolveNewsSentimentSettingsText } from './newsSentimentSettingsText'
import './interestProfileSettings.css'

const client = createNewsInterestProfileClient()

type SaveSnapshot = Readonly<{ topics: string; threshold: number }>

function isThresholdText(text: string): number | undefined {
  const raw = text.trim()
  if (!/^\d+$/u.test(raw)) return undefined
  const value = Number(raw)
  if (value < newsInterestProfilePolicy.minThreshold || value > newsInterestProfilePolicy.maxThreshold) return undefined
  return value
}

/**
 * 情报黑市设置 · 关注方向（r57 P1-3，2026-12-25）。
 *
 * 口径（产品 PRD §2.2 / 界面设计规格 §2）：
 * - 「我关注的方向」多行框：一行一个方向，trim / 去空行 / 去重后 ≤20 个方向；>20 框下校验、不保存；
 * - 「关注门槛」1–10 整数默认 5，仅方向非空时显示/生效；非法行内校验、不保存、保留输入；
 * - 清空方向即关闭（无总开关、无已启用角标）；清空只关闭，不重置已存门槛，再次填写沿用；
 * - 失焦即时保存、不显示「已保存」；失败在区块下提示并保留输入，下一次失焦/修改重试；
 * - 校验不通过时不发保存请求；加载/读失败走平台 `LoadingState` / `StateView`。
 */
export function InterestProfileSettings(): React.ReactElement {
  const language = useShellLanguage()
  const t = useCallback((key: string, params?: Readonly<Record<string, string | number>>) =>
    resolveNewsSentimentSettingsText(language, key, params), [language])
  const resolveText = useCallback((key: string): string => t(key), [t])
  const topicsId = useId()
  const thresholdId = useId()
  const topicsErrorId = useId()
  const thresholdErrorId = useId()

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [topicsText, setTopicsText] = useState('')
  const [thresholdText, setThresholdText] = useState(String(newsInterestProfilePolicy.defaultThreshold))
  const [storedThreshold, setStoredThreshold] = useState<number>(newsInterestProfilePolicy.defaultThreshold)
  const [lastSaved, setLastSaved] = useState<SaveSnapshot>()
  const [saveFailed, setSaveFailed] = useState(false)

  const load = useCallback(() => {
    setStatus('loading')
    setSaveFailed(false)
    void client.getProfile().then((profile) => {
      const topics = profile.topics.join('\n')
      setTopicsText(topics)
      setThresholdText(String(profile.threshold))
      setStoredThreshold(profile.threshold)
      setLastSaved({ topics, threshold: profile.threshold })
      setStatus('ready')
    }).catch(() => { setStatus('error') })
  }, [])

  useEffect(() => { load() }, [load])

  const parsedTopics = useMemo(() => interestTopicLinesOf(topicsText), [topicsText])
  const topicsNonEmpty = parsedTopics.length > 0
  const tooMany = parsedTopics.length > newsInterestProfilePolicy.maxTopics
  const thresholdValue = topicsNonEmpty ? isThresholdText(thresholdText) : undefined
  const thresholdInvalid = topicsNonEmpty && thresholdValue === undefined

  const save = useCallback((nextTopicsText: string, nextThresholdText: string): void => {
    const lines = interestTopicLinesOf(nextTopicsText)
    if (lines.length > newsInterestProfilePolicy.maxTopics) return
    let threshold = storedThreshold
    if (lines.length > 0) {
      const value = isThresholdText(nextThresholdText)
      if (value === undefined) return
      threshold = value
    }
    const normalized = lines.join('\n')
    if (lastSaved !== undefined && lastSaved.topics === normalized && lastSaved.threshold === threshold) return
    setSaveFailed(false)
    void client.saveProfile({ topics: nextTopicsText, threshold }).then((profile) => {
      setStoredThreshold(profile.threshold)
      setLastSaved({ topics: profile.topics.join('\n'), threshold: profile.threshold })
    }).catch(() => { setSaveFailed(true) })
  }, [lastSaved, storedThreshold])

  const onTopicsChange = (value: string): void => {
    setSaveFailed(false)
    setTopicsText(value)
    // 清空方向即关闭：门槛行隐藏、校验句清除，并回到已存门槛（再次填写沿用已存值）。
    if (interestTopicLinesOf(value).length === 0) setThresholdText(String(storedThreshold))
  }

  const onThresholdChange = (value: string): void => {
    setSaveFailed(false)
    setThresholdText(value)
  }

  const rootClassName = 'intelligence-interest-settings'

  if (status === 'loading') {
    return <div className={rootClassName} data-intelligence-settings="interest-profile">
      <LoadingState fill label={t('settings.intelligenceSources.loading')} />
    </div>
  }
  if (status === 'error') {
    return <div className={rootClassName} data-intelligence-settings="interest-profile">
      <StateView
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: load }}
        reasonCode="unreadable"
        state="error"
      />
    </div>
  }

  return <div className={rootClassName} data-intelligence-settings="interest-profile">
    <SettingsSection
      title={t('settings.intelligenceInterest.title')}
      variant="flat"
      info={<Popover
        labelKey="settings.intelligenceInterest.info"
        resolveText={resolveText}
        trigger={(triggerProps) => <IconButton
          {...triggerProps}
          ariaLabelKey="settings.intelligenceInterest.infoAria"
          icon={Info}
          resolveText={resolveText}
          size="sm"
          variant="plain"
        />}
      />}>
      <SettingsRow
        rowClassName="interest-settings-row"
        copyClassName="interest-settings-label"
        controlWrapperClassName="interest-settings-control"
        label={<label htmlFor={topicsId}>{t('settings.intelligenceInterest.topics.label')}</label>}>
        <div className="interest-topics-body">
          <Input.TextArea
            aria-describedby={tooMany ? topicsErrorId : undefined}
            aria-invalid={tooMany ? true : false}
            className="interest-topics-input"
            id={topicsId}
            maxLength={newsInterestProfilePolicy.maxChars}
            onBlur={() => save(topicsText, thresholdText)}
            onChange={(event) => onTopicsChange(event.target.value)}
            placeholder={t('settings.intelligenceInterest.topics.placeholder')}
            rows={3}
            value={topicsText}
          />
          <div className="interest-field-meta">
            <span>{t('settings.intelligenceInterest.topics.counter', {
              chars: topicsText.length,
              topics: parsedTopics.length
            })}</span>
          </div>
          {tooMany ? <p className="interest-field-error" id={topicsErrorId}>{t('settings.intelligenceInterest.topics.tooMany')}</p> : null}
        </div>
      </SettingsRow>
      {topicsNonEmpty ? <SettingsRow
        rowClassName="interest-settings-row"
        copyClassName="interest-settings-label"
        controlWrapperClassName="interest-settings-control"
        label={<label htmlFor={thresholdId}>{t('settings.intelligenceInterest.threshold.label')}</label>}>
        <div className="interest-threshold-body">
          <Input
            aria-describedby={thresholdInvalid ? thresholdErrorId : undefined}
            aria-invalid={thresholdInvalid ? true : false}
            className="interest-threshold-input"
            id={thresholdId}
            max={newsInterestProfilePolicy.maxThreshold}
            min={newsInterestProfilePolicy.minThreshold}
            onBlur={() => save(topicsText, thresholdText)}
            onChange={(event) => onThresholdChange(event.target.value)}
            step={1}
            type="number"
            value={thresholdText}
          />
          {thresholdInvalid ? <p className="interest-field-error" id={thresholdErrorId}>{t('settings.intelligenceInterest.threshold.invalid')}</p> : null}
        </div>
      </SettingsRow> : null}
      {saveFailed ? <div className="interest-save-failure">
        <InlineNotice tone="danger">{t('settings.intelligenceInterest.saveFailed')}</InlineNotice>
      </div> : null}
    </SettingsSection>
  </div>
}
