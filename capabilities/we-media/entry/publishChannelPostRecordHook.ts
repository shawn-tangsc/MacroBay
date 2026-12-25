import type { PublishOrderRecord } from '@platform/channels/publishChannelPostCore'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { writeBackPublishedPost } from '../records/postPublishWriteBack'
import {
  SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf
} from '../candidates/streamLines'
import type { PublishBoardStore } from '../store/publishBoardStore'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/** §9.15/§9.34 发布记账 hook：四值写记录/流水；成稿失败保持 ready，旧在编失败仍 discarded。 */
export function createPublishChannelPostRecordHook(input: Readonly<{
  board: PublishBoardStore
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail'>
  log?: LogFn
}>): (record: PublishOrderRecord) => void {
  const { board } = input
  return (record) => {
    writeBackPublishedPost(input.workLog, record)
    const publishTitle = shortTitleOf(record.title)
    if (record.status === 'sent') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'published', resultParams: { title: publishTitle } })
    } else if (record.status === 'unconfirmed') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'unconfirmed', resultParams: { title: publishTitle } })
    } else if (record.status === 'no-channel') {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'publishNoChannel', resultParams: { title: publishTitle }, failure: true })
    } else {
      appendWeMediaStreamLine({ actorKey: SNAKE_STREAM_ACTOR, actionKey: 'publish', resultKey: 'publishFailed', resultParams: { title: publishTitle }, failure: true })
    }
    const published = record.status === 'sent' || record.status === 'unconfirmed'
    const previous = board.getPost(record.requestKey)
    const wasReady = previous?.state === 'ready'
    const gridVersion = previous?.version.version ?? 1
    const boardState = published ? 'published' : wasReady ? 'ready' : 'discarded'
    const title = record.title
    if (!(wasReady && !published)) {
      const filled = board.fillOpenedVersion({
        postId: record.requestKey, version: gridVersion, title,
        bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
        bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
        origin: 'writer', editor: 'writer'
      })
      if (filled === 'filled') {
        board.setPostState(record.requestKey, boardState, record.at)
      } else {
        board.createPost({ id: record.requestKey, originRef: record.requestKey, state: boardState, originKind: 'reader', now: record.at })
        board.appendVersion({
          postId: record.requestKey, version: gridVersion, title,
          bodyJson: JSON.stringify({ paragraphs: record.body.split(/\n{2,}/u) }),
          bodyText: record.body, contentHash: record.requestKey + ':' + record.at,
          origin: 'writer', editor: 'writer'
        })
      }
    }
    const attemptNo = board.attemptsOf(record.requestKey, gridVersion).length + 1
    board.appendAttempt({
      postId: record.requestKey, version: gridVersion, attemptedAt: record.at,
      channelId: 'channel:enabled-targets',
      result: published ? (record.status === 'sent' ? 'sent' : 'unconfirmed') : 'failed',
      ...(published ? {} : { failureCode: record.status }),
      attemptNo
    })
    if (published) board.markCandidatesUsedByPost(record.requestKey)
  }
}
