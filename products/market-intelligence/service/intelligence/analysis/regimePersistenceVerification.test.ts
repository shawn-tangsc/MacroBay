import { describe, expect, it, vi } from 'vitest'

import { createPredictionVerificationService } from './predictionVerificationService'

/**
 * 第四个谓词族 `regime_persisted(<档位>)`（技术方案 186 §4）：到期那一刻，档位还是不是这一档。
 *
 * **纯状态机**：比的是「事先写下的档位」与「核验那一刻状态机给出的档位」，模型一个字没参与。
 * 两条底线写在这里：
 * 1. 数据缺 → `insufficient-data`，**不许**当成「还是这一档」——把「没读到」判成「成立」是台账里
 *    最坏的一种谎，它会让判断记录看起来比实际更准；
 * 2. 闭集外的档位 → `unsupported-condition`，不是「不成立」：那是「这条我们核不了」。
 */
const prediction = (conditions: readonly string[]) => ({
  id: 'mi-pr-weekly-1', asset: 'BTC', status: 'pending',
  horizonStart: '2026-12-14T00:00:00.000Z', horizonEnd: '2026-12-21T00:00:00.000Z',
  verificationDueAt: '2026-12-21T00:00:00.000Z', conditions
})

function service(conditions: readonly string[]) {
  const appendPredictionVerification = vi.fn()
  const updatePredictionStatus = vi.fn()
  const appendBoth = vi.fn()
  const instance = createPredictionVerificationService({
    repository: {
      listDuePredictions: vi.fn(() => [prediction(conditions)]),
      appendPredictionVerification,
      updatePredictionStatus,
      appendPredictionVerificationAndUpdateStatus: appendBoth
    } as never,
    now: () => '2026-12-21T00:01:00.000Z',
    idFactory: () => 'mi-pv-1'
  })
  return { instance, appendBoth, appendPredictionVerification }
}

const regimeObservation = (value: string, observedAt = '2026-12-21T00:00:00.000Z') => ({
  // 没有 asset：档位说的是整条市场状态，不是某个币。
  observedAt, comparable: true, evidenceRefId: `mi-evidence-regime-${observedAt}`, regime: value
})

describe('档位是否仍是这一档', () => {
  it('confirms when the state machine still reads the same regime', () => {
    const { instance, appendBoth } = service(['regime_persisted(risk-off)'])
    expect(instance.verifyDue({ asOf: '2026-12-21T00:01:00.000Z', observations: [regimeObservation('risk-off')] }))
      .toEqual({ verified: 1, skipped: 0 })
    expect(appendBoth).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmed', reasonCode: 'confirmed' }),
      // 台账那一行的条件串与写进去的那一句逐字一样——读回来还能再核。
      expect.objectContaining({ predicate: 'regime_persisted(risk-off)', conditionCount: 1 })
    )
  })

  it('invalidates when the regime changed', () => {
    const { instance, appendBoth } = service(['regime_persisted(risk-off)'])
    instance.verifyDue({ asOf: '2026-12-21T00:01:00.000Z', observations: [regimeObservation('risk-on')] })
    expect(appendBoth).toHaveBeenCalledWith(expect.objectContaining({ status: 'invalidated', reasonCode: 'invalidated' }), expect.anything())
  })

  it('says insufficient-data — never confirmed — when the regime reading is missing', () => {
    const { instance, appendBoth } = service(['regime_persisted(risk-off)'])
    instance.verifyDue({ asOf: '2026-12-21T00:01:00.000Z', observations: [] })
    expect(appendBoth).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'insufficient-data', reasonCode: 'no-comparable-observation' }),
      expect.anything()
    )
    // 「没读到」不许落成任何形式的成立。
    expect(appendBoth).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }), expect.anything())
  })

  it('refuses a regime outside the closed set as unsupported, not as a failed judgement', () => {
    const { instance, appendBoth } = service(['regime_persisted(momentum)'])
    instance.verifyDue({ asOf: '2026-12-21T00:01:00.000Z', observations: [regimeObservation('momentum')] })
    expect(appendBoth).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'insufficient-data', reasonCode: 'unsupported-condition' }),
      expect.anything()
    )
  })

  it('ignores a regime observation taken outside the window', () => {
    const { instance, appendBoth } = service(['regime_persisted(risk-off)'])
    instance.verifyDue({ asOf: '2026-12-21T00:01:00.000Z', observations: [regimeObservation('risk-off', '2026-12-01T00:00:00.000Z')] })
    expect(appendBoth).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'insufficient-data', reasonCode: 'no-comparable-observation' }),
      expect.anything()
    )
  })
})
