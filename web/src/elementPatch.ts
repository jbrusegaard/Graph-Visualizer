import type { ElementDetail, GremlinID, Value } from './api/types'

function sameID(a: GremlinID | undefined, b: GremlinID | undefined): boolean {
  return !!a && !!b && a.type === b.type && a.value === b.value
}

export function patchElementValue(value: Value, detail: ElementDetail): Value {
  if (
    value.type === 'vertex' &&
    detail.kind === 'vertex' &&
    detail.vertex &&
    sameID(value.id, detail.vertex.vertex.id)
  ) {
    return {
      ...value,
      label: detail.vertex.vertex.label,
      props: detail.vertex.vertex.props,
    }
  }
  if (
    value.type === 'edge' &&
    detail.kind === 'edge' &&
    detail.edge &&
    sameID(value.id, detail.edge.edge.id)
  ) {
    return {
      ...value,
      label: detail.edge.edge.label,
      props: detail.edge.edge.props,
    }
  }

  let propsChanged = false
  let props = value.props
  if (value.props) {
    const patched: Record<string, Value[]> = {}
    for (const [key, vals] of Object.entries(value.props)) {
      const nextVals = vals.map((v) => patchElementValue(v, detail))
      if (nextVals.some((v, i) => v !== vals[i])) {
        propsChanged = true
      }
      patched[key] = nextVals
    }
    if (propsChanged) {
      props = patched
    }
  }

  let entriesChanged = false
  let entries = value.entries
  if (value.entries) {
    entries = value.entries.map((entry) => {
      const key = patchElementValue(entry.key, detail)
      const val = patchElementValue(entry.value, detail)
      if (key === entry.key && val === entry.value) {
        return entry
      }
      entriesChanged = true
      return { key, value: val }
    })
    if (!entriesChanged) {
      entries = value.entries
    }
  }

  let itemsChanged = false
  let items = value.items
  if (value.items) {
    items = value.items.map((item) => patchElementValue(item, detail))
    itemsChanged = items.some((item, i) => item !== value.items![i])
    if (!itemsChanged) {
      items = value.items
    }
  }

  let propValueChanged = false
  let propValue = value.propValue
  if (value.propValue) {
    propValue = patchElementValue(value.propValue, detail)
    propValueChanged = propValue !== value.propValue
    if (!propValueChanged) {
      propValue = value.propValue
    }
  }

  if (!propsChanged && !entriesChanged && !itemsChanged && !propValueChanged) {
    return value
  }
  return {
    ...value,
    ...(propsChanged ? { props } : {}),
    ...(entriesChanged ? { entries } : {}),
    ...(itemsChanged ? { items } : {}),
    ...(propValueChanged ? { propValue } : {}),
  }
}
