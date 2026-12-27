import { afterEach, describe, expect, it } from 'vitest'

import {
  registerDshIpc,
  setPostCandidateDirectStart,
  setPostCandidatePickRequest,
  setPostCandidatePoolDelete
} from './registerDshIpc'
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

afterEach(() => {
  setPostCandidatePickRequest(undefined)
  setPostCandidateDirectStart(undefined)
  setPostCandidatePoolDelete(undefined)
})

describe('生成帖子按钮 IPC（手动触发挑选）', () => {
  it('未接线：回固定码 not-wired（ok=false），不假装跑过', async () => {
    setPostCandidatePickRequest(undefined)
    const { call } = setup()
    expect(await call()).toMatchObject({ ok: false, code: 'not-wired', detail: '生成帖子未接线' })
  })

  it('注册了挑选请求端口：透传 handed/scoring/empty/unreadable/busy/failed 固定码与 detail', async () => {
    for (const code of ['handed', 'scoring', 'empty', 'unreadable', 'busy', 'failed'] as const) {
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

describe('候选卡右键「生成帖子」IPC（用户点名直起单，§9.12）', () => {
  const setupDirect = () => {
    let handler: ((event: unknown, raw?: unknown) => Promise<unknown>) | undefined
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, raw?: unknown) => Promise<unknown>) => {
        if (channel === IpcChannels.agentPostGenerationCandidate) handler = listener
      }
    }
    const webContents = { id: 'main' }
    const mainWindow = { webContents } as never
    registerDshIpc(ipcMain as never, { getMainWindow: () => mainWindow })
    const call = async (raw?: unknown, sender: { id: string } = webContents): Promise<Record<string, unknown>> => {
      if (handler === undefined) throw new Error('agentPostGenerationCandidate not registered')
      return await handler({ sender }, raw) as Record<string, unknown>
    }
    return { call }
  }

  it('未接线回 not-wired；入参只收非空 candidateId，缺失回 failed；非主窗口拒绝', async () => {
    const { call } = setupDirect()
    expect(await call({ candidateId: 'cand-1' })).toMatchObject({ ok: false, code: 'not-wired' })
    expect(await call({ candidateId: '  ' })).toMatchObject({ ok: false, code: 'failed' })
    expect(await call({})).toMatchObject({ ok: false, code: 'failed' })
    await expect(call({ candidateId: 'cand-1' }, { id: 'other' })).rejects.toThrow('dsh-main-window-only')
  })

  it('透传六种固定码，ok 仅 started；未知码归一 failed；异常回 failed；端口只收到 candidateId', async () => {
    const seen: string[] = []
    for (const code of ['started', 'gone', 'expired', 'unusable', 'failed', 'not-wired'] as const) {
      setPostCandidateDirectStart(async (candidateId) => {
        seen.push(candidateId)
        return { ok: code === 'started', code, ...(code === 'started' ? {} : { detail: `d-${code}` }) }
      })
      const { call } = setupDirect()
      expect(await call({ candidateId: ' cand-1 ' })).toMatchObject({
        ok: code === 'started', code, ...(code === 'started' ? {} : { detail: `d-${code}` })
      })
    }
    expect(seen.every((id) => id === 'cand-1')).toBe(true)
    setPostCandidateDirectStart(async () => ({ ok: true, code: 'bogus' as never }))
    const { call } = setupDirect()
    expect(await call({ candidateId: 'cand-1' })).toMatchObject({ ok: false, code: 'failed' })
    setPostCandidateDirectStart(async () => { throw new Error('boom') })
    expect(await call({ candidateId: 'cand-1' })).toMatchObject({ ok: false, code: 'failed', detail: 'boom' })
  })
})


describe('候选卡右键「删除」IPC（§9.53.2）', () => {
  const setupDelete = () => {
    const channels: string[] = []
    let handler: ((event: unknown, raw?: unknown) => Promise<unknown>) | undefined
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, raw?: unknown) => Promise<unknown>) => {
        channels.push(channel)
        if (channel === IpcChannels.agentPostGenerationCandidateDelete) handler = listener
      }
    }
    const webContents = { id: 'main' }
    const mainWindow = { webContents } as never
    registerDshIpc(ipcMain as never, { getMainWindow: () => mainWindow })
    const call = async (raw?: unknown, sender: { id: string } = webContents): Promise<Record<string, unknown>> => {
      if (handler === undefined) throw new Error('agentPostGenerationCandidateDelete not registered')
      return await handler({ sender }, raw) as Record<string, unknown>
    }
    return { call, channels }
  }

  it('只新增一条通道：生成帖子两条旧通道仍在，新通道名固定', () => {
    const { channels } = setupDelete()
    expect([...channels].sort()).toEqual([
      IpcChannels.agentPostGeneration,
      IpcChannels.agentPostGenerationCandidate,
      IpcChannels.agentPostGenerationCandidateDelete
    ])
    expect(IpcChannels.agentPostGenerationCandidateDelete).toBe('platform:agent-post-generation-candidate-delete')
  })

  it('未接线回 not-wired；入参只收非空 trim 的 candidateId；非主窗口拒绝', async () => {
    const { call } = setupDelete()
    expect(await call({ candidateId: 'cand-1' })).toEqual({ ok: false, code: 'not-wired' })
    expect(await call({ candidateId: '   ' })).toMatchObject({ ok: false, code: 'failed' })
    expect(await call({})).toMatchObject({ ok: false, code: 'failed' })
    expect(await call({ candidateId: 123 })).toMatchObject({ ok: false, code: 'failed' })
    expect(await call(null)).toMatchObject({ ok: false, code: 'failed' })
    await expect(call({ candidateId: 'cand-1' }, { id: 'other' })).rejects.toThrow('dsh-main-window-only')
  })

  it('透传六种固定码，ok 仅 discarded；忽略其它字段；未知码归 failed；异常回 failed 且不回内部原文', async () => {
    const seen: Array<{ id: string; rawKeys?: string[] }> = []
    for (const code of ['discarded', 'using', 'gone', 'expired', 'failed', 'not-wired'] as const) {
      setPostCandidatePoolDelete(async (candidateId) => {
        seen.push({ id: candidateId })
        return { ok: code === 'discarded', code }
      })
      const { call } = setupDelete()
      expect(await call({ candidateId: ' cand-1 ', reason: '伪造理由', identity: 'boss', path: '/tmp/x' })).toEqual({
        ok: code === 'discarded', code
      })
    }
    expect(seen.every((entry) => entry.id === 'cand-1')).toBe(true)
    setPostCandidatePoolDelete(async () => ({ ok: true, code: 'bogus' as never }))
    expect(await setupDelete().call({ candidateId: 'cand-1' })).toMatchObject({ ok: false, code: 'failed' })
    setPostCandidatePoolDelete(async () => { throw new Error('store-down: internal path') })
    const crashed = await setupDelete().call({ candidateId: 'cand-1' })
    expect(crashed).toMatchObject({ ok: false, code: 'failed' })
    expect(JSON.stringify(crashed)).not.toContain('store-down')
    expect(JSON.stringify(crashed)).not.toContain('internal path')
  })
})
