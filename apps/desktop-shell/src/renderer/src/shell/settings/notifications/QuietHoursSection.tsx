import { useMemo } from 'react'
import { Switch } from 'antd'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import { SettingInfoPopover } from '../SettingInfoPopover'
import {
  notificationSettingsText,
  quietHoursHintText,
  QUIET_HOURS_HINT_KEY,
  QUIET_HOURS_HINT_LABEL_KEY,
  type NotificationSettingsText
} from './notificationSettingsText'
import {
  useQuietHoursSettings,
  type QuietHoursClient,
  type QuietHoursValue
} from './useQuietHoursSettings'


/**
 * 设置 → 通知 → 免打扰时段（用户 2026-12-07：做成配置项，且**不许有预设窗口**）。
 *
 * 形态上只有三样：一个开关、开启后才出现的起止两行、以及一句提示。三条与普通表单不同的地方：
 *
 * - **关闭时收起时间输入**：关着的输入框会让人以为「填了就会生效」；
 * - **开着但没填全不写盘**，界面明说「还没生效」，而不是悄悄存一个空窗口；
 * - **起止相同按关闭保存**并提示：运行时本来就把相同起止判成「不在窗口内」，
 *   界面若还显示开启就和实际行为相反。
 */
export function QuietHoursSection(props: {
  language: AppLanguage
  client?: QuietHoursClient
}): React.ReactElement {
  const text = notificationSettingsText[props.language]
  // 默认客户端必须**稳定**：每次渲染新建一个对象，会让读取 effect 跟着重跑，读到的 state 又触发渲染
  // ——那条循环第一次跑起来就是「页面一直转圈、测试挂住」。
  const client = useMemo(
    () =>
      props.client ?? {
        getSettings: () => window.platform.settings.get(),
        updateSettings: (patch: { notifications: { quietHours: QuietHoursValue } }) =>
          window.platform.settings.update(patch)
      },
    [props.client]
  )
  const quietHours = useQuietHoursSettings(client)

  return (
    <section className="notification-group" aria-label={text.quietHoursGroup} data-quiet-hours>
      <h3 className="notification-group-title">{text.quietHoursGroup}</h3>
      {/* 抬头一句：这一屏唯一一处正文说明句，用户明确要求放在这里（不是 ⓘ）。 */}
      <p className="notification-settings-behavior" data-quiet-hours-behavior>
        {text.quietHoursBehavior}
      </p>

      {quietHours.state.status === 'loading' ? <LoadingState label={text.quietHoursLoading} /> : null}

      {quietHours.state.status === 'error' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{
            labelKey: STATE_VIEW_ACTION_KEYS.retry,
            onSelect: () => quietHours.reload()
          }}
        />
      ) : null}

      {quietHours.state.status === 'ready' ? (
        <QuietHoursRows
          text={text}
          value={quietHours.state.value}
          notice={quietHours.notice}
          onChange={(next) => void quietHours.change(next)}
        />
      ) : null}
    </section>
  )
}

function QuietHoursRows(props: {
  text: NotificationSettingsText
  value: QuietHoursValue
  notice: 'incomplete' | 'collapsed' | 'write-failed' | null
  onChange: (next: QuietHoursValue) => void
}): React.ReactElement {
  const { text, value, notice, onChange } = props
  const noticeText =
    notice === 'incomplete'
      ? text.quietHoursIncomplete
      : notice === 'collapsed'
        ? text.quietHoursCollapsed
        : notice === 'write-failed'
          ? text.quietHoursWriteFailed
          : null

  return (
    <>
      <SettingsRow
        copyClassName="notification-row-copy"
        headClassName="notification-row-head"
        label={
          <>
            <strong>{text.quietHoursRow}</strong>
            <SettingInfoPopover
              hintKey={QUIET_HOURS_HINT_KEY}
              infoLabelKey={QUIET_HOURS_HINT_LABEL_KEY}
              resolveText={(key: string) => quietHoursHintText(key, text)}
            />
          </>
        }
        rowAttributes={{ 'data-row': 'quiet-hours' }}
        rowClassName="notification-row">
        <Switch
          checked={value.enabled}
          aria-label={text.quietHoursRow}
          onChange={(next) => onChange({ ...value, enabled: next })}
          data-quiet-hours-switch
        />
      </SettingsRow>

      {/* 关着就收起：摆着一个填了也不生效的输入框，比不显示更糟。 */}
      {value.enabled ? (
        <>
          <SettingsRow
            controlWrapperClassName="notification-row-control"
            copyClassName="notification-row-copy"
            headClassName="notification-row-head"
            label={<span>{text.quietHoursStart}</span>}
            rowAttributes={{ 'data-row': 'quiet-hours-start' }}
            rowClassName="notification-row">
            <input
              aria-label={text.quietHoursStart}
              className="notification-time-input"
              data-quiet-hours-start
              onChange={(event) => onChange({ ...value, startLocalTime: event.target.value })}
              type="time"
              value={value.startLocalTime}
            />
          </SettingsRow>

          <SettingsRow
            controlWrapperClassName="notification-row-control"
            copyClassName="notification-row-copy"
            headClassName="notification-row-head"
            label={<span>{text.quietHoursEnd}</span>}
            rowAttributes={{ 'data-row': 'quiet-hours-end' }}
            rowClassName="notification-row">
            <input
              aria-label={text.quietHoursEnd}
              className="notification-time-input"
              data-quiet-hours-end
              onChange={(event) => onChange({ ...value, endLocalTime: event.target.value })}
              type="time"
              value={value.endLocalTime}
            />
          </SettingsRow>
        </>
      ) : null}

      {noticeText === null ? null : (
        <InlineNotice tone="caution">{noticeText}</InlineNotice>
      )}
    </>
  )
}
