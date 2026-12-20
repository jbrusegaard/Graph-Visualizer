import cytoscape from 'cytoscape'
import fcose from 'cytoscape-fcose'
import type { GraphElementModel, GraphLayout } from './graphModel'

let fcoseRegistered = false

export function ensureFcose() {
  if (!fcoseRegistered) {
    cytoscape.use(fcose as cytoscape.Ext)
    fcoseRegistered = true
  }
}

export function layoutOptions(name: GraphLayout): cytoscape.LayoutOptions {
  if (name === 'concentric') {
    return { name: 'concentric', animate: false, padding: 30, minNodeSpacing: 30 } as cytoscape.LayoutOptions
  }
  if (name === 'grid') {
    return { name: 'grid', animate: false, padding: 30 } as cytoscape.LayoutOptions
  }
  return {
    name: 'fcose',
    animate: false,
    randomize: false,
    fit: true,
    padding: 30,
    nodeDimensionsIncludeLabels: false,
    idealEdgeLength: 120,
    nodeRepulsion: 16000,
  } as unknown as cytoscape.LayoutOptions
}

export function computeLayoutPositions(
  elements: GraphElementModel[],
  name: GraphLayout,
): Map<string, { x: number; y: number }> {
  ensureFcose()
  const options = layoutOptions(name) as cytoscape.LayoutOptions & { randomize?: boolean }
  if (name === 'fcose') {
    options.randomize = true
  }
  const cy = cytoscape({
    headless: true,
    elements: elements.map((element) => ({ data: element })),
    style: [],
  })
  try {
    cy.layout(options).run()
    const positions = new Map<string, { x: number; y: number }>()
    cy.nodes().forEach((node) => {
      positions.set(node.id(), { x: node.position('x'), y: node.position('y') })
    })
    return positions
  } finally {
    cy.destroy()
  }
}
