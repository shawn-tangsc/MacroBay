import type { ReactElement } from 'react'

import { CrewAvatar } from './CrewAvatar'
import type { CrewLine, NewsroomCrewMember } from './newsroomCrewModel'
import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

export type CrewStationProps = Readonly<{
  member: NewsroomCrewMember
  memberIndex: number
  status: string
  lines: readonly CrewLine[]
  busy: boolean
  showChainSuffix: boolean
  resolveText: NewsroomResolveText
}>

/**
 * 单个工位：蛇形头像（跟随工位 --c）+ 名字 + 状态 + 岗位 + 两行真实文字区 + 进度槽。
 * 只有真实当前棒负责人才有忙态与进度动画；空闲/读不到时槽是空的、无 caret、无字徽循环。
 */
export function CrewStation(props: CrewStationProps): ReactElement {
  const { member, memberIndex, status, lines, busy, showChainSuffix, resolveText: t } = props
  return (
    <div
      className={`ws t-${member.id}${showChainSuffix ? ' on-chain' : ''}${busy ? ' is-busy' : ''}`}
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
            {showChainSuffix ? t(newsroomKey('crew.chainSuffix')) : ''}
          </div>
        </div>
      </div>
      <div className="ws-lines">
        {lines.map((line, lineIndex) => (
          <div className="ln" key={`${line.labelKey}-${lineIndex}`}>
            <span className="lb">{t(line.labelKey)}：</span>{line.value}
          </div>
        ))}
      </div>
      <div className="meter">
        <i style={{ animationDelay: `${memberIndex * 0.35}s`, animationDuration: `${2.1 + memberIndex * 0.25}s` }} />
      </div>
    </div>
  )
}
