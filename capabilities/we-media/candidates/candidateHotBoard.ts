import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceHotTopicBoard
} from '../contracts/candidateSourcePort'

/** §9.16 读口前取一次当时热点榜（只复用既有 readHotTopicBoard；读不到 → unavailable＝unchecked）。 */
export async function readHotBoardForCandidates(): Promise<PostCandidateSourceHotTopicBoard> {
  const sourcePort = currentPostCandidateSourceReadPort()
  if (sourcePort === undefined || typeof sourcePort.readHotTopicBoard !== 'function') {
    return Object.freeze({ state: 'unavailable' as const, reason: 'hot-topic-reader-unwired' })
  }
  try {
    const board = await sourcePort.readHotTopicBoard()
    if (
      board !== null && typeof board === 'object'
      && (board.state === 'available' || board.state === 'empty' || board.state === 'unavailable')
    ) return board
    return Object.freeze({ state: 'unavailable' as const, reason: 'hot-topic-read-failed' })
  } catch (error) {
    return Object.freeze({
      state: 'unavailable' as const,
      reason: error instanceof Error ? error.message : String(error)
    })
  }
}
