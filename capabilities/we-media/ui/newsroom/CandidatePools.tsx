import type { ReactElement } from 'react'

import { StateView } from '@platform/ui/components/state'

import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

export type CandidatePoolsProps = Readonly<{
  resolveText: NewsroomResolveText
}>

/**
 * 候选素材 / 候选观点两池。S1 还没有真实读口：不渲染任何候选卡、不显示 0/0 或入库数，
 * 用平台 disabled 态明确表示「未接入」（不是空、也不是读不到）；S2 接读口后再换真实三态。
 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const t = props.resolveText
  const state = (
    <StateView
      state="disabled"
      reasonCode="capability-not-wired"
      size="sm"
      productReason={{ key: 'pages.weMedia.newsroom.pool.notConnected', resolve: t }}
    />
  )
  return (
    <div className="cand-row" id="candRow">
      <div className="panel cand-panel mat-panel">
        <div className="panel-h">
          <h2>{t(newsroomKey('pool.materialTitle'))} <span>{t(newsroomKey('pool.materialSub'))}</span></h2>
          <div className="meta" />
        </div>
        <div className="cand-list" id="matPool">{state}</div>
      </div>
      <div className="panel cand-panel view-panel">
        <div className="panel-h">
          <h2>{t(newsroomKey('pool.viewTitle'))} <span>{t(newsroomKey('pool.viewSub'))}</span></h2>
          <div className="meta" />
        </div>
        <div className="cand-list" id="viewPool">{state}</div>
      </div>
    </div>
  )
}
