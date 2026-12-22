import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 这里只剩「生成帖子」一条 IPC：调用方是产品页面，与窗口宿主无关，独立窗口批保留。
 * 受保护接缝提醒：`channels.ts` / `preload/index.ts` / `app.ts` 的改动必须在提交说明里给前后 IPC 面对照。
 */

/**
 * 殿/首页「生成帖子」按钮的自动投料端口（2026-12-23 用户：来源大概率经 agent 工具投递；按钮改投候选）。
 *
 * 按钮**不再直接建单/跑 11 棒**：主进程调这个由 we-media 注册的端口，由它按旧按钮同样的取数逻辑
 * 构造一条候选素材（写 `pending_gate`），等巳蛇初读与挑选。没有注册就如实回「未接线」，不假装跑过。
 */
export type PostCandidateAutoIntakeResult = Readonly<{ ok: boolean; detail: string; seconds?: number; candidateId?: string }>
export type PostCandidateAutoIntake = () => Promise<PostCandidateAutoIntakeResult>

let autoIntake: PostCandidateAutoIntake | undefined

export function setPostCandidateAutoIntake(next: PostCandidateAutoIntake | undefined): void {
  autoIntake = next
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

  // 生成帖子（改投候选）：产品侧注册了自动投料端口就转发；没注册如实回「未接线」，不假装跑过。
  ipcMain.handle(IpcChannels.agentPostGeneration, async (event) => {
    assertMainWindow(event)
    const intake = autoIntake
    if (intake === undefined) return { ok: false, step: 'unavailable', detail: '生成帖子未接线', seconds: 0 }
    try {
      const result = await intake()
      return {
        ok: result.ok,
        detail: result.detail,
        seconds: result.seconds ?? 0,
        ...(result.candidateId === undefined ? {} : { candidateId: result.candidateId })
      }
    } catch (error) {
      return {
        ok: false,
        step: 'failed',
        detail: error instanceof Error ? error.message : String(error),
        seconds: 0
      }
    }
  })
}
