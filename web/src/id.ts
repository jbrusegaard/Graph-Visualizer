import type { GremlinID } from './api/types'

export function idKey(id: GremlinID): string {
  return `${id.type}:${id.value}`
}
