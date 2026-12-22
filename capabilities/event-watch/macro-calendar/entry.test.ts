import { describe, expect, it } from 'vitest'

import { calendarStandardTablePolicy } from '@capabilities/event-watch'

/** E2：标准表运行时已进入 event-watch 公开入口（搬前先红，搬后绿）。 */
describe('event-watch standard table entry (E2)', () => {
  it('exports the standard table policy from the package entry', () => {
    expect(calendarStandardTablePolicy).toBeDefined()
  })
})
