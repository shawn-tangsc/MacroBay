import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 这里只剩「生成帖子」一条 IPC：调用方是产品页面，与窗口宿主无关，独立窗口批保留。
 * 受保护接缝提醒：`channels.ts` / `preload/index.ts` / `app.ts` 的改动必须在提交说明里给前后 IPC 面对照。
 */

/**
 * 殿/首页「生成帖子」按钮的候选挑选请求端口（2026-12-24 用户：生成必须手动触发）。
 *
 * 按钮不直接建单：主进程调 we-media 注册的端口，由它检查两池可挑主内容、在途请求并按需入队挑选；
 * 返回固定语义码给界面映射文案（组件不得读 detail 猜状态）。detail 只作排查，不上屏。
 */
export const POST_CANDIDATE_PICK_CODES = Object.freeze([
  'handed', 'busy', 'empty', 'unreadable', 'failed', 'not-wired'
] as const)
export type PostCandidatePickCode = typeof POST_CANDIDATE_PICK_CODES[number]
export type PostCandidatePickResult = Readonly<{ ok: boolean; code: PostCandidatePickCode; detail?: string }>
export type PostCandidatePickRequest = () => Promise<PostCandidatePickResult>

let pickRequest: PostCandidatePickRequest | undefined

export function setPostCandidatePickRequest(next: PostCandidatePickRequest | undefined): void {
  pickRequest = next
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
    const request = pickRequest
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
}
