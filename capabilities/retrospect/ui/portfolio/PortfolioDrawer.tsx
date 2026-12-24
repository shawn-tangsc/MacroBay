/**
 * 午马驾驶舱抽屉（B2-A）：`surfaces.portfolio-cockpit` 的唯一实现，殿里 `SurfaceHost` 与产品顶部按钮共用。
 * 平台 `SideDrawer` 包同一份 `PortfolioContent`；关闭后按 `returnFocusTo` 回到触发元素。
 */
import type { ReactElement } from 'react'

import { SideDrawer } from '@platform/ui/components/side-drawer'

import { useRetrospectText } from '../../i18n'
import { PortfolioFooter, PortfolioIdentity, PortfolioSettingsButton } from './PortfolioChrome'
import { PortfolioContent } from './PortfolioContent'
import { openPortfolioSettings, usePortfolioMeta, usePortfolioState } from './usePortfolioState'

import './portfolio.css'

export type PortfolioDrawerProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

export function PortfolioDrawer(props: PortfolioDrawerProps): ReactElement {
  const { t } = useRetrospectText()
  const { phase, state, snapshot, reload } = usePortfolioState()
  const slots = state?.slots ?? []
  const meta = usePortfolioMeta(slots)

  return <SideDrawer
    actions={<PortfolioSettingsButton onSelect={() => { openPortfolioSettings(slots) }} />}
    footer={<PortfolioFooter />}
    headerSlot={<PortfolioIdentity meta={meta} titleAs="h2" />}
    onClose={props.onClose}
    placement="right"
    title={t('retrospect.portfolio.title')}
    {...(props.returnFocusTo === undefined ? {} : { returnFocusTo: props.returnFocusTo })}>
    <PortfolioContent onRetry={reload} phase={phase} snapshot={snapshot} state={state} />
  </SideDrawer>
}
