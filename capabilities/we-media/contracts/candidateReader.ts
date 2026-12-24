import type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateDetail,
  CandidateReadContext
} from './candidate'

/**
 * 候选池只读端口（S2）：由 `wirePostBoard` 在打开帖子库后登记；
 * IPC 层拿不到读口 = unavailable（读不到），不画成空池。
 */
export type CandidateReader = Readonly<{
  board: (input?: CandidateBoardInput, context?: CandidateReadContext) => CandidateBoardData
  detail: (id: string, context?: CandidateReadContext) => CandidateDetail | null
}>

let currentReader: CandidateReader | undefined

export function setCandidateReader(reader: CandidateReader | undefined): void {
  currentReader = reader
}

export function currentCandidateReader(): CandidateReader | undefined {
  return currentReader
}

export function createCandidateReader(port: Readonly<{
  candidateBoard: (input?: CandidateBoardInput, context?: CandidateReadContext) => CandidateBoardData
  candidateDetail: (id: string, context?: CandidateReadContext) => CandidateDetail | null
}>): CandidateReader {
  return Object.freeze({
    board: (input, context) => port.candidateBoard(input, context),
    detail: (id, context) => port.candidateDetail(id, context)
  })
}
