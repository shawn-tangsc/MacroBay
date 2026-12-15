import type { WorkspaceTabCommandResult } from '@platform/workspace/contracts'

/**
 * 命令被拒的**逐码文案**与留痕。
 *
 * 用户 2026-12-13 报「操作被拒绝，工作区布局未改变」——这句话把八种不同的拒绝折叠成了一种，
 * 读者不知道是谁没做、为什么、再点一次有没有用，我们事后也查不出是哪一条。产品经理定的口径
 * （多因不许折叠成一个码）在这里落地：**一码一句**，句子只谈读者能做的事，错误码本身不出给读者。
 *
 * 为什么单独成文件：两处调用点（标签条的命令、分离页窗的回停靠）必须读同一张表，
 * 新加一个码时只改这里。
 */

type RejectionLabels = Readonly<{
  tabCommandRejected: string
  tabDetachLimitReached: string
  tabRejectStaleRevision: string
  tabRejectNotOwner: string
  tabRejectInvalidRequest: string
  tabRejectRegistrationMissing: string
  tabRejectTransferInProgress: string
  tabRejectMainWindowClosing: string
  tabRejectUnsupported: string
}>

/** 码 → 句子。**每个码各自一句**，没有「其余都落到通用那句」的兜底分支。 */
export function rejectionNotice(code: WorkspaceTabCommandResult['errorCode'], labels: RejectionLabels): string {
  switch (code) {
    case 'stale-revision': return labels.tabRejectStaleRevision
    case 'not-owner': return labels.tabRejectNotOwner
    case 'invalid-request': return labels.tabRejectInvalidRequest
    case 'registration-missing': return labels.tabRejectRegistrationMissing
    case 'transfer-in-progress': return labels.tabRejectTransferInProgress
    case 'main-window-closing': return labels.tabRejectMainWindowClosing
    case 'unsupported': return labels.tabRejectUnsupported
    // 分离窗口上限是既有的一句专文，继续用它（不是「其余折叠成通用那句」的兜底）。
    case 'limit-reached': return labels.tabDetachLimitReached
    default: return labels.tabCommandRejected
  }
}

/**
 * `stale-revision` 自动救一次：再发**同一条命令**一次，别的码一次都不重试。
 *
 * 为什么重发就够：命令通道在每次结果里采纳权威快照（含被拒时的 `result.snapshot`），
 * 所以第二次发出去带的已经是新的 revision——不需要调用方自己维护第二份 revision。
 *
 * **只重试一次**，第二次仍被拒就如实交回（不循环）。
 */
export async function executeWithStaleRetry(
  send: () => Promise<WorkspaceTabCommandResult>
): Promise<{ result: WorkspaceTabCommandResult; retried: boolean }> {
  const first = await send()
  if (first.status !== 'rejected' || first.errorCode !== 'stale-revision') return { result: first, retried: false }
  return { result: await send(), retried: true }
}

/**
 * 收到拒绝时该说的那句话：**先留痕，再取句子**，两件事只在这里成对出现，
 * 免得调用点漏掉其中一个（留痕漏了就等于「有提示、查不出是哪条」）。
 */
export function recordRejection(
  result: WorkspaceTabCommandResult,
  command: string,
  labels: Parameters<typeof rejectionNotice>[1],
  retried: boolean
): string {
  logRejection({ command, code: result.errorCode, revision: result.snapshot.layoutRevision, retried })
  return rejectionNotice(result.errorCode, labels)
}

/**
 * 一次拒绝的留痕：命令名、码、对象、revision、是否重试过。
 *
 * **不带用户数据**：只有键与数字。两处调用点都走这一行，格式因此只有一份；以后再看这条提示，
 * 从 app.log / 控制台就能直接定位到是哪条命令、哪次 revision 撞上的。
 */
export function logRejection(entry: {
  command: string
  code: WorkspaceTabCommandResult['errorCode']
  target?: string
  revision?: number
  retried: boolean
}): void {
  console.warn('[workspace] tab command rejected', {
    command: entry.command,
    code: entry.code ?? 'unknown',
    target: entry.target ?? null,
    revision: entry.revision ?? null,
    retried: entry.retried
  })
}
