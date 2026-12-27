import type { ReactElement } from 'react'

import { CrewAvatar } from './CrewAvatar'
import type { NewsroomCrewMember } from './newsroomCrewModel'
import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

export type CrewStationProps = Readonly<{
  member: NewsroomCrewMember
  memberIndex: number
  status: string
  busy: boolean
  onChain: boolean
  showChainSuffix: boolean
  chainSuffixN: number
  resolveText: NewsroomResolveText
}>

/**
 * 单个工位（用户 04:54 收紧）：只留紧凑头部（蛇形头像 + 名字 + 状态 + 岗位）。
 * 两行文字区与进度条已删；忙态只保留头像/状态点既有动效。
 */
export function CrewStation(props: CrewStationProps): ReactElement {
  const { member, memberIndex, status, busy, onChain, showChainSuffix, chainSuffixN, resolveText: t } = props
  return (
    <div
      className={`ws t-${member.id}${onChain ? ' on-chain' : ''}${busy ? ' is-busy' : ''}`}
      data-id={member.id}
      data-busy={busy ? 'true' : 'false'}
    >
      <div className="ws-top">
        <span className="glyph" style={{ animationDelay: `${memberIndex * 0.3}s` }}>
          <CrewAvatar memberId={member.id} />
        </span>
        <div className="ws-id">
          <div className="ws-name">
            {t(newsroomKey(`role.${member.id}`))}{' '}
            <span className="st"><i></i><span className="stt">{status}</span></span>
          </div>
          <div className="ws-role">
            <b>{t(newsroomKey(`crew.post.${member.id}`))}</b>
            {showChainSuffix ? t(newsroomKey('crew.chainSuffix'), { n: chainSuffixN }) : ''}
          </div>
        </div>
      </div>
    </div>
  )
}
