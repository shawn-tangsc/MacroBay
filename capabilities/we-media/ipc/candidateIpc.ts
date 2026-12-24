import type { ProductIpcHandler, ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { CandidateBoardInput, CandidatePool, CandidateReadContext } from '../contracts/candidate'
import { currentCandidateReader, type CandidateReader } from '../contracts/candidateReader'
import { CANDIDATE_IPC_METHODS } from '../contracts/candidateIpcMethods'
import { currentPostCandidateSourceReadPort } from '../contracts/candidateSourcePort'

function poolOf(payload: unknown): CandidatePool | undefined | 'invalid' {
  if (payload === undefined || payload === null) return undefined
  if (typeof payload !== 'object') return 'invalid'
  const raw = (payload as Record<string, unknown>).pool
  if (raw === undefined) return undefined
  return raw === 'material' || raw === 'view' ? raw : 'invalid'
}

function idOf(payload: unknown): string | 'invalid' {
  if (payload === null || typeof payload !== 'object') return 'invalid'
  const id = (payload as Record<string, unknown>).id
  return typeof id === 'string' && id.trim() !== '' ? id : 'invalid'
}

/** §9.16 当前分：读口前取一次当时热点榜（只复用既有 readHotTopicBoard；读不到 → unchecked，不编 0/不假涨）。 */
async function readContextOf(): Promise<CandidateReadContext> {
  const source = currentPostCandidateSourceReadPort()
  if (source === undefined || typeof source.readHotTopicBoard !== 'function') return {}
  try {
    const board = await source.readHotTopicBoard()
    if (
      board !== null && typeof board === 'object'
      && (board.state === 'available' || board.state === 'empty' || board.state === 'unavailable')
    ) return { hotBoard: board }
  } catch {
    // 读不到＝unchecked（保持初评档，不编 0、不假涨）。
  }
  return {}
}

/**
 * 候选两池只读 IPC（S2）：
 * - 读口没注入 → unavailable（读不到，不画空池）；
 * - 读失败 → unavailable + unreadable 原因码；
 * - 成功 → available + 数据（空池由数据本身表示）。
 */
export function createCandidateBoardIpcHandler(reader?: CandidateReader): ProductIpcHandler {
  return async (payload) => {
    const pool = poolOf(payload)
    if (pool === 'invalid') return { state: 'rejected', reasonCode: 'request-invalid' }
    const read = reader ?? currentCandidateReader()
    if (read === undefined) return { state: 'unavailable', reasonCode: 'candidate-board-unavailable' }
    try {
      const input: CandidateBoardInput = pool === undefined ? {} : { pool }
      return { state: 'available', board: read.board(input, await readContextOf()) }
    } catch {
      return { state: 'unavailable', reasonCode: 'candidate-board-unreadable' }
    }
  }
}

export function createCandidateDetailIpcHandler(reader?: CandidateReader): ProductIpcHandler {
  return async (payload) => {
    const id = idOf(payload)
    if (id === 'invalid') return { state: 'rejected', reasonCode: 'request-invalid' }
    const read = reader ?? currentCandidateReader()
    if (read === undefined) return { state: 'unavailable', reasonCode: 'candidate-detail-unavailable' }
    try {
      return { state: 'available', candidate: read.detail(id, await readContextOf()) }
    } catch {
      return { state: 'unavailable', reasonCode: 'candidate-detail-unreadable' }
    }
  }
}

export function registerCandidateIpc(
  productId: string,
  register: ProductIpcRegistrar,
  reader?: CandidateReader
): void {
  register(productId, CANDIDATE_IPC_METHODS.candidateBoard, createCandidateBoardIpcHandler(reader))
  register(productId, CANDIDATE_IPC_METHODS.candidateDetail, createCandidateDetailIpcHandler(reader))
}
