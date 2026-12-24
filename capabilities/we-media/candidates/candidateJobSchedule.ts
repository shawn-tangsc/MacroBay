import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import {
  CANDIDATE_EXPIRY_INTERVAL_MS,
  CANDIDATE_SOURCE_SYNC_INTERVAL_MS,
  WE_MEDIA_CANDIDATE_EXPIRY_JOB,
  WE_MEDIA_CANDIDATE_GATE_JOB,
  WE_MEDIA_CANDIDATE_PICK_JOB,
  WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB
} from '../contracts/candidateJobIds'

/**
 * 候选作业的调度定义（@platform/jobs；不另造本地定时器）。
 * - gate：manual，写入/判定/失败清扫后 enqueueManual；handler 自身串行且一次只判一条；
 * - expiry：interval 60s，同时做到期移出与初读占用超时清扫；
 * - pick：manual，只处理用户「生成帖子」的 user-button 请求；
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

/** 挑选叫醒（manual）：只由用户 user-button 请求入队；复用/生成 30 分钟一次性 pass 并叫醒巳蛇。 */
export type CandidatePickJobPayload = Readonly<{ trigger?: 'user-button' }>

export function candidatePickJobDefinition(): ScheduledJobDefinition<CandidatePickJobPayload> {
  return {
    id: WE_MEDIA_CANDIDATE_PICK_JOB,
    owner: 'capability',
    capabilityId: 'we-media',
    handlerId: WE_MEDIA_CANDIDATE_PICK_JOB,
    title: { 'zh-CN': '候选挑选', 'en-US': 'Candidate pick' },
    audience: 'internal',
    trigger: { kind: 'manual' },
    payload: {} as CandidatePickJobPayload,
    concurrencyKey: WE_MEDIA_CANDIDATE_PICK_JOB,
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

/** 装配：把四条定义挂进平台调度表（manual 定义也必须在表里，enqueueManual 才找得到它）。 */
export function applyCandidateJobSchedules(jobRuntime: JobRuntime): void {
  jobRuntime.setSchedule(candidateGateJobDefinition())
  jobRuntime.setSchedule(candidateExpiryJobDefinition())
  jobRuntime.setSchedule(candidatePickJobDefinition())
  jobRuntime.setSchedule(candidateSourceSyncJobDefinition())
}
