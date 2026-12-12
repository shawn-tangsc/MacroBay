import { createHash } from 'node:crypto'

import type { PublishBoardRecorder } from './postWorkflow'
import type { ReceiptFields } from './postWorkflowPrompts'

/**
 * 投递成功后的三行留痕（`publish_post` / `publish_post_version` / `publish_delivery_attempt`）。
 *
 * 从 `postWorkflow.ts` 抽出来只为体积（那个文件到过 514 行、超 500 门禁）。
 * 两条边界原样搬过来：**投递成功后才写**；写失败**不影响已经投出去的稿**——只记一行
 * `askbot-record-absent` 日志，不重投、不撤回。
 */
export function writeDeliveredRows(input: Readonly<{
  board: PublishBoardRecorder
  requestKey: string
  channelId: string
  groupName?: string
  groupFallback: 0 | 1
  at: number
  title: string
  body: string
  paragraphs: readonly string[]
  segments: readonly Readonly<{ segment: string; start: number; end: number }>[]
  overLength: boolean
  style: string
  styleDefaulted: boolean
  personaSentencePos: number
  personaText: string
  writerId?: string
  writerFallback: 0 | 1
  /** 群里每个角色的进度（STATE 行解析结果）；没给就不写这个键。 */
  groupState?: readonly Readonly<{ name: string; status: string }>[]
  /** 群里逐条发言（一问一答留痕）：轮次、时刻、每条「发言人 · 摘要」。 */
  groupChat?: readonly Readonly<{ round: number; at: number; lines: readonly string[] }>[]
  receipt: ReceiptFields
}>): void {
  const fields = input.receipt
  const at = input.at
  const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')
  try {
    try {
      // 开单即落行之后这一行已经在库里：推进状态即可，不重插（post 只许一行）。
      if (input.board.setPostState?.(input.requestKey, 'published', at) !== 'updated') {
        input.board.createPost({
          id: input.requestKey, state: 'published', originKind: 'reader',
          ...(input.groupName === undefined ? {} : { groupName: input.groupName }),
          groupFallback: input.groupFallback, now: at
        })
      } else if (input.groupName !== undefined) {
        // 早建行那一刻群还没建，群名要在这里补上（不补，重放那一单会认不出自己的群）。
        input.board.setGroupName?.(input.requestKey, input.groupName)
      }
    } catch (error) {
      if (!String(error).includes('UNIQUE constraint failed')) throw error
    }
    const positions = {
      segments: input.segments, overLength: input.overLength, length: input.body.length,
      style: input.style, styleDefaulted: input.styleDefaulted,
      ...(input.groupState === undefined ? {} : { groupState: input.groupState }),
      ...(input.groupChat === undefined ? {} : { groupChat: input.groupChat })
    }
    const opened = input.board.appendVersion({
      postId: input.requestKey,
      version: 1,
      title: input.title,
      bodyJson: JSON.stringify({ paragraphs: input.paragraphs }),
      bodyText: input.body,
      contentHash: sha256Hex(input.body),
      segmentPositionsJson: JSON.stringify(positions),
      personaSentencePos: input.personaSentencePos,
      personaText: fields['身份'] ?? input.personaText,
      ...(input.writerId === undefined ? {} : { writer: input.writerId }),
      writerFallback: input.writerFallback,
      ...(fields['判断'] === undefined ? {} : { judgment: fields['判断'] }),
      ...(fields['爆点'] === undefined ? {} : { hookPoint: fields['爆点'] }),
      ...(fields['失效条件'] === undefined ? {} : { invalidation: fields['失效条件'] }),
      ...(fields['依据'] === undefined ? {} : { opinionSourceJson: JSON.stringify({ text: fields['依据'] }) }),
      ...(fields['反证'] === undefined ? {} : { counterEvidenceJson: JSON.stringify({ text: fields['反证'] }) }),
      origin: 'writer',
      editor: 'writer',
      now: at
    })
    // 开单即落行（2026-12-13）之后这一版已经在库里：补全它，并把投递前后的步骤留痕并进去。
    if (opened === 'existing') {
      input.board.fillOpenedVersion?.({
        postId: input.requestKey, version: 1, title: input.title,
        bodyJson: JSON.stringify({ paragraphs: input.paragraphs }),
        bodyText: input.body, contentHash: sha256Hex(input.body),
        personaSentencePos: input.personaSentencePos,
        personaText: fields['身份'] ?? input.personaText,
        ...(input.writerId === undefined ? {} : { writer: input.writerId }),
        writerFallback: input.writerFallback,
        ...(fields['判断'] === undefined ? {} : { judgment: fields['判断'] }),
        ...(fields['爆点'] === undefined ? {} : { hookPoint: fields['爆点'] }),
        ...(fields['失效条件'] === undefined ? {} : { invalidation: fields['失效条件'] }),
        ...(fields['依据'] === undefined ? {} : { opinionSourceJson: JSON.stringify({ text: fields['依据'] }) }),
        ...(fields['反证'] === undefined ? {} : { counterEvidenceJson: JSON.stringify({ text: fields['反证'] }) }),
        origin: 'writer', editor: 'writer', now: at
      })
      input.board.setVersionTraces?.(input.requestKey, 1, positions)
    }
    input.board.appendAttempt({
      postId: input.requestKey, version: 1, attemptedAt: at, channelId: input.channelId, result: 'sent', attemptNo: 1
    })
  } catch (error) {
    console.warn(JSON.stringify({
      marker: 'askbot-record-absent', requestKey: input.requestKey, status: 'delivered', record: 'absent',
      message: error instanceof Error ? error.message : String(error)
    }))
  }
}

/**
 * 成功一单的留痕入口（`postWorkflow` 只调这一行）：投递成功后才写、失败了不抛。
 *
 * 只是把那一坨参数从主文件搬过来——主文件在 500 行门禁上，参数搬运每加一次就要挤一次。
 */
export function writeDeliveredPost(input: Readonly<{
  board: PublishBoardRecorder
  requestKey: string
  channelId: string
  groupName?: string
  groupFallback: 0 | 1
  at: number
  title: string
  body: string
  paragraphs: readonly string[]
  segments: ReadonlyArray<Readonly<{ segment: string; start: number; end: number }>>
  overLength: boolean
  style: string
  styleDefaulted: boolean
  groupState?: ReadonlyArray<Readonly<{ name: string; status: string }>>
}>): void {
  writeDeliveredRows({
    board: input.board,
    requestKey: input.requestKey,
    channelId: input.channelId,
    ...(input.groupName === undefined ? {} : { groupName: input.groupName }),
    groupFallback: input.groupFallback,
    at: input.at,
    title: input.title,
    body: input.body,
    paragraphs: input.paragraphs,
    segments: input.segments,
    overLength: input.overLength,
    style: input.style,
    styleDefaulted: input.styleDefaulted,
    personaSentencePos: input.title.length + 1,
    personaText: '',
    writerFallback: 0,
    ...(input.groupState === undefined ? {} : { groupState: input.groupState }),
    receipt: {}
  })
}
