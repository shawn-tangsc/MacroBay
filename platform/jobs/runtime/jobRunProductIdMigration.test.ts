import { describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { migrateJobRunProductIds } from './jobRunProductIdMigration'

describe('job run product id migration', () => {
  it('updates legacy product ids in job_runs and leaves other products alone', () => {
    const db = openSqliteDatabase(':memory:')
    db.exec('create table job_runs (id text primary key, product_id text)')
    const insert = db.prepare('insert into job_runs (id, product_id) values (?, ?)')
    insert.run('run-1', 'legacy-product')
    insert.run('run-2', 'other-product')

    migrateJobRunProductIds(db, new Map([['legacy-product', 'new-product']]))

    expect(db.prepare('select id, product_id from job_runs order by id').all()).toEqual([
      { id: 'run-1', product_id: 'new-product' },
      { id: 'run-2', product_id: 'other-product' }
    ])
    db.close()
  })
})
