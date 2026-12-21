import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 殿详情「申猴新闻分析」的最后一段接线（Chief 2026-12-13 派）。
 *
 * 投影 `newsAnalysisDetailOf` 早写好了，缺的是装配处把判定读口接到 store、store 在 `detail()` 里
 * 把投影放上响应。走的是殿已有的跨库注入方式（`setAnalysisBodyReader` 同款）：装配根建好仓之后
 * 调 `setDetailReaders`，reader 不自己开评分库/选题包库。
 *
 * 钉住四件事：
 * - 注入判定读口且这次运行有摘要 → `detail.newsAnalysisDetail` 出现，对象是中文标题；
 * - 不注入 / 没有摘要 → 字段缺席（不是空对象、不是「暂无」），且不抛；
 * - 深评判据为真 → `deepReviewTransferred` 出现；为假 → 字段不出（不是「否」的一句话）。
 */

const T0 = '2026-12-13T01:00:00.000Z'
const T1 = '2026-12-13T01:02:00.000Z'
const RUN_ID = 'run-news-detail-1'

type DetailWithNews = ReturnType<
  ReturnType<typeof createMarketAnalysisRepository>['workLogRead']['detail']
> & Readonly<{ newsAnalysisDetail?: import('@capabilities/intelligence').NewsAnalysisDetail }>

function detailOf(
  repository: ReturnType<typeof createMarketAnalysisRepository>,
  workKey: string
): DetailWithNews {
  return repository.workLogRead.detail(workKey) as DetailWithNews
}
const ITEM_ID = 'item-binance-square-news:397762332201691'

const JUDGEMENT = Object.freeze({
  itemId: ITEM_ID,
  polarity: 'neutral' as const,
  strength: 3,
  title: 'Senate Set to Take Up Funding Bill Hours Before Shutdown Deadline',
  titleZh: '参议院即将在停摆期限前数小时审议资金法案',
  reasonText: '中性：政府资金延续至3月19日但未通过全面拨款法案'
})

type DetailReaders = Readonly<{
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  magnitudeOf?: (itemId: string) => import('@capabilities/intelligence').NewsMagnitude | undefined
  materialsOf?: (itemId: string) => import('@capabilities/intelligence').NewsMaterials | undefined
  isDeepReviewTransferred?: (runId: string) => boolean
}>

function seedRun(database: DatabaseSync, withSummary: boolean): void {
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'sentiment', 'm1', T0, T0, T1, JSON.stringify([ITEM_ID]), 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '[]', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    RUN_ID, 1, 'news', 'news-sentiment', 'g1', 's1', 'h1', 'initial',
    'signal.news-sentiment.strong-story', `idem:${RUN_ID}`, 'queued', 1, '1', '1', '1', 1, T0, null
  )
  if (!withSummary) return
  // 运行的 itemId 只在这里：摘要 payload 的 `newsInterpretation.itemId`。
  database.prepare(`insert into mi_analysis_summaries
    (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at)
    values (?,?,?,?,?,?,?,?,?)`).run(
    'sum-1', 1, 'news', RUN_ID, 'g1', 1,
    JSON.stringify({ newsInterpretation: { itemId: ITEM_ID } }), '[]', T0
  )
}

function workKeyOf(database: DatabaseSync): string {
  const row = database.prepare('select work_key from agent_hall_work_log order by seq desc limit 1').get() as { work_key?: unknown } | undefined
  return String(row?.work_key ?? '')
}

function succeededRepository(
  sqlite: ReturnType<typeof createMarketAnalysisSqlite>,
  readers: DetailReaders,
  withSummary: boolean
): ReturnType<typeof createMarketAnalysisRepository> {
  // 迁移在 `createMarketAnalysisRepository` 里跑：先建仓、再灌种子。
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  repository.workLogRead.setDetailReaders?.(readers)
  seedRun(sqlite.database, withSummary)
  expect(repository.claimRun(RUN_ID, T0)).toBe(true)
  expect(recordRunLog(repository.workLogWrites, RUN_ID, 'succeeded', T1)).toBe(true)
  return repository
}

describe('殿详情：申猴新闻分析投影接上装配', () => {
  it('注入判定读口 → detail.newsAnalysisDetail 出现（对象＝中文标题）', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, {
      newsJudgementOf: itemId => (itemId === ITEM_ID ? JUDGEMENT : undefined),
      isDeepReviewTransferred: runId => runId === RUN_ID
    }, true)

    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.newsAnalysisDetail?.object?.title).toBe('参议院即将在停摆期限前数小时审议资金法案')
    // 没给市场/受众时「影响哪些市场 · 谁最关心」整行缺席，不拼空句。
    expect(detail.newsAnalysisDetail?.verdict).toBeUndefined()
    // 同一处注入的深评判据：真才出现，不做默认值。
    expect(detail.items.at(-1)?.deepReviewTransferred).toBe(true)
    sqlite.close()
  })

  it('不注入判定读口 → 字段缺席、不抛', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, {}, true)

    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.newsAnalysisDetail).toBeUndefined()
    expect(detail.items.at(-1)?.deepReviewTransferred).toBeUndefined()
    sqlite.close()
  })

  it('有 runId 但这次运行没有摘要 → 投影无处可投影，字段缺席、不抛', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, { newsJudgementOf: () => JUDGEMENT }, false)

    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.newsAnalysisDetail).toBeUndefined()
    sqlite.close()
  })

  it('深评判据为假 → 不出现标记（不是「否」的一句话，就是一个字段也没有）', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, {
      newsJudgementOf: () => JUDGEMENT,
      isDeepReviewTransferred: () => false
    }, true)

    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.items.at(-1)?.deepReviewTransferred).toBeUndefined()
    sqlite.close()
  })

  it('量级与受众经 setDetailReaders 注入：详情 why 有量级三字段与受众', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, {
      newsJudgementOf: itemId => (itemId === ITEM_ID ? { titleZh: '参议院即将在停摆期限前数小时审议资金法案', audience: '矿企' } : undefined),
      magnitudeOf: () => ({ score: 18, magnitude: 7,systemic: false, sensitivity: 'medium' })
    }, true)

    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.newsAnalysisDetail?.why).toEqual({ score: 18, magnitude: 7,systemic: false, sensitivity: 'medium', audience: '矿企' })
    // 2026-12-13 口径：结论行只留「影响哪些市场」，受众单独成块，不重复。
    expect(detail.newsAnalysisDetail?.audienceText).toBe('矿企')
    sqlite.close()
  })


  it('评分组成经 setDetailReaders 注入：素材行逐字段进详情，reason_text 不上屏', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = succeededRepository(sqlite, {
      newsJudgementOf: itemId => (itemId === ITEM_ID ? { titleZh: '标题', audience: '矿企' } : undefined),
      materialsOf: () => ({
        text: { title_zh: '中文标题', fact_text: '事实句', event_kind: 'exploit', audience: '矿企', reason_text: '偏空：不上屏' },
        lists: { entity: ['Hylo'] },
        // 闸门单位是清单总分（2026-12-15）。
        numbers: { magnitude: 7, magnitude_score: 18 },
        booleans: { systemic: false, deep_read: true },
        sensitivity: 'medium',
        failed: []
      })
    }, true)
    const detail = detailOf(repository, workKeyOf(sqlite.database))
    expect(detail.newsAnalysisDetail?.scoringComposition?.rows.map(row => row.field)).toEqual([
      'title_zh', 'fact_text', 'event_kind', 'entity', 'magnitude', 'systemic', 'sensitivity', 'audience', 'deep_read'
    ])
    expect(detail.newsAnalysisDetail?.scoringComposition?.rows.find(row => row.field === 'event_kind')?.value).toBe('漏洞利用')
    expect(detail.newsAnalysisDetail?.scoringComposition?.gates[0]).toEqual({ tier: 'list', met: true, magnitude: 7 })
    sqlite.close()
  })

})
