// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { buildSceneGraph } from './homeSceneGraph'
import type { SceneNode } from './homeSceneNodes'
import type { ResolvedHomeScreen } from './homeScreenText'

const screen: ResolvedHomeScreen = {
  title: 't', terminalTitle: 'zsh', terminalIntro: [], duty: { label: '', facts: [] }, usage: { title: '', meta: '' },
  roles: [], tasks: [], flows: []
}

function nodeOf(id: string, kind: 'lead' | 'external' | 'member'): SceneNode {
  return {
    slot: 0, kind, x: 100, y: 100, element: document.createElement('div'), tag: document.createElement('div'),
    role: { id, kind, name: id, roleTitle: '', status: 'active', accent: '#fff' }
  } as unknown as SceneNode
}

describe('首页舞台图：没有中枢时不崩、不画主干边', () => {
  it('缺 coordinator（无 kind=lead）时仍能构图，且没有 spoke/spine 边', () => {
    const nodes = [nodeOf('channel-bot', 'external'), nodeOf('zodiac-rat', 'member'), nodeOf('zodiac-ox', 'member')]
    const graph = buildSceneGraph({
      nodes,
      width: 800,
      height: 600,
      screen: { ...screen, externalLinks: ['zodiac-rat'] },
      random: () => 0.5
    })
    expect(graph.edges.some((edge) => edge.type === 'spoke' || edge.type === 'spine' || edge.type === 'channel')).toBe(false)
  })

  it('有 coordinator 时才连主干边', () => {
    const nodes = [nodeOf('chief', 'lead'), nodeOf('channel-bot', 'external'), nodeOf('zodiac-rat', 'member')]
    const graph = buildSceneGraph({ nodes, width: 800, height: 600, screen, random: () => 0.5 })
    expect(graph.edges.some((edge) => edge.type === 'spoke')).toBe(true)
    expect(graph.edges.some((edge) => edge.type === 'spine')).toBe(true)
  })
})
