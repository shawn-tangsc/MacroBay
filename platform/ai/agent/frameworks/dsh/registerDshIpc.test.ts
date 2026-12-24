import { afterEach, describe, expect, it } from 'vitest'

import { registerDshIpc, setPostCandidatePickRequest } from './registerDshIpc'
import { IpcChannels } from '@platform/desktop/ipc/channels.ts'

/** 生成帖子按钮 IPC（手动触发挑选）：固定语义码透传；未接线/异常具名；窗口校验保留。 */
const setup = () => {
  let handler: ((event: unknown) => Promise<unknown>) | undefined
  const ipcMain = {
    handle: (channel: string, listener: (event: unknown) => Promise<unknown>) => {
      if (channel === IpcChannels.agentPostGeneration) handler = listener
    }
  }
  const webContents = { id: 'main' }
  const mainWindow = { webContents } as never
  registerDshIpc(ipcMain as never, { getMainWindow: () => mainWindow })
  const call = async (sender: { id: string } = webContents): Promise<Record<string, unknown>> => {
    if (handler === undefined) throw new Error('agentPostGeneration not registered')
    return await handler({ sender }) as Record<string, unknown>
  }
  return { call }
}

afterEach(() => { setPostCandidatePickRequest(undefined) })

describe('生成帖子按钮 IPC（手动触发挑选）', () => {
  it('未接线：回固定码 not-wired（ok=false），不假装跑过', async () => {
    setPostCandidatePickRequest(undefined)
    const { call } = setup()
    expect(await call()).toMatchObject({ ok: false, code: 'not-wired', detail: '生成帖子未接线' })
  })

  it('注册了挑选请求端口：透传 handed/empty/unreadable/busy/failed 固定码与 detail', async () => {
    for (const code of ['handed', 'empty', 'unreadable', 'busy', 'failed'] as const) {
      const detail = code === 'handed' ? undefined : `detail-${code}`
      setPostCandidatePickRequest(async () => ({
        ok: code === 'handed', code, ...(detail === undefined ? {} : { detail })
      }))
      const { call } = setup()
      expect(await call()).toMatchObject({
        ok: code === 'handed', code, ...(detail === undefined ? {} : { detail })
      })
    }
  })

  it('端口异常回具名 failed 不抛；非主窗口发来的调用仍拒绝', async () => {
    setPostCandidatePickRequest(async () => { throw new Error('store-down') })
    const { call } = setup()
    expect(await call()).toMatchObject({ ok: false, code: 'failed', detail: 'store-down' })
    await expect(call({ id: 'other' })).rejects.toThrow('dsh-main-window-only')
  })
})
