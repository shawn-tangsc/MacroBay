/**
 * 生成帖子按钮的候选挑选请求端口（§9.13/§9.14；IPC 与频道 B 共用同一个函数/单飞锁）。
 * 固定语义码：handed（已按评分选定并起单）/busy/empty/scoring/unreadable/failed/not-wired。
 */
export const POST_CANDIDATE_PICK_CODES = Object.freeze([
  'handed', 'busy', 'empty', 'scoring', 'unreadable', 'failed', 'not-wired'
] as const)
export type PostCandidatePickCode = typeof POST_CANDIDATE_PICK_CODES[number]
export type PostCandidatePickResult = Readonly<{ ok: boolean; code: PostCandidatePickCode; detail?: string }>
export type PostCandidatePickInput = Readonly<{ readerMessage?: string }>
export type PostCandidatePickRequest = (input?: PostCandidatePickInput) => Promise<PostCandidatePickResult>

let pickRequest: PostCandidatePickRequest | undefined

export function setPostCandidatePickRequest(next: PostCandidatePickRequest | undefined): void {
  pickRequest = next
}

export function currentPostCandidatePickRequest(): PostCandidatePickRequest | undefined {
  return pickRequest
}
