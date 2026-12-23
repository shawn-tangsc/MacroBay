/**
 * 待接入交易所：与已接入连接卡同一套卡片形态，只显示禁用态。
 * 不渲染任何按钮/输入/开关/可聚焦元素；行为边界（pending 不可配置/启用）不变。
 */
import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { ExchangeCatalogViewEntry } from '../contracts/exchangeCatalog'
import { useRetrospectText } from '../i18n'

export function ExchangeWaitlist(props: Readonly<{
  pendingEntries: readonly ExchangeCatalogViewEntry[]
}>): ReactElement {
  const { t, localize } = useRetrospectText()
  return (
    <div className="retrospect-settings__waitlist">
      <div className="retrospect-settings__section-head">
        <h3>{t('retrospect.settings.waitlistTitle')} {props.pendingEntries.length}</h3>
      </div>
      <p className="retrospect-settings__hint">{t('retrospect.settings.waitlistDescription')}</p>
      <ul
        aria-label={t('retrospect.settings.waitlistTitle')}
        className="retrospect-settings__cards retrospect-settings__cards--disabled retrospect-settings__waitlist-cards">
        {props.pendingEntries.map((entry) => <li
          aria-disabled="true"
          className="retrospect-settings__card retrospect-settings__card--disabled"
          data-waitlist-card={entry.exchangeId}
          key={entry.exchangeId}>
          <span className="retrospect-settings__card-top">
            <span aria-hidden="true" className="retrospect-settings__card-check" />
            <span className="retrospect-settings__card-name">{localize(entry.displayName)}</span>
            <StatusPill labelKey="retrospect.settings.waitlistStatus" resolveText={t} tone="muted" />
          </span>
          <span aria-hidden="true" className="retrospect-settings__card-meta retrospect-settings__card-meta--placeholder" />
        </li>)}
      </ul>
    </div>
  )
}
