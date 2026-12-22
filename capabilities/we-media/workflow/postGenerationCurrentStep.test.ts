import { describe, expect, it } from 'vitest'

import { currentStepPayloadOf } from './postGenerationCurrentStep'

function runOf(cursor?: number): never {
  return {
    cursor,
    workflow: {
      steps: [
        { deliverable: '初判：判值不值' },
        { deliverable: '素材单：取素材' },
        { deliverable: '三候选：出三个观点' }
      ]
    }
  } as never
}

describe('生成帖子当前棒 currentStep 写入（S1 收尾）', () => {
  it('running 且有 cursor：写 {index,name}，name 取步骤表交付说明冒号前那段', () => {
    expect(currentStepPayloadOf(runOf(2), 'running')).toEqual({ index: 2, name: '三候选' })
  })

  it('终态（succeeded/failed/refused）写 null，覆盖旧值不留旧当前棒', () => {
    expect(currentStepPayloadOf(runOf(2), 'succeeded')).toBeNull()
    expect(currentStepPayloadOf(runOf(2), 'failed')).toBeNull()
    expect(currentStepPayloadOf(runOf(2), 'refused')).toBeNull()
  })

  it('running 但平台没给 cursor / 越界：null（不猜）', () => {
    expect(currentStepPayloadOf(runOf(undefined), 'running')).toBeNull()
    expect(currentStepPayloadOf(runOf(9), 'running')).toBeNull()
  })
})
