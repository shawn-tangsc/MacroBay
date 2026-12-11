import type { DatabaseSync } from 'node:sqlite'

/**
 * 「打分模型不可用」的持久健康状态（用户 2026-12-11：静默了 9 小时才被发现）。
 *
 * 为什么落库而不只放内存：评分轮在服务里数轮数，但**列表那行说明由查询读**——
 * 查询与评分是两个口，值不落库就永远是「组件里再算一遍」，而且进程重启会归零，
 * 于是「连续 3 轮」这种需要跨时间的事实根本表达不出来。
 *
 * 一张单行表（`id = 1`）：它描述的是「这台机器当前的状态」，不是历史；历史在日志里。
 */
export const CREATE_MODEL_HEALTH_TABLE_SQL = `
  create table if not exists news_sentiment_model_health (
    id integer primary key check (id = 1),
    unavailable_rounds integer not null default 0,
    unavailable_since text,
    cause text,
    updated_at text not null
  );
`

/** 连续不可用达到多少轮才值得对读者说一句（用户 2026-12-11：3 轮）。 */
export const NEWS_MODEL_UNAVAILABLE_ALERT_ROUNDS = 3

/**
 * 读侧把「持久状态」翻成视图字段：轮数不到阈值、或没有记录（未知），都给 undefined。
 *
 * 放在这一层而不是查询里：阈值与状态是同一件事，写在一处，卡片与查询都别自己算。
 */
export function modelUnavailableView(
  health: ModelHealthRow | undefined
): { rounds: number; since?: string; cause?: 'model-off' | 'model-unavailable' } | undefined {
  if (health === undefined) return undefined
  if (health.consecutiveUnavailableRounds < NEWS_MODEL_UNAVAILABLE_ALERT_ROUNDS) return undefined
  return {
    rounds: health.consecutiveUnavailableRounds,
    ...(health.unavailableSince === undefined ? {} : { since: health.unavailableSince }),
    ...(health.cause === undefined ? {} : { cause: health.cause })
  }
}

export type ModelHealthRow = Readonly<{
  consecutiveUnavailableRounds: number
  unavailableSince?: string
  /** 最近一轮全停的原因：自己关了 vs 模型不可用（两句话）。旧行没这列＝不知道。 */
  cause?: 'model-off' | 'model-unavailable'
}>

export function createModelHealthStore(db: DatabaseSync) {
  return {
    /** 每轮结束写一次（成功轮写 0 并清掉起点）。 */
    write(input: Readonly<{
      consecutiveUnavailableRounds: number
      unavailableSince?: string
      cause?: 'model-off' | 'model-unavailable'
      now: string
    }>): void {
      db.prepare(`
        insert into news_sentiment_model_health (id, unavailable_rounds, unavailable_since, cause, updated_at)
        values (1, ?, ?, ?, ?)
        on conflict(id) do update set
          unavailable_rounds = excluded.unavailable_rounds,
          unavailable_since = excluded.unavailable_since,
          cause = excluded.cause,
          updated_at = excluded.updated_at
      `).run(input.consecutiveUnavailableRounds, input.unavailableSince ?? null, input.cause ?? null, input.now)
    },

    /** 读不到就是「没有这一行」：返回 `undefined`，不假装是 0 轮（那会把未知说成健康）。 */
    read(): ModelHealthRow | undefined {
      const row = db.prepare('select * from news_sentiment_model_health where id = 1').get() as
        | Record<string, unknown>
        | undefined
      if (row === undefined) return undefined
      return {
        consecutiveUnavailableRounds: Number(row.unavailable_rounds),
        ...(row.unavailable_since == null ? {} : { unavailableSince: String(row.unavailable_since) }),
        ...(row.cause == null ? {} : { cause: String(row.cause) as 'model-off' | 'model-unavailable' })
      }
    }
  }
}

export type ModelHealthStore = ReturnType<typeof createModelHealthStore>
