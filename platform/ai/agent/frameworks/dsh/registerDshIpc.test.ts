import { describe, expect, it } from 'vitest'

import { registerDshIpc, setPostCandidateAutoIntake } from './registerDshIpc'
import { IpcChannels } from '@platform/desktop/ipc/channels.ts'

/** 生成帖子按钮 IPC（S4 改投候选）：只转发给 we-media 的自动投料端口；未接线如实说；窗口校验保留。 */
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

describe('生成帖子按钮 IPC（S4：改投候选，不直接建单）', () => {
  it('未接线：如实回未接线（ok=false、step=unavailable），不假装跑过', async () => {
    setPostCandidateAutoIntake(undefined)
    const { call } = setup()
    const result = await call()
    expect(result).toMatchObject({ ok: false, step: 'unavailable', detail: '生成帖子未接线', seconds: 0 })
  })

  it('注册了自动投料端口：转发结果（ok/detail/candidateId），端口异常回具名失败不抛', async () => {
    setPostCandidateAutoIntake(async () => ({ ok: true, detail: '已提交，待巳蛇初读。候选 id：cand-7', seconds: 0, candidateId: 'cand-7' }))
    const { call } = setup()
    expect(await call()).toMatchObject({ ok: true, detail: '已提交，待巳蛇初读。候选 id：cand-7', candidateId: 'cand-7' })

    setPostCandidateAutoIntake(async () => { throw new Error('取新闻失败') })
    expect(await call()).toMatchObject({ ok: false, step: 'failed', detail: '取新闻失败', seconds: 0 })
  })

  it('非主窗口发来的调用仍拒绝（dsh-main-window-only）', async () => {
    setPostCandidateAutoIntake(async () => ({ ok: true, detail: 'x' }))
    const { call } = setup()
    await expect(call({ id: 'other' })).rejects.toThrow('dsh-main-window-only')
  })
})
