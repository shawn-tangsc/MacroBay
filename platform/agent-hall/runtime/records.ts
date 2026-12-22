/**
 * 留痕公共 API 的**机制层**（设计 §9.6）：版本号、冲突重试、payload 合并、事务、幂等、跨库事后补。
 *
 * 三条硬约束（可判红）：
 *  1. 入参类型 `WorkRecordInput` **没有** `revision` / `recordedAt` / `id` / `payloadSchemaVersion`
 *     ——机械字段调用方想写也写不出来；
 *  2. 版本以库为准：`appendNextVersion` / `appendMergedVersion` 取「最新一版 + 1」，UNIQUE 冲突重读重试 3 次；
 *  3. 跨库事后补只有 `recordLateWork` 一种做法：幂等键缺省 `(workKey, occurredAt)`，写失败只记日志、不抛。
 *
 * 存储由装配期配置的端口提供（`configureWorkRecordRuntime`），这里不认识任何具体表与产品内容。
 */
import type { WorkLogAction, WorkLogLifecycleStatus, WorkLogRecordInput } from '../contracts/workLog'

/** 给机械层的最小存储面：读最新一版、追加一行、按幂等键查、跑事务。 */
export type WorkRecordStorePort = Readonly<{
  /** 该 workKey 最新一版（读不到就是 undefined，不抛）。 */
  latestOf: (workKey: string) => Readonly<{ revision: number; payload?: Readonly<Record<string, unknown>> }> | undefined
  /** 追加一行；版本冲突（UNIQUE）由实现抛出的错误必须带 `UNIQUE` 字样，机械层据此重试。 */
  append: (input: WorkLogRecordInput & Readonly<{ revision: number }>) => number
  /** 这个 workKey 上是否已有「同一时刻」的那一行（跨库事后补的幂等键）。 */
  hasRowAt: (workKey: string, occurredAt: string) => boolean
  /** 这条链是否已经有终态行（防重复补记：已有终态就不再补）。 */
  hasTerminalRow: (workKey: string) => boolean
  /**
   * 崩溃收口用：这个 workKey 在别处的真实终态（查得到就按真实终态补，查不到＝undefined）。
   * 任何时候不许编造成功：只有这里明确返回 succeeded 才算成功。
   */
  outcomeOf?: (workKey: string) => WorkLogLifecycleStatus | undefined
  /**
   * 崩溃收口用：recordedAt 早于给定时刻、且**每条链最新一版仍是 running** 的行（按 work_key 折叠，一条链一行；
   * 本次进程内写入的不许出现）。历史上有过 running、但早已终态的老链不能再次被选中。
   */
  openRunningBefore?: (bootAt: string) => readonly Readonly<{
    workKey: string
    actorId: string
    revision: number
    recordedAt: string
    titleKey: string
    titleParams?: Readonly<Record<string, string | number | boolean | null>>
    detailRef?: Readonly<Record<string, unknown>>
  }>[]
  /** 业务行与记录行同生共死（不能同事务的跨库场景不许用它）。 */
  transaction: <T>(run: () => T) => T
}>

/** 日志口（写失败/重试/冲突各一条，带键不带内容）。 */
export type WorkRecordLog = (event: string, fields?: Readonly<Record<string, unknown>>) => void

let store: WorkRecordStorePort | undefined
let log: WorkRecordLog = () => undefined

export function configureWorkRecordRuntime(port: WorkRecordStorePort, logSink?: WorkRecordLog): void {
  store = port
  if (logSink !== undefined) log = logSink
}

/** 当前配置的存储端口（崩溃收口这类只读机制要用它；没配置返回 undefined）。 */
export function currentWorkRecordStorePort(): WorkRecordStorePort | undefined {
  return store
}

/** 仅供测试：清掉配置（模块级状态）。 */
export function resetWorkRecordRuntimeForTests(): void {
  store = undefined
  log = () => undefined
}

function requireStore(): WorkRecordStorePort {
  if (store === undefined) throw new Error('agent-hall: work record runtime is not configured')
  return store
}

export type WorkRecordInputWithoutMechanics = Readonly<{
  workKey: string
  actorId: string
  event: WorkLogAction
  occurredAt: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
  triggerRuleId?: string
  moduleId?: string | null
  handoff?: Readonly<{ to: string; reasonKey?: string }>
  acceptedFrom?: string
  parentRevision?: number
  /** 终态/收口的原因键（与 handoff 的 reasonKey 同义；收口行直接用它）。 */
  reasonKey?: string
  /** 条件不成立没干活（`skipped`）的终态覆盖：只和 `stop` 搭配，其余事件按动作映射。 */
  terminal?: 'skipped' | 'refused'
  idempotencyKey?: string
}>

export type WorkRecordResult =
  | Readonly<{ state: 'written'; revision: number; seq: number }>
  | Readonly<{ state: 'skipped'; reason: 'duplicate' | 'write-failed' }>

/** 机械层用的完整入参：**由这里补 `revision` 与 `recordedAt`**，调用方永远不传。 */
type PreparedRecord = WorkLogRecordInput & Readonly<{ revision: number }>

function prepare(input: WorkRecordInputWithoutMechanics, revision: number): PreparedRecord {
  return {
    workKey: input.workKey,
    actorKey: input.actorId,
    event: input.event,
    revision,
    occurredAt: input.occurredAt,
    recordedAt: new Date().toISOString(),
    titleKey: input.titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    ...(input.detailRef === undefined ? {} : { detailRef: input.detailRef }),
    ...(input.payload === undefined ? {} : { payload: input.payload }),
    ...(input.triggerRuleId === undefined ? {} : { triggerRuleId: input.triggerRuleId }),
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
    ...(input.handoff === undefined ? {} : { handoff: { to: input.handoff.to } }),
    ...(input.handoff?.reasonKey === undefined ? {} : { reasonKey: input.handoff.reasonKey }),
    ...(input.reasonKey === undefined ? {} : { reasonKey: input.reasonKey }),
    ...(input.acceptedFrom === undefined ? {} : { acceptedFrom: input.acceptedFrom }),
    ...(input.parentRevision === undefined ? {} : { parentRevision: input.parentRevision }),
    ...(input.terminal === undefined ? {} : { terminal: input.terminal })
  }
}

function nextRevisionOf(workKey: string, fallback: number): number {
  const latest = requireStore().latestOf(workKey)
  return latest === undefined ? Math.max(fallback, 1) : Math.max(latest.revision + 1, 1)
}

/**
 * 六类动作的统一入口：版本由库定（首版 1），一次写入一行。
 * 交接/接手字段原样透传——它们是同一条链上的行，不换 workKey。
 */
export function recordWork(input: WorkRecordInputWithoutMechanics): WorkRecordResult {
  const build = requireStore()
  const revision = nextRevisionOf(input.workKey, 1)
  const seq = build.append(prepare(input, revision))
  return Object.freeze({ state: 'written', revision, seq })
}

/**
 * 写下一版：版本以库为准 + UNIQUE 冲突重读重试（最多 3 次）。
 * `payload` 用调用方这一份整份写（不合并——要合并用 `appendMergedVersion`）。
 */
export function appendNextVersion(
  input: WorkRecordInputWithoutMechanics,
  options: Readonly<{ throwOnFailure?: boolean }> = {}
): WorkRecordResult {
  return appendWithMerge(input, undefined, options)
}

/**
 * 写下一版，且 payload **以写这一刻库里最新一版为底**交给 `merge`：
 * `merge` 返回 undefined 就用本次 payload 整份覆盖（两种选择都明确，不做隐式合并）。
 */
export function appendMergedVersion(
  input: WorkRecordInputWithoutMechanics,
  merge: (latest: Readonly<Record<string, unknown>> | undefined) => Readonly<Record<string, unknown>> | undefined,
  options: Readonly<{ throwOnFailure?: boolean }> = {}
): WorkRecordResult {
  return appendWithMerge(input, merge, options)
}

function appendWithMerge(
  input: WorkRecordInputWithoutMechanics,
  merge: ((latest: Readonly<Record<string, unknown>> | undefined) => Readonly<Record<string, unknown>> | undefined) | undefined,
  options: Readonly<{ throwOnFailure?: boolean }> = {}
): WorkRecordResult {
  const target = requireStore()
  let revision = nextRevisionOf(input.workKey, 1)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const latest = target.latestOf(input.workKey)
    const next = latest === undefined ? revision : Math.max(latest.revision + 1, 1)
    const candidate = merge === undefined ? input : { ...input, payload: merge(latest?.payload) ?? input.payload }
    try {
      const seq = target.append(prepare(candidate, next))
      return Object.freeze({ state: 'written', revision: next, seq })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE constraint failed')) {
        log('agent-hall.record-write-failed', { workKey: input.workKey, revision: next, message })
        if (options.throwOnFailure === true) throw error
        return Object.freeze({ state: 'skipped', reason: 'write-failed' })
      }
      log('agent-hall.record-revision-collided', { workKey: input.workKey, revision: next, attempt })
      revision = next + 1
    }
  }
  return Object.freeze({ state: 'skipped', reason: 'write-failed' })
}

/**
 * 跨库事后补：业务已经成功，记录只是事后补一行。
 *
 * 三条策略写死在这里：幂等键缺省 `(workKey, occurredAt)`；业务成功即成功；
 * **写失败只记日志、绝不抛给调用方**（回滚业务是另一件事，且跨库本来就做不到同事务）。
 */
export function recordLateWork(input: WorkRecordInputWithoutMechanics): WorkRecordResult {
  const target = requireStore()
  try {
    if (target.hasRowAt(input.workKey, input.occurredAt)) {
      return Object.freeze({ state: 'skipped', reason: 'duplicate' })
    }
    return recordWork(input)
  } catch (error) {
    log('agent-hall.late-write-failed', {
      workKey: input.workKey,
      occurredAt: input.occurredAt,
      reason: error instanceof Error ? error.message : String(error)
    })
    return Object.freeze({ state: 'skipped', reason: 'write-failed' })
  }
}

export function hasWorkRecord(workKey: string): boolean {
  return requireStore().latestOf(workKey) !== undefined
}

export function withWorkRecordTransaction<T>(run: () => T): T {
  return requireStore().transaction(run)
}

/** 该 workKey 是否已有终态行（防重复补记用；机械层只回答「有没有」。 */
export function hasTerminalRecord(workKey: string): boolean {
  return requireStore().hasTerminalRow(workKey)
}
