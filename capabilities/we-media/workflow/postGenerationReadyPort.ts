/**
 * §9.34 成稿写口端口：生成收口成功且 finalReadyOf 为真时，把发帖行落 `ready` 并同一步把候选标 used。
 * 写口实现归发帖库（wirePostBoard 注册）；没接线时如实返回 not-wired，不偷偷自动发布。
 */
export type ReadyWriteInput = Readonly<{ workKey: string; title: string; body: string; at: number }>
export type ReadyWriteResult = 'ready' | 'already-published' | 'invalid' | 'unavailable' | 'not-wired'

let writer: ((input: ReadyWriteInput) => ReadyWriteResult) | undefined

export function setPostReadyWriter(next: ((input: ReadyWriteInput) => ReadyWriteResult) | undefined): void {
  writer = next
}

export function writePostReadyOf(input: ReadyWriteInput): ReadyWriteResult {
  if (writer === undefined) return 'not-wired'
  try {
    return writer(input)
  } catch {
    return 'unavailable'
  }
}
