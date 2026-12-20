import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeLayoutPositions, layoutOptions } from './graphLayout'
import type { GraphElementModel } from './graphModel'

const layoutMock = vi.hoisted(() => ({
  destroyed: 0,
  options: [] as any[],
  layoutOptions: [] as any[],
}))

vi.mock('cytoscape', () => {
  const fn: any = vi.fn((options: any) => {
    layoutMock.options.push(options)
    const nodes = [
      { id: () => 'string:alice', position: (key: string) => (key === 'x' ? 10 : 20) },
      { id: () => 'string:bob', position: (key: string) => (key === 'x' ? 30 : 40) },
    ]
    return {
      layout: vi.fn((options: any) => {
        layoutMock.layoutOptions.push(options)
        return { run: vi.fn() }
      }),
      nodes: vi.fn(() => ({
        forEach: (callback: (node: any) => void) => nodes.forEach(callback),
      })),
      destroy: vi.fn(() => {
        layoutMock.destroyed++
      }),
    }
  })
  fn.use = vi.fn()
  return { default: fn }
})

vi.mock('cytoscape-fcose', () => ({ default: {} }))

describe('graphLayout', () => {
  beforeEach(() => {
    layoutMock.destroyed = 0
    layoutMock.options.length = 0
    layoutMock.layoutOptions.length = 0
  })

  it('retains the established fcose layout options', () => {
    expect(layoutOptions('fcose')).toMatchObject({
      name: 'fcose',
      animate: false,
      randomize: false,
      fit: true,
      padding: 30,
      nodeDimensionsIncludeLabels: false,
      idealEdgeLength: 120,
      nodeRepulsion: 16000,
    })
  })

  it('computes headless positions and destroys the temporary graph', () => {
    const elements: GraphElementModel[] = [
      { id: 'string:alice', label: 'Alice' },
      { id: 'string:bob', label: 'Bob' },
    ]
    const positions = computeLayoutPositions(elements, 'concentric')
    expect(layoutMock.options[0].headless).toBe(true)
    expect(layoutMock.options[0].layout).toBeUndefined()
    expect(layoutMock.layoutOptions).toHaveLength(1)
    expect(positions).toEqual(
      new Map([
        ['string:alice', { x: 10, y: 20 }],
        ['string:bob', { x: 30, y: 40 }],
      ]),
    )
    expect(layoutMock.destroyed).toBe(1)
  })

  it('randomizes only the headless force initialization', () => {
    expect(layoutOptions('fcose')).toMatchObject({ randomize: false })
    computeLayoutPositions([{ id: 'string:alice', label: 'Alice' }], 'fcose')
    expect(layoutMock.layoutOptions[0].randomize).toBe(true)
  })
})
