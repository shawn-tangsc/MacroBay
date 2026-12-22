import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB } from '@capabilities/data-sources'
import { capabilityJobs } from '@capabilities/generated/capabilityJobs'

import { intelligenceNewItemQueuedJobIds } from './newItemQueuedJobs'

describe('intelligence new-item normalization job id', () => {
  it('queues the registered normalization handler under the legacy job namespace', () => {
    const ids = intelligenceNewItemQueuedJobIds()
    expect(ids).toEqual([INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB])
    expect(ids[0]).toBe('market-intelligence.normalizeRawRecords')
    // 产品已改名 crypto；作业 handler id 不能跟着产品 id 拼，否则会入队 Unknown job handler。
    expect(ids[0]).not.toBe('crypto.normalizeRawRecords')
  })

  it('binds the queued id in the runtime through this helper (no productId concatenation)', () => {
    const source = readFileSync(join(__dirname, 'intelligenceSelfRuntime.ts'), 'utf8')
    expect(source).toContain('queuedJobsForNewItems: intelligenceNewItemQueuedJobIds()')
    expect(source).not.toMatch(/queuedJobsForNewItems:\s*\[`\$\{[^}]*productId[^}]*\}\./u)
  })

  it('points at a declared capability job so a renamed handler cannot silently disappear', () => {
    expect(capabilityJobs.some((entry) =>
      entry.id === INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB && entry.capabilityId === 'data-sources'))
      .toBe(true)
  })
})
