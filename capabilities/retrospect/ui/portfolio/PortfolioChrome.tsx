/**
 * 驾驶舱入口的共享页头/页脚（B2-A）：抽屉与隐藏页同用一份，只换标题层级。
 */
import type { ReactElement, RefObject } from 'react'

import { Lock, Settings } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'

import { useRetrospectText } from '../../i18n'
import { RETROSPECT_AGENT_AVATAR_URL } from '../agentAvatar'

import './portfolio.css'

export function PortfolioIdentity(props: Readonly<{
  titleAs: 'h1' | 'h2'
  meta: string
  titleRef?: RefObject<HTMLHeadingElement | null>
}>): ReactElement {
  const { t } = useRetrospectText()
  const title = t('retrospect.portfolio.title')
  return <div className="retrospect-portfolio__identity">
    <img alt="" aria-hidden="true" className="retrospect-portfolio__avatar" src={RETROSPECT_AGENT_AVATAR_URL} />
    <div className="retrospect-portfolio__titles">
      {props.titleAs === 'h1'
        ? <h1 className="retrospect-portfolio__title" ref={props.titleRef} tabIndex={-1}>{title}</h1>
        : <h2 className="retrospect-portfolio__title">{title}</h2>}
      <div className="retrospect-portfolio__meta">{props.meta}</div>
    </div>
  </div>
}

export function PortfolioSettingsButton(props: Readonly<{ onSelect: () => void }>): ReactElement {
  const { t } = useRetrospectText()
  return <IconButton
    ariaLabelKey="retrospect.settings.title"
    icon={Settings}
    onSelect={props.onSelect}
    resolveText={t}
    size="sm" />
}

export function PortfolioFooter(): ReactElement {
  const { t } = useRetrospectText()
  return <div className="retrospect-portfolio__footer">
    <Lock aria-hidden="true" size={12} />
    <span>{t('retrospect.portfolio.footer')}</span>
  </div>
}
