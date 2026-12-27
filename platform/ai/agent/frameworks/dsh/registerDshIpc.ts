import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'
import {
  POST_CANDIDATE_PICK_CODES,
  currentPostCandidatePickRequest
} from './postCandidatePickPort'

export {
  POST_CANDIDATE_PICK_CODES,
  setPostCandidatePickRequest
} from './postCandidatePickPort'
export type {
  PostCandidatePickCode,
  PostCandidatePickInput,
  PostCandidatePickRequest,
  PostCandidatePickResult
} from './postCandidatePickPort'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 这里只剩「生成帖子」一条 IPC：调用方是产品页面，与窗口宿主无关，独立窗口批保留。
 * 受保护接缝提醒：`channels.ts` / `preload/index.ts` / `app.ts` 的改动必须在提交说明里给前后 IPC 面对照。
 */

/**
 * 候选卡右键「生成帖子」的用户点名直起单端口（§9.12；与按钮五语义分开，不复用 pickRequest）。
 * 固定码：started / gone / expired / unusable / failed / not-wired；ok 仅 started 为 true。
 */
export const POST_CANDIDATE_DIRECT_CODES = Object.freeze([
  'started', 'gone', 'expired', 'unusable', 'failed', 'not-wired'
] as const)
export type PostCandidateDirectCode = typeof POST_CANDIDATE_DIRECT_CODES[number]
export type PostCandidateDirectStartResult = Readonly<{
  ok: boolean
  code: PostCandidateDirectCode
  detail?: string
}>
export type PostCandidateDirectStart = (candidateId: string) => Promise<PostCandidateDirectStartResult>

let directStart: PostCandidateDirectStart | undefined

export function setPostCandidateDirectStart(next: PostCandidateDirectStart | undefined): void {
  directStart = next
}

/**
 * 候选卡右键「删除」端口（§9.53.2）：用户手动移出池，固定码。
 * 固定码：discarded / using / gone / expired / failed / not-wired；ok 仅 discarded 为 true。
 */
export const POST_CANDIDATE_POOL_DELETE_CODES = Object.freeze([
  'discarded', 'using', 'gone', 'expired', 'failed', 'not-wired'
] as const)
export type PostCandidatePoolDeleteCode = typeof POST_CANDIDATE_POOL_DELETE_CODES[number]
export type PostCandidatePoolDeleteResult = Readonly<{
  ok: boolean
  code: PostCandidatePoolDeleteCode
  detail?: string
}>
export type PostCandidatePoolDelete = (candidateId: string) => Promise<PostCandidatePoolDeleteResult>

let poolDelete: PostCandidatePoolDelete | undefined

export function setPostCandidatePoolDelete(next: PostCandidatePoolDelete | undefined): void {
  poolDelete = next
}

export function registerDshIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  input: {
    getMainWindow: () => BrowserWindow | null
  }
): void {
  const assertMainWindow = (event: { sender: Electron.WebContents }): void => {
    const window = input.getMainWindow()
    if (window === null || event.sender !== window.webContents) throw new Error('dsh-main-window-only')
  }

  // 生成帖子（手动触发挑选）：we-media 注册了端口就转发固定语义码；没注册如实回 not-wired。
  ipcMain.handle(IpcChannels.agentPostGeneration, async (event) => {
    assertMainWindow(event)
    const request = currentPostCandidatePickRequest()
    if (request === undefined) return { ok: false, code: 'not-wired', detail: '生成帖子未接线' }
    try {
      const result = await request()
      return {
        ok: result.ok === true && result.code === 'handed',
        code: POST_CANDIDATE_PICK_CODES.includes(result.code) ? result.code : 'failed',
        ...(result.detail === undefined ? {} : { detail: result.detail })
      }
    } catch (error) {
      return {
        ok: false,
        code: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      }
    }
  })

  // 候选卡右键「生成帖子」：用户点名该候选直接起单；固定语义码，不混按钮五语义。
  ipcMain.handle(IpcChannels.agentPostGenerationCandidate, async (event, raw) => {
    assertMainWindow(event)
    const record = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : undefined
    const candidateId = typeof record?.candidateId === 'string' ? record.candidateId.trim() : ''
    if (candidateId === '') return { ok: false, code: 'failed', detail: 'candidateId' }
    const start = directStart
    if (start === undefined) return { ok: false, code: 'not-wired', detail: '生成帖子未接线' }
    try {
      const result = await start(candidateId)
      const code = POST_CANDIDATE_DIRECT_CODES.includes(result.code) ? result.code : 'failed'
      return {
        ok: code === 'started',
        code,
        ...(result.detail === undefined ? {} : { detail: result.detail })
      }
    } catch (error) {
      return {
        ok: false,
        code: 'failed',
        detail: error instanceof Error ? error.message : String(error)
      }
    }
  })

  // 候选卡右键「删除」：只转发候选 id，固定语义码；异常归 failed，不把内部原文当用户文案。
  ipcMain.handle(IpcChannels.agentPostGenerationCandidateDelete, async (event, raw) => {
    assertMainWindow(event)
    const record = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : undefined
    const candidateId = typeof record?.candidateId === 'string' ? record.candidateId.trim() : ''
    if (candidateId === '') return { ok: false, code: 'failed', detail: 'candidateId' }
    const remove = poolDelete
    if (remove === undefined) return { ok: false, code: 'not-wired' }
    try {
      const result = await remove(candidateId)
      const code = POST_CANDIDATE_POOL_DELETE_CODES.includes(result.code) ? result.code : 'failed'
      return {
        ok: code === 'discarded',
        code,
        ...(typeof result.detail === 'string' ? { detail: result.detail } : {})
      }
    } catch {
      return { ok: false, code: 'failed' }
    }
  })
}
