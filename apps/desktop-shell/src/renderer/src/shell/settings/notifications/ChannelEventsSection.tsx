import { Switch } from 'antd'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { StateView } from '@platform/ui/components/state'

import { resolveChannelEventTitle } from './channelEventCopy'
import type { NotificationSettingsText } from './notificationSettingsText'
import type { NotificationSettingsClient } from './useNotificationSettingsData'
import { isChannelDeliveryReady, useChannelEventSettings } from './useChannelEventSettings'

/**
 * 平台通知设置页的「推送提醒」区：事件目录里**批准含 `channel`** 的逐条给一个开关。
 *
 * 值缺省按开；写失败保留读者选择，并在那一行说「这次没有保存上」，直到写成功或平台值一致。
 * 频道不可用（端口没装配好 / 没有可投递通道）时不禁用开关：勾选会保留，等频道能用时生效。
 */
export function ChannelEventsSection(props: {
  client: NotificationSettingsClient
  language: AppLanguage
  text: NotificationSettingsText
  delivery: { pushWired: boolean; channels: readonly unknown[] }
}): React.ReactElement | null {
  const channelEvents = useChannelEventSettings(props.client)
  const { text } = props

  if (channelEvents.status === 'loading') {
    return (
      <section className="notification-group" aria-label={text.channelEventsGroup}>
        <LoadingState layout="inline" size="sm" label={text.loading} />
      </section>
    )
  }

  if (channelEvents.status === 'error') {
    return (
      <section className="notification-group" aria-label={text.channelEventsGroup}>
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: 'ui.state.action.retry', onSelect: channelEvents.reload }}
        />
      </section>
    )
  }

  if (channelEvents.events.length === 0) return null

  const channelReady = isChannelDeliveryReady({
    pushWired: props.delivery.pushWired === true,
    channels: props.delivery.channels
  })

  return (
    <section className="notification-group" aria-label={text.channelEventsGroup} data-channel-events-group>
      <h3 className="notification-group-title">{text.channelEventsGroup}</h3>
      {channelReady ? null : (
        <InlineNotice tone="caution">
          {text.channelEventsNotReady}
        </InlineNotice>
      )}
      {channelEvents.events.map((entry) => {
        const title = resolveChannelEventTitle(entry, props.language) ?? text.channelEventFallback
        const saving = channelEvents.savingEventIds.has(entry.id)
        const failed = channelEvents.failedEventIds.has(entry.id)
        const enabled = channelEvents.values[entry.id] ?? true
        return (
          <SettingsRow
            key={entry.id}
            copyClassName="notification-row-copy"
            controlWrapperClassName="notification-row-control"
            label={<strong>{title}</strong>}
            rowAttributes={{ 'data-channel-event': entry.id }}
            rowClassName="notification-row"
          >
            {failed ? (
              <span className="notification-row-state" role="status">
                {text.writeFailed}
              </span>
            ) : null}
            <Switch
              size="small"
              checked={enabled}
              loading={saving}
              disabled={saving}
              aria-label={title}
              onChange={(next) => channelEvents.toggle(entry.id, next)}
              data-channel-event-switch={entry.id}
            />
          </SettingsRow>
        )
      })}
    </section>
  )
}
