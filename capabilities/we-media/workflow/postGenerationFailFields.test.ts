import { describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { fallbackFailureFieldsOf, postFailureFieldsOf } from './postGenerationFailFields'

const ROOM = '巳蛇 · 生成帖子 · 测试 01:00:00'

function runOf(overrides: Partial<GroupTaskRun> = {}): GroupTaskRun {
  return {
    workKey: `postgen:${ROOM}@2026-12-26T01:00:00.000Z`,
    workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
    roomId: 'room-1', roomName: ROOM, steps: [], ok: false, detail: '',
    seconds: 10, nudges: 0, redos: 0, stuckAt: null,
    ...overrides
  } as unknown as GroupTaskRun
}

describe('§9.42.4 失败四件 payload.fail', () => {
  it('平台自动失败：连续结构拒绝 → rejected，20 分钟无新交付 → no-progress，step 用平台标准棒名', () => {
    const rejected = '卡在选观点：提交步骤名不被认可（连续 3 次被拒）'
    expect(postFailureFieldsOf({
      run: runOf({ detail: rejected, stuckAt: { who: '巳蛇 · 新闻编辑部', step: '选观点' } }),
      summary: rejected
    })).toEqual({ code: 'rejected', group: ROOM, step: '选观点', last: rejected })
    const quiet = '卡在选观点：20 分钟无新交付，没人在写'
    expect(postFailureFieldsOf({
      run: runOf({ detail: quiet, stuckAt: { who: '巳蛇 · 新闻编辑部', step: '选观点' } }),
      summary: quiet
    })).toEqual({ code: 'no-progress', group: ROOM, step: '选观点', last: quiet })
  })

  it('业务失败：终审打回、终审没落定、上报失败、上报成功无稿各有固定短码且 step 为标准 8 棒名', () => {
    expect(postFailureFieldsOf({
      run: runOf(),
      summary: '终审退回改稿 3 轮后仍未通过：审稿打回（不过：改正文第 2 处），等改稿后再审（审稿人：巳蛇 · 新闻编辑部）'
    })).toMatchObject({ code: 'review-rejected', step: '终审', group: ROOM })
    expect(postFailureFieldsOf({
      run: runOf(),
      summary: '终审没写清「发 / 不发」，流程停在这一步（审稿人：巳蛇 · 新闻编辑部）'
    })).toMatchObject({ code: 'review-undecided', step: '终审' })
    expect(postFailureFieldsOf({
      run: runOf(),
      summary: '上报成功但没有成稿',
      reported: { status: 'succeeded' }
    })).toMatchObject({ code: 'no-draft', step: '终审' })
    expect(postFailureFieldsOf({
      run: runOf(),
      summary: '发布失败：通道拒收',
      reported: { status: 'failed' }
    })).toMatchObject({ code: 'reported-failed', step: '终审' })
  })

  it('兜底 failed 也写四件：固定 fallback-failed、真实群名、标准棒名、原因摘要不为空', () => {
    expect(fallbackFailureFieldsOf({
      roomName: ROOM, detail: '没成', payload: { steps: [{ name: '初判' }, { name: '素材单' }] }
    })).toEqual({ code: 'fallback-failed', group: ROOM, step: '三候选', last: '没成' })
    expect(fallbackFailureFieldsOf({ roomName: ROOM, detail: '' })).toMatchObject({
      code: 'fallback-failed', group: ROOM, step: '终审', last: '原因未记录'
    })
  })
})
