import { describe, expect, it } from 'vitest'

import { compactPrimitiveArrays, compactPrimitiveJson, compactPrimitiveObjects } from './renderJson'

describe('capabilityRegistry 渲染压缩', () => {
  it('只含原始值的对象压成一行，含对象或数组的对象保持逐行', () => {
    const json = JSON.stringify({
      id: 'x',
      nested: { a: 1, b: 'two', c: true, d: null },
      withArray: { a: 1, list: ['x', 'y'] },
      list: ['a', 'b']
    }, null, 2)
    const compacted = compactPrimitiveObjects(json)
    expect(compacted).toContain('{ "a": 1, "b": "two", "c": true, "d": null }')
    expect(compacted).toContain('"withArray": {')
    expect(compacted).toContain('"list": [\n')
    expect(JSON.parse(compacted)).toEqual(JSON.parse(json))
  })

  it('统一入口同时压缩原始值对象与原始值数组，语义不变', () => {
    const json = JSON.stringify({ value: { id: 'market-open' }, list: ['a', 'b'] }, null, 2)
    const compacted = compactPrimitiveJson(json)
    expect(compacted).toBe(`{
  "value": { "id": "market-open" },
  "list": ["a", "b"]
}`)
    expect(JSON.parse(compacted)).toEqual(JSON.parse(json))
    expect(compactPrimitiveArrays(json)).toContain('"list": ["a", "b"]')
  })
})
