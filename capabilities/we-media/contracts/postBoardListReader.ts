import type { PostBoardListData } from './postBoardList'

/**
 * 发帖两列只读读口：由 `wirePostBoard` 在打开帖子库后登记，IPC 注册在另一处取用。
 *
 * 没登记 = 读不到（handler 回 unavailable），不画成「没有记录」。
 */
export type PostBoardListReader = () => PostBoardListData

let currentReader: PostBoardListReader | undefined

export function setPostBoardListReader(reader: PostBoardListReader | undefined): void {
  currentReader = reader
}

export function currentPostBoardListReader(): PostBoardListReader | undefined {
  return currentReader
}

export function createPostBoardListReader(
  port: Readonly<{ listBoardPosts: () => PostBoardListData }>
): PostBoardListReader {
  return () => port.listBoardPosts()
}
