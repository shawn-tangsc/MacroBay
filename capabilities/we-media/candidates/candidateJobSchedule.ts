import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import {
  CANDIDATE_EXPIRY_INTERVAL_MS,
  CANDIDATE_POOL_TRIM_INTERVAL_MS,
  CANDIDATE_SOURCE_SYNC_INTERVAL_MS,
  WE_MEDIA_CANDIDATE_EXPIRY_JOB,
  WE_MEDIA_CANDIDATE_GATE_JOB,
  WE_MEDIA_CANDIDATE_SCORE_JOB,
  WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
  WE_MEDIA_CANDIDATE_TIMELINESS_JOB,
  WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB
} from '../contracts/candidateJobIds'

/**
 * 候选作业的调度定义（@platform/jobs；不另造本地定时器）。
 * - gate：manual，写入/判定/失败清扫后 enqueueManual；一次叫醒原子领取最多 5 条最老 pending（FIFO）一批，同一时刻只一批在飞；
 * - score/timeliness：manual，有 pending 且无活跃批才 enqueueManual，60s expiry 尾部兜底（wake 失败/TTL 过期/重启丢失）；
 * - expiry：interval 60s，同时做到期移出、初读占用超时清扫与 score/timeliness 积压自愈；
 * - source-sync：interval 5 分钟，拉申猴候选来源入池（不自动挑选/起单）。
 */
export function candidateGateJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_GATE_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_GATE_JOB,
    title: { 'zh-CN': '候选初读', 'en-US': 'Candidate gate' },
    audience: 'internal',
    trigger: { kind: 'manual' },
    payload: {},
    concurrencyKey: WE_MEDIA_CANDIDATE_GATE_JOB,
    timeoutMs: 60_000
  }
}

export function candidateExpiryJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_EXPIRY_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_EXPIRY_JOB,
    title: { 'zh-CN': '候选到期移出', 'en-US': 'Candidate expiry' },
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: CANDIDATE_EXPIRY_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {},
    timeoutMs: 60_000
  }
}

/** 候选来源同步（interval 5 分钟）：读申猴热点 worthy / 博主帖 → 现有 submitCandidate 入池 → 入队初读。 */
export function candidateSourceSyncJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB,
    title: { 'zh-CN': '候选来源同步', 'en-US': 'Candidate source sync' },
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: CANDIDATE_SOURCE_SYNC_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {},
    timeoutMs: 60_000
  }
}

/** 现有池补评分（§9.37.3）：manual 定义常驻注册；有 pending 才 enqueue，无 pending 无入队。 */
export function candidateScoreJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_SCORE_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_SCORE_JOB,
    title: { 'zh-CN': '候选补评分', 'en-US': 'Candidate backfill score' },
    audience: 'internal',
    trigger: { kind: 'manual' },
    payload: {},
    timeoutMs: 60_000
  }
}

/** §9.17 现有池时效复评（§9.37.3）：manual 定义常驻注册；有 pending 才 enqueue。 */
export function candidateTimelinessJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_TIMELINESS_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_TIMELINESS_JOB,
    title: { 'zh-CN': '候选时效复评', 'en-US': 'Candidate timeliness review' },
    audience: 'internal',
    trigger: { kind: 'manual' },
    payload: {},
    timeoutMs: 60_000
  }
}

/** §9.20 两池各 30 条一次性整理（临时自收口）：某池可见 >30 才 setSchedule，收口 removeSchedule；不常驻。 */
export function candidatePoolTrimJobDefinition(): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_POOL_TRIM_JOB,
    title: { 'zh-CN': '候选池 30 条整理', 'en-US': 'Candidate pool trim' },
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: CANDIDATE_POOL_TRIM_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {},
    timeoutMs: 60_000
  }
}

/** 装配：把定义挂进平台调度表（manual 定义也必须在表里，enqueueManual 才找得到它）。 */
export function applyCandidateJobSchedules(jobRuntime: JobRuntime): void {
  jobRuntime.setSchedule(candidateGateJobDefinition())
  jobRuntime.setSchedule(candidateExpiryJobDefinition())
  jobRuntime.setSchedule(candidateSourceSyncJobDefinition())
  jobRuntime.setSchedule(candidateScoreJobDefinition())
  jobRuntime.setSchedule(candidateTimelinessJobDefinition())
}
