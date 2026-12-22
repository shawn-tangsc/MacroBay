/**
 * 午马隐藏页外壳（N49，B2-A）：路由级全屏页面，不套 `SideDrawer`/遮罩；居中 760 单框 pane，
 * 内容与抽屉共用同一份 `PortfolioContent`/页头/页脚。进入页面时焦点落在 `h1` 标题（不设焦点陷阱）。
 */
import type { ReactElement } from 'react'
import { useEffect, useRef } from 'react'

import { PortfolioFooter, PortfolioIdentity, PortfolioSettingsButton } from './PortfolioChrome'
import { PortfolioContent } from './PortfolioContent'
import { openPortfolioSettings, usePortfolioMeta, usePortfolioState } from './usePortfolioState'

import './portfolio.css'

export function PortfolioPage(): ReactElement {
  const { phase, state, reload } = usePortfolioState()
  const slots = state?.slots ?? []
  const meta = usePortfolioMeta(slots)
  const titleRef = useRef<HTMLHeadingElement | null>(null)

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  return <div className="retrospect-portfolio-page" data-retrospect-portfolio-page="true">
    <div className="retrospect-portfolio-page__pane">
      <header className="retrospect-portfolio__header">
        <PortfolioIdentity meta={meta} titleAs="h1" titleRef={titleRef} />
        <PortfolioSettingsButton onSelect={() => { openPortfolioSettings(slots) }} />
      </header>
      <div className="retrospect-portfolio__body">
        <PortfolioContent onRetry={reload} phase={phase} state={state} />
      </div>
      <footer className="retrospect-portfolio__page-footer">
        <PortfolioFooter />
      </footer>
    </div>
  </div>
}
