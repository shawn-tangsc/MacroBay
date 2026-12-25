import { useCallback, useRef, useState } from 'react'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
import type { NewsroomBoardRow } from './newsroomModel'

export type NewsroomPostSend = Readonly<{
  /** §9.34 正在发送的帖子 id 集合（按行独立，防连点）。 */
  sendingIds: ReadonlySet<string>
  /** §9.34 发送失败的行内错误（只留 failed / no-channel；成功/重试清除）。 */
  sendErrors: Readonly<Record<string, 'failed' | 'no-channel'>>
  sendPost: (row: NewsroomBoardRow) => void
}>

/** §9.34 列表行尾发送：按行单飞防连点，成功静默刷新；失败留成稿并记录行内错误。 */
export function useNewsroomPostSend(client: NewsroomReadClient, startSilentRefresh: () => void): NewsroomPostSend {
  const [sendingIds, setSendingIds] = useState<ReadonlySet<string>>(() => new Set<string>())
  const [sendErrors, setSendErrors] = useState<Readonly<Record<string, 'failed' | 'no-channel'>>>({})
  const sendingRef = useRef(new Set<string>())

  const sendPost = useCallback((row: NewsroomBoardRow): void => {
    const postId = row.postId
    if (sendingRef.current.has(postId)) return
    const sender = client.sendPost
    if (sender === undefined) {
      setSendErrors((previous) => previous[postId] === 'failed' ? previous : { ...previous, [postId]: 'failed' })
      return
    }
    sendingRef.current.add(postId)
    setSendingIds((previous) => {
      const next = new Set(previous)
      next.add(postId)
      return next
    })
    setSendErrors((previous) => {
      if (previous[postId] === undefined) return previous
      const next = { ...previous }
      delete next[postId]
      return next
    })
    void sender(postId).then((result) => {
      if (result.ok) {
        startSilentRefresh()
        return
      }
      if (result.code === 'already-sending') return
      setSendErrors((previous) => ({ ...previous, [postId]: result.code === 'no-channel' ? 'no-channel' : 'failed' }))
    }).catch(() => {
      setSendErrors((previous) => ({ ...previous, [postId]: 'failed' }))
    }).finally(() => {
      sendingRef.current.delete(postId)
      setSendingIds((previous) => {
        if (!previous.has(postId)) return previous
        const next = new Set(previous)
        next.delete(postId)
        return next
      })
    })
  }, [client, startSilentRefresh])

  return Object.freeze({ sendingIds, sendErrors, sendPost })
}
