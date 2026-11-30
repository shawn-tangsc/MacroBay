import { useEffect, useState } from 'react'
import { Button } from 'antd'

import type { AnalysisRunSessionRead } from '../../shared/ipc/marketAnalysisFailureClient'

/**
 * 「打开这次会话」——失败详情与成功详情共用一颗。
 *
 * 三种状态各有说法：还在查（一行状态字）、查到了（按钮，点下去调**宿主给的同一个回调**）、
 * 查不到（一句「这次没有打开这条会话」，不留空白，也不画一颗点了没反应的按钮）。
 */
export type AnalysisRunSessionEntryText = Readonly<{ open: string; aria: string; notOpened: string; loading: string }>

export function AnalysisRunSessionEntry(props: Readonly<{
  runId: string
  text: AnalysisRunSessionEntryText
  loadSession: () => Promise<AnalysisRunSessionRead>
  onOpenSession?: (sessionId: string) => void
}>): React.ReactElement {
  const [session, setSession] = useState<AnalysisRunSessionRead | 'loading'>('loading')
  useEffect(() => {
    let live = true
    // 换一条运行就重查；旧请求回来只丢弃，不改这一屏。
    setSession('loading')
    void props.loadSession().then(result => { if (live) setSession(result) }, () => { if (live) setSession({ state: 'none' }) })
    return () => { live = false }
  }, [props.runId])
  if (session === 'loading') return <p className="mi-analysis-session" role="status">{props.text.loading}</p>
  if (session.state === 'none') return <p className="mi-analysis-session mi-analysis-session--missing">{props.text.notOpened}</p>
  return <p className="mi-analysis-session">
    <Button aria-label={props.text.aria} onClick={() => props.onOpenSession?.(session.sessionId)}>{props.text.open}</Button>
  </p>
}
