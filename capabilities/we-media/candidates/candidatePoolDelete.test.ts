import { afterEach, describe, expect, it } from 'vitest'

import type { CandidateToolPort } from './candidateToolPorts'
import { setCandidateToolPort } from './candidateToolPorts'
import { createCandidatePoolDelete } from './candidatePoolDelete'

afterEach(() => { setCandidateToolPort(undefined) })

describe('§9.53 候选卡右键删除入口 createCandidatePoolDelete', () => {
  it('端口未接 → not-wired；空或非字符串 candidateId → failed 不调端口', async () => {
    const remove = createCandidatePoolDelete()
    expect(await remove('cand-1')).toEqual({ ok: false, code: 'not-wired', detail: 'candidates-not-wired' })

    let calls = 0
    setCandidateToolPort({
      discardPooledCandidateByUser: () => { calls += 1; return { ok: true, code: 'discarded' } }
    } as unknown as CandidateToolPort)
    const wired = createCandidatePoolDelete()
    expect(await wired('')).toEqual({ ok: false, code: 'failed', detail: 'candidateId' })
    expect(await wired('   ')).toEqual({ ok: false, code: 'failed', detail: 'candidateId' })
    expect(await wired(undefined as never)).toEqual({ ok: false, code: 'failed', detail: 'candidateId' })
    expect(calls).toBe(0)
  })

  it('转发 store 固定结果码（trim 后 candidateId），异常 → failed 不抛', async () => {
    const seen: string[] = []
    setCandidateToolPort({
      discardPooledCandidateByUser: (candidateId: string) => {
        seen.push(candidateId)
        if (candidateId === 'boom') throw new Error('db locked')
        if (candidateId === 'using') return { ok: false, code: 'using' }
        return { ok: true, code: 'discarded' }
      }
    } as unknown as CandidateToolPort)
    const remove = createCandidatePoolDelete()
    expect(await remove(' cand-1 ')).toEqual({ ok: true, code: 'discarded' })
    expect(await remove('using')).toEqual({ ok: false, code: 'using' })
    expect(await remove('boom')).toEqual({ ok: false, code: 'failed' })
    expect(seen).toEqual(['cand-1', 'using', 'boom'])
  })
})
