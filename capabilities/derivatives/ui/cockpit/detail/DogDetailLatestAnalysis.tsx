import type { ReactNode } from 'react'

import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { openHallTaskDetail } from '@platform/agent-hall/desktop/taskDetailOpener'

import { useDerivativesText } from '../../../i18n'
import { useDogDetailLatestAnalysis } from '../../read/useDogDetailLatestAnalysis'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import './dogDetailLatestAnalysis.css'

/**
 * 戌狗详情页「最近分析结论」卡（2026-12-25 规格 v2）：
 * 放在右侧驾驶舱最顶部、持仓名义额与资金费率之上。
 *
 * 卡内只有：面板头（状态灯 + 唯一 h2 + 右侧结论时刻）→ 结论正文（可滚动）→ 底部触发来源/状态词一行。
 * 状态矩阵见规格 §5：加载 / 读失败（可重试）/ 没有运行 / 运行中 / 失败 / 不可读（过期/别的库）/
 * 没有留下结论 / 有结论（最新一次在跑或失败时保留上一条并标明）。不画伪结论、不把读不到写成没有。
 */
export function DogDetailLatestAnalysis(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const formatTime = useShellTimeFormat()
  const { view, retry } = useDogDetailLatestAnalysis()

  let tone: CardStatusLightTone = 'muted'
  let meta: string | undefined
  let body: ReactNode
  let footer: string | undefined

  switch (view.state) {
    case 'loading':
      body = (
        <div className="la-state">
          <LoadingState layout="inline" size="sm" label={resolve('dogDetail.loading')} />
        </div>
      )
      break
    case 'error':
      tone = 'bad'
      body = (
        <div className="la-state">
          <StateView
            state="error"
            reasonCode="unreadable"
            size="md"
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: retry }}
            productTitle={{ key: 'derivatives.latestAnalysis.readErrorTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.readErrorReason', resolve }}
          />
        </div>
      )
      break
    case 'empty':
      body = (
        <div className="la-state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productTitle={{ key: 'derivatives.latestAnalysis.emptyTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.emptyReason', resolve }}
          />
        </div>
      )
      break
    case 'running':
      body = (
        <div className="la-state">
          <LoadingState layout="inline" size="sm" label={resolve('doghall.running')} />
        </div>
      )
      break
    case 'failed':
      tone = 'warn'
      body = (
        <div className="la-state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productTitle={{ key: 'derivatives.latestAnalysis.failedTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.failedReason', resolve }}
          />
        </div>
      )
      break
    case 'no-conclusion':
      tone = 'warn'
      body = (
        <div className="la-state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productTitle={{ key: 'derivatives.latestAnalysis.noConclusionTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.noConclusionReason', resolve }}
          />
        </div>
      )
      break
    case 'unreadable':
      tone = 'warn'
      body = view.bodyState === 'expired' ? (
        <div className="la-state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productTitle={{ key: 'derivatives.latestAnalysis.unreadableTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.unreadableExpiredReason', resolve }}
          />
        </div>
      ) : (
        <div className="la-state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productTitle={{ key: 'derivatives.latestAnalysis.unreadableTitle', resolve }}
            productReason={{ key: 'derivatives.latestAnalysis.unreadableUnknownReason', resolve }}
          />
        </div>
      )
      break
    case 'ready': {
      const conclusion = view.conclusion
      const stale = conclusion.running || conclusion.latestFailed
      tone = stale ? 'warn' : 'ok'
      meta = formatTime(conclusion.occurredAt, 'minute')
      const parts = [
        conclusion.triggerReason === undefined ? '' : resolve('doghall.triggerLine', { reason: conclusion.triggerReason }),
        conclusion.running ? resolve('doghall.running') : conclusion.latestFailed ? resolve('dogDetail.latestAnalysis.latestFailed') : ''
      ].filter((part) => part !== '')
      const footerLine = parts.length === 0 ? undefined : parts.join(' · ')
      // 正文区（含底部来源/状态行）是唯一可交互入口：原生按钮自带 Enter/Space；
      // 标题区（状态灯 + h2 + 时刻）保持静态，不是按钮。
      body = (
        <button
          type="button"
          className="la-body"
          aria-label={resolve('dogDetail.latestAnalysis.openDetail')}
          aria-haspopup="dialog"
          onClick={(event) => { openHallTaskDetail(conclusion.workKey, { returnFocusTo: event.currentTarget }) }}
        >
          <span className="la-paragraphs">
            {conclusion.paragraphs.map((paragraph, index) => <span key={index} className="la-paragraph">{paragraph}</span>)}
          </span>
          {footerLine === undefined ? null : <span className="la-footer">{footerLine}</span>}
        </button>
      )
      footer = undefined
      break
    }
  }

  return (
    <section className="panel" id="m-latest">
      <DogDetailPanelHead
        title={resolve('dogDetail.latestAnalysis.title')}
        tone={tone}
        {...(meta === undefined ? {} : { meta })}
      />
      {body}
      {footer === undefined ? null : <p className="la-footer">{footer}</p>}
    </section>
  )
}
