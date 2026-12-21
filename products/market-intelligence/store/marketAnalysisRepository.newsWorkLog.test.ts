import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 殿行「对象 + 结果」的最后一根线（Chief 2026-12-11 派）。
 *
 * 新闻的运行在分析库、那条新闻判成什么在评分库，所以写点不自己查、由装配处注入读口。
 * 这条用例钉的就是注入与否的差别：
 * - 注入 → `succeeded` 行的 `title_params_json.object` 与 `payload_json.summary` 都非空；
 * - 不注入 → 行为与注入前一致（写行照写、不报错、不写空话）。
 *
 * 样本用真库那条记录（申猴 2026-12-12 核到的），因为 `reason_text` 自带「中性：」前缀，
 * 拼错就会变成「中性 · 强度 3/5 · 中性：…」——断言方向词只出现一次正是钉这一点。
 */

const T0 = '2026-12-12T01:00:00.000Z'
const T1 = '2026-12-12T01:02:00.000Z'
const ITEM_ID = 'item-binance-square-news:397762332201691'

/** 真库那条判定（评分侧读口返回的形状；`itemId` 由读口自己带上）。 */
const REAL_JUDGEMENT = Object.freeze({
  itemId: ITEM_ID,
  polarity: 'neutral' as const,
  strength: 3,
  title: 'Senate Set to Take Up Funding Bill Hours Before Shutdown Deadline',
  titleZh: '参议院即将在停摆期限前数小时审议资金法案',
  reasonText: '中性：政府资金延续至3月19日但未通过全面拨款法案'
})

function seedRun(database: DatabaseSync, whyRelated?: string): void {
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'sentiment', 'm1', T0, T0, T1, JSON.stringify([ITEM_ID]), 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '{}', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'run-news-1', 1, 'news', 'news-sentiment', 'g1', 's1', 'h1', 'initial',
    'signal.news-sentiment.strong-story', 'idem:run-news-1', 'queued', 1, '1', '1', '1', 1, T0, null
  )
  // 运行的 itemId 只在这里：摘要 payload 的 `newsInterpretation.itemId`。
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at)
    values (?,?,?,?,?,?,?,?,?)`).run(
    'sum-1', 1, 'news', 'run-news-1', 'g1', 1,
    JSON.stringify({ newsInterpretation: { itemId: ITEM_ID, ...(whyRelated === undefined ? {} : { what: { whyRelated } }) } }), '[]', T0
  )
}

function lastRow(database: DatabaseSync): Record<string, unknown> | undefined {
  return database.prepare('select * from agent_hall_work_log order by seq desc limit 1').get() as Record<string, unknown> | undefined
}

describe('新闻殿行的判定读口：注入才写「对象 + 结果」', () => {
  it('注入读口：succeeded 行带中文标题；样本没有市场/受众时不编旧口径摘要', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      newsJudgementOf: itemId => (itemId === ITEM_ID ? REAL_JUDGEMENT : undefined)
    })
    seedRun(sqlite.database)

    expect(repository.claimRun('run-news-1', T0)).toBe(true)
    // 生产里成功那一行由 `appendSummary` 在同一个事务里写（`runSucceeded`）；这里直接调同一个入口。
    expect(recordRunLog(repository.workLogWrites, 'run-news-1', 'succeeded', T1)).toBe(true)

    const row = lastRow(sqlite.database)
    expect(row?.status).toBe('succeeded')
    expect(row?.actor_key).toBe('zodiac-monkey')
    // 对象＝中文译文（不是英文原文、不是内部 id）。
    expect(JSON.parse(String(row?.title_params_json))).toEqual({ object: '参议院即将在停摆期限前数小时审议资金法案' })
    // 摘要口径 2026-12-12 已改为「影响哪些市场 · 谁最关心」（29288204e）：这条真样本没有市场/受众，
    // 所以整段缺席——不退回「方向 · 强度 · 理由」那套已退役的拼法。
    expect(JSON.parse(String(row?.payload_json))).toEqual({})
    sqlite.close()
  })

  it('样本有市场与受众：summary 按新口径写「影响哪些市场 · 谁最关心」', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      newsJudgementOf: itemId => (itemId === ITEM_ID ? { ...REAL_JUDGEMENT, markets: ['美股', '宏观'], audience: '美股持有者' } : undefined)
    })
    seedRun(sqlite.database)

    expect(repository.claimRun('run-news-1', T0)).toBe(true)
    expect(recordRunLog(repository.workLogWrites, 'run-news-1', 'succeeded', T1)).toBe(true)

    const summary = JSON.parse(String(lastRow(sqlite.database)?.payload_json)).summary
    expect(summary).toBe('美股、宏观 · 美股持有者')
    sqlite.close()
  })

  it('判读 payload 带「影响落在哪」那句：summary 用它，不退回判定读口的 markets', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      newsJudgementOf: itemId => (itemId === ITEM_ID
        ? { ...REAL_JUDGEMENT, markets: ['BTC'], audience: '矿企' }
        : undefined)
    })
    seedRun(sqlite.database, '影响落在 Solana 生态的 DeFi 和审计方的可信度上。')

    expect(repository.claimRun('run-news-1', T0)).toBe(true)
    expect(recordRunLog(repository.workLogWrites, 'run-news-1', 'succeeded', T1)).toBe(true)

    const summary = JSON.parse(String(lastRow(sqlite.database)?.payload_json)).summary
    expect(summary).toBe('影响落在 Solana 生态的 DeFi 和审计方的可信度上。 · 矿企')
    sqlite.close()
  })

  it('不注入读口：写行照写、不报错，也不拿任何空话顶上', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)

    expect(repository.claimRun('run-news-1', T0)).toBe(true)
    // 生产里成功那一行由 `appendSummary` 在同一个事务里写（`runSucceeded`）；这里直接调同一个入口。
    expect(recordRunLog(repository.workLogWrites, 'run-news-1', 'succeeded', T1)).toBe(true)

    const row = lastRow(sqlite.database)
    expect(row?.status).toBe('succeeded')
    // 行为与注入前一致：行还在，两段内容都缺席（不是空串、不是「内容读不到」）。
    expect(JSON.parse(String(row?.title_params_json))).toEqual({})
    expect(JSON.parse(String(row?.payload_json))).toEqual({})
    sqlite.close()
  })

  it('读口认不出这条（返回 undefined）：与不注入同样是缺席，不写半句', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      newsJudgementOf: () => undefined
    })
    seedRun(sqlite.database)

    expect(repository.claimRun('run-news-1', T0)).toBe(true)
    // 生产里成功那一行由 `appendSummary` 在同一个事务里写（`runSucceeded`）；这里直接调同一个入口。
    expect(recordRunLog(repository.workLogWrites, 'run-news-1', 'succeeded', T1)).toBe(true)

    const row = lastRow(sqlite.database)
    expect(JSON.parse(String(row?.title_params_json))).toEqual({})
    expect(JSON.parse(String(row?.payload_json))).toEqual({})
    sqlite.close()
  })
})
