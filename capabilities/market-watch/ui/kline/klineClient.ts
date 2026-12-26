import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import {
  MARKET_KLINE_IPC_METHODS,
  unavailableKlineResult,
  type KlineDrawingsResult,
  type KlineQueryInput,
  type MarketKlineSymbol
} from '../../kline/klineContracts'
import type { KlineQueryResult, KlineUserDrawing } from './klineModel'

const unavailableDrawings = (failureCode: string): KlineDrawingsResult => ({
  state: 'unavailable',
  drawings: [],
  aiLines: { state: 'not-integrated' },
  failureCode
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function isQueryResult(value: unknown): value is KlineQueryResult {
  if (!isRecord(value)) return false
  if (value.state !== 'available' && value.state !== 'empty' && value.state !== 'unavailable') return false
  if (typeof value.symbol !== 'string' || typeof value.interval !== 'string' || !Array.isArray(value.bars) ||
    !Array.isArray(value.gaps) || !isRecord(value.coverage) || !isRecord(value.quote)) return false
  if (value.forming !== undefined) {
    if (!isRecord(value.forming)) return false
    if (typeof value.forming.openMs !== 'number' || typeof value.forming.closeMs !== 'number' ||
      typeof value.forming.open !== 'number' || typeof value.forming.high !== 'number' ||
      typeof value.forming.low !== 'number' || typeof value.forming.close !== 'number' ||
      typeof value.forming.volume !== 'number') return false
  }
  return value.quote.state === 'available' || value.quote.state === 'unavailable'
}

function isDrawingsResult(value: unknown): value is KlineDrawingsResult {
  if (!isRecord(value) || (value.state !== 'available' && value.state !== 'unavailable')) return false
  if (!Array.isArray(value.drawings) || !isRecord(value.aiLines)) return false
  return value.aiLines.state === 'not-integrated'
}

/**
 * 渲染层打开 K 线读口与用户画线 RPC 的唯一入口。
 * 坏答案按 unavailable 返回，不让页面把坏 JSON 当数据画出来；写口按后端 available 回执判成功。
 */
export const marketKlineClient = {
  async query(input: KlineQueryInput): Promise<KlineQueryResult> {
    try {
      const raw = await invokeRegisteredMethod(MARKET_KLINE_IPC_METHODS.query, input)
      return isQueryResult(raw) ? raw : unavailableKlineResult(input, 'bad-answer', Date.now()) as KlineQueryResult
    } catch {
      return unavailableKlineResult(input, 'ipc-unavailable', Date.now()) as KlineQueryResult
    }
  },

  async listDrawings(symbol: MarketKlineSymbol): Promise<KlineDrawingsResult> {
    try {
      const raw = await invokeRegisteredMethod(MARKET_KLINE_IPC_METHODS.drawings, { action: 'list', symbol })
      return isDrawingsResult(raw) ? raw : unavailableDrawings('bad-answer')
    } catch {
      return unavailableDrawings('ipc-unavailable')
    }
  },

  async saveDrawing(drawing: KlineUserDrawing): Promise<boolean> {
    try {
      const raw = await invokeRegisteredMethod(MARKET_KLINE_IPC_METHODS.drawings, { action: 'save', drawing })
      return isRecord(raw) && raw.state === 'available'
    } catch {
      return false
    }
  },

  async deleteDrawing(id: string): Promise<boolean> {
    try {
      const raw = await invokeRegisteredMethod(MARKET_KLINE_IPC_METHODS.drawings, { action: 'delete', id })
      return isRecord(raw) && raw.state === 'available'
    } catch {
      return false
    }
  }
}

export type MarketKlineClient = typeof marketKlineClient
