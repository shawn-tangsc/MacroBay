import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { newsAnalysisIoQuestionsOf } from './newsAnalysisIoReader'

/**
 * 六问原文读口（用户 2026-12-13：「那么多问的结果都留痕了吗？」——留了，在 mi_analysis_io）。
 *
 * 三条判据：有答复 → 一条带人话名与原文；没答复/压不出来 → 这一条缺席（不写「未回答」）；
 * 一行都没有/表读不出来 → undefined（整块不画）。
 */
function seed(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_io (id text primary key, analysis_run_id text, call_index integer, prompt_gzip blob, output_gzip blob)')
  return database
}

const gz = (text: string) => new Uint8Array(gzipSync(Buffer.from(text, 'utf8')))
const prompt = (question: string) => gz(JSON.stringify([{ role: 'system', content: '规则' }, { role: 'user', content: question }]))

describe('newsAnalysisIoQuestionsOf', () => {
  it('有答复的每一问：人话名 + 原文 + 题面要点；压不出来的那一问缺席', () => {
    const database = seed()
    database.prepare('insert into mi_analysis_io values (?,?,?,?,?)').run('io-1', 'run-1', 1, prompt('这条新闻是什么？'), gz('Accretion 承认误判。'))
    database.prepare('insert into mi_analysis_io values (?,?,?,?,?)').run('io-2', 'run-1', 2, prompt('影响哪个市场？'), gz('影响 Solana 生态。'))
    // 第三问压不出来：这一条必须缺席，不写「未回答」。
    database.prepare('insert into mi_analysis_io values (?,?,?,?,?)').run('io-3', 'run-1', 3, prompt('读数核对？'), new Uint8Array([1, 2, 3]))

    const answers = newsAnalysisIoQuestionsOf(database, 'run-1')
    expect(answers).toHaveLength(2)
    expect(answers?.[0]).toMatchObject({ index: 1, name: '这条新闻是什么', answer: 'Accretion 承认误判。' })
    expect(answers?.[1]).toMatchObject({ index: 2, name: '影响哪个市场' })
    expect(JSON.stringify(answers)).not.toContain('未回答')
    // 题面要点取最后一条 user 的内容，不回显原始 JSON。
    expect(answers?.[0]?.promptExcerpt).toBe('这条新闻是什么？')
    database.close()
  })

  it('没有行 / 表读不出来：undefined（整块不画），不抛', () => {
    const database = seed()
    expect(newsAnalysisIoQuestionsOf(database, 'run-missing')).toBeUndefined()
    database.exec('drop table mi_analysis_io')
    expect(newsAnalysisIoQuestionsOf(database, 'run-1')).toBeUndefined()
    database.close()
  })
})
