import { afterEach, describe, expect, it } from 'vitest'

import type { NotificationSubmitRequest } from '../contracts/notificationContracts'
import { reportInterfaceCallFailure, reportModelCallFailure, configureFailureReporter, resetFailureReporterForTest } from './failureReportingPort'

/**
 * 报送口本身的行为：该发的发、该排除的排除、没人注册时静默。
 * 接入点（两个模型入口、fetch 包装）各自有用例；这里钉的是「报送这一层不撒谎」。
 */
afterEach(() => {
  resetFailureReporterForTest()
})

function capture(): NotificationSubmitRequest[] {
  const seen: NotificationSubmitRequest[] = []
  configureFailureReporter((request) => seen.push(request))
  return seen
}

const at = '2026-12-11T21:00:00.000Z'

describe('failure reporting port', () => {
  it('forwards a final model failure', () => {
    const seen = capture()
    reportModelCallFailure({ final: true, kind: 'no-result', provider: 'P', model: 'M', occurredAt: at })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.eventTypeId).toBe('platform.ai.model-call-failed')
  })

  it('stays silent for auth or quota failures', () => {
    const seen = capture()
    reportModelCallFailure({ final: true, kind: 'auth', provider: 'P', model: 'M', occurredAt: at })
    reportModelCallFailure({ final: true, kind: 'quota', provider: 'P', model: 'M', occurredAt: at })
    expect(seen).toHaveLength(0)
  })

  it('stays silent when nothing is registered', () => {
    expect(() => reportModelCallFailure({ final: true, kind: 'empty-output', provider: 'P', model: 'M', occurredAt: at })).not.toThrow()
  })

  it('reports only once for retries still in flight', () => {
    const seen = capture()
    reportModelCallFailure({ final: false, kind: 'no-result', provider: 'P', model: 'M', occurredAt: at })
    reportInterfaceCallFailure({ final: false, kind: 'network', endpoint: 'example.test', occurredAt: at })
    expect(seen).toHaveLength(0)
  })
})
