/**
 * 发帖线的一组装配（2026-12-15 从 `bootstrap.ts` 抽出，文件体积门禁只许变小）。
 *
 * 三件共用同一份 `workLog`，缺一件这条线就只剩半截：
 * - **只读留痕口**（`registerPostRecordReader`）：祖师爷按单号报「每步交了什么」，只投影、不写；
 * - **续单改稿时段**（`wirePostRevise`）：同一个群再盯到审稿结论，写第 N+1 版；
 * - **兜底监看常驻**（`wireGroupTaskMonitorJob`）：应用重开也照样盯还在跑的单，到阈值进群唤醒主理人。
 *
 * 装配根只交依赖；三件各自怎么接、接到哪一张表，都在各自的模块里。这里不判业务、不写库。
 */
import type { JobRuntime } from '@platform/jobs'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { registerPostRecordReader } from './registerPostRecordReader'
import { wireGroupTaskMonitorJob } from '@platform/agent-hall'
import { wirePostRevise } from './wirePostRevise'
import { setPostgenTrialControlReader } from '../workflow/postGenerationTrial'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function wirePostGenerationStack(input: Readonly<{
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail' | 'list'>
  jobRuntime: JobRuntime
  log?: LogFn
}>): void {
  const withLog = input.log === undefined ? {} : { log: input.log }
  // §9.60.4 A/B 试跑入口：只读对照记录（channel order 用它重建三棒请求）。
  setPostgenTrialControlReader((workKey) => input.workLog.detail(workKey))
  // 只读留痕口（2026-12-15）：祖师爷按单号报「每步交了什么」，只投影、不写。
  registerPostRecordReader({ workLog: input.workLog })
  // 续单改稿运行时段（用户 2026-12-15 授权）：同一个群再盯到审稿结论，写第 N+1 版。
  wirePostRevise({ workLog: input.workLog, ...withLog })
  // 兜底监看常驻化（用户 2026-12-14）：重开也盯还在跑的单，到阈值进群唤醒主理人。
  wireGroupTaskMonitorJob({ jobRuntime: input.jobRuntime, workLog: input.workLog, ...withLog })
}
