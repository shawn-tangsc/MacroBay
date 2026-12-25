import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createBloggerMetricsStore } from './bloggerMetricsStore'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function v1Database(): string {
  const dir = mkdtempSync(join(tmpdir(), 'blogger-metrics-v1-'))
  dirs.push(dir)
  const path = join(dir, 'intelligence-blogger-metrics.sqlite')
  const db = openSqliteDatabase(path)
  db.exec(`
    create table blogger_post_growth_push (
      post_key text not null, channel text not null, state text not null, attempts integer not null default 0,
      speed_per_hour integer not null, age_band text not null, threshold_per_hour integer not null,
      t0_observed_at text not null, t1_observed_at text not null, rendered_json text,
      notification_record_id text, last_error text, created_at text not null, updated_at text not null,
      primary key (post_key, channel)
    );
    insert into blogger_post_growth_push (
      post_key, channel, state, attempts, speed_per_hour, age_band, threshold_per_hour,
      t0_observed_at, t1_observed_at, rendered_json, created_at, updated_at
    ) values (
      'x-post:old', 'phone', 'pending', 0, 5000, '0-30m', 1500,
      '2026-12-24T20:05:00.000Z', '2026-12-24T20:10:00.000Z',
      '{"zh-CN":{"title":"旧标题","body":"旧句","reason":"旧理由","reasonKind":"internal"}}',
      '2026-12-24T20:10:00.000Z', '2026-12-24T20:10:00.000Z'
    );
    pragma user_version = 1;
  `)
  db.close()
  return path
}

describe('bloggerMetricsStore schema 1 → 2（actions_json 列）', () => {
  it('reads v1 pending row with actions_json null; new claim writes actions; idempotent reopen', () => {
    const path = v1Database()
    const store = createBloggerMetricsStore(path)
    const old = store.growthPushOf('x-post:old', 'phone')!
    expect(old.state).toBe('pending')
    expect(old.actionsJson).toBeUndefined()
    expect(old.renderedJson).toContain('旧句')
    expect(store.claimGrowthPush({
      postKey: 'x-post:new', channel: 'phone', state: 'pending',
      speedPerHour: 6000, ageBand: '30-60m', thresholdPerHour: 4000,
      t0ObservedAt: '2026-12-25T06:10:00.000Z', t1ObservedAt: '2026-12-25T06:20:00.000Z',
      renderedJson: '{}', actionsJson: '[{"id":"open-blogger-post"}]', now: '2026-12-25T06:30:00.000Z'
    })).toBe(true)
    expect(store.growthPushOf('x-post:new', 'phone')?.actionsJson).toBe('[{"id":"open-blogger-post"}]')
    store.close()
    const db = openSqliteDatabase(path, { readOnly: true })
    expect((db.prepare('pragma user_version').get() as { user_version?: number }).user_version).toBe(2)
    db.close()
    const reopened = createBloggerMetricsStore(path)
    expect(reopened.growthPushOf('x-post:old', 'phone')?.actionsJson).toBeUndefined()
    expect(reopened.growthPushOf('x-post:new', 'phone')?.actionsJson).toBe('[{"id":"open-blogger-post"}]')
    reopened.close()
  })
})
