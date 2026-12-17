import type { GremlinID, Value } from './api/types'

function firstStringValue(vals: Value[] | undefined): string | null {
  if (!vals?.length) {
    return null
  }
  const first = vals[0]
  if (first.type === 'scalar' && first.scalar?.kind === 'string') {
    return String(first.scalar.value)
  }
  return null
}

// displayName picks the label shown for a vertex in chips and on the graph:
// name, then title, then the first string property (sorted by key), else the id.
export function displayName(props: Record<string, Value[]> | undefined, id: GremlinID): string {
  if (props) {
    for (const preferred of ['name', 'title']) {
      const found = firstStringValue(props[preferred])
      if (found !== null) {
        return found
      }
    }
    for (const key of Object.keys(props).sort()) {
      const found = firstStringValue(props[key])
      if (found !== null) {
        return found
      }
    }
  }
  return id.value
}
