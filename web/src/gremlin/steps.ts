import {
  EDGE,
  NONE,
  NUMBER,
  OBJECT,
  PATH,
  PROPERTY,
  SOURCE,
  STRING,
  UNKNOWN,
  VERTEX,
  acceptsInput,
  applyOutput,
  listOf,
  mapOf,
} from './types'
import type { InputKind, OutputRule, StepKind, StepSpec, TypeInfo } from './types'

const same: OutputRule = { kind: 'same' }
const fixed = (type: TypeInfo): OutputRule => ({ kind: 'fixed', type })
const list: OutputRule = { kind: 'wrap', collection: 'List' }
const set: OutputRule = { kind: 'wrap', collection: 'Set' }
const unfold: OutputRule = { kind: 'unfold' }
const elementProperty: OutputRule = { kind: 'elementProperty' }

function spec(
  name: string,
  signature: string,
  description: string,
  kind: StepKind,
  accepts: InputKind[] | 'Any',
  output: OutputRule,
  args?: StepSpec['args'],
): StepSpec {
  return { name, signature, description, kind, accepts, output, args }
}

const labelAuto = { kind: 'label' as const, family: 'auto' as const }
const labelAutoFirst = { index: 0, kind: 'label' as const, family: 'auto' as const }
const labelVertex = { index: 0, kind: 'label' as const, family: 'vertex' as const }
const labelEdge = { kind: 'label' as const, family: 'edge' as const }
const labelEdgeFirst = { index: 0, kind: 'label' as const, family: 'edge' as const }
const keyAuto = { kind: 'key' as const, family: 'auto' as const }
const keyAutoFirst = { index: 0, kind: 'key' as const, family: 'auto' as const }

export const SOURCE_STEPS: StepSpec[] = [
  spec('V', 'V(...ids)', 'Start a traversal from all vertices, optionally filtered by id.', 'source', ['Source'], fixed(VERTEX)),
  spec('E', 'E(...ids)', 'Start a traversal from all edges, optionally filtered by id.', 'source', ['Source'], fixed(EDGE)),
  spec('addV', 'addV(label?)', 'Add a new vertex with an optional label.', 'source', ['Source'], fixed(VERTEX), [labelVertex]),
  spec('addE', 'addE(label)', 'Add a new edge with the given label.', 'source', ['Source'], fixed(EDGE), [labelEdgeFirst]),
  spec('inject', 'inject(...values)', 'Start a traversal from the given values.', 'source', ['Source'], fixed(OBJECT)),
  spec('withSideEffect', 'withSideEffect(key, value)', 'Attach a side effect to the traversal source.', 'source', ['Source'], fixed(SOURCE)),
]

export const TRAVERSAL_STEPS: StepSpec[] = [
  // Filters
  spec('has', 'has(key, value) | has(label, key, value)', 'Filter elements by a property key and value.', 'filter', ['Vertex', 'Edge', 'VertexProperty'], same, [keyAutoFirst, labelAutoFirst]),
  spec('hasLabel', 'hasLabel(label, ...)', 'Filter elements by label.', 'filter', ['Vertex', 'Edge', 'VertexProperty'], same, [labelAuto]),
  spec('hasId', 'hasId(id, ...)', 'Filter elements by id.', 'filter', ['Vertex', 'Edge', 'VertexProperty'], same),
  spec('hasKey', 'hasKey(key, ...)', 'Filter properties by key.', 'filter', ['VertexProperty', 'Property'], same, [keyAuto]),
  spec('hasValue', 'hasValue(value, ...)', 'Filter properties by value.', 'filter', ['VertexProperty', 'Property'], same),
  spec('hasNot', 'hasNot(key)', 'Filter elements that do not have the given property.', 'filter', ['Vertex', 'Edge', 'VertexProperty'], same, [keyAutoFirst]),
  spec('is', 'is(value)', 'Filter values using a predicate.', 'filter', 'Any', same),
  spec('where', 'where(predicate)', 'Filter traversers using a predicate or traversal.', 'filter', 'Any', same),
  spec('filter', 'filter(predicate)', 'Keep traversers that satisfy a predicate.', 'filter', 'Any', same),
  spec('dedup', 'dedup(...labels)', 'Remove duplicate traversers.', 'filter', 'Any', same),
  spec('simplePath', 'simplePath()', 'Keep paths without repeated objects.', 'filter', 'Any', same),
  spec('cyclicPath', 'cyclicPath()', 'Keep paths with repeated objects.', 'filter', 'Any', same),
  spec('and', 'and(traversal, ...)', 'Keep traversers that satisfy every traversal.', 'filter', 'Any', same),
  spec('or', 'or(traversal, ...)', 'Keep traversers that satisfy at least one traversal.', 'filter', 'Any', same),
  spec('not', 'not(traversal)', 'Keep traversers that do not satisfy the traversal.', 'filter', 'Any', same),
  spec('coin', 'coin(probability)', 'Randomly keep traversers.', 'filter', 'Any', same),
  spec('sample', 'sample(amount)', 'Randomly select traversers.', 'filter', 'Any', same),
  spec('timeLimit', 'timeLimit(ms)', 'Limit traversal execution time.', 'filter', 'Any', same),
  spec('barrier', 'barrier()', 'Synchronize traversal computation.', 'filter', 'Any', same),
  spec('none', 'none()', 'Discard all traversers.', 'filter', 'Any', same),
  spec('identity', 'identity()', 'Pass each traverser through unchanged.', 'map', 'Any', same),
  spec('addV', 'addV(label?)', 'Add a new vertex from the current traverser.', 'map', 'Any', fixed(VERTEX), [labelVertex]),
  spec('addE', 'addE(label)', 'Add a new edge from the current traverser.', 'map', 'Any', fixed(EDGE), [labelEdgeFirst]),
  spec('inject', 'inject(...values)', 'Insert the given values into the traversal.', 'flatMap', 'Any', fixed(OBJECT)),

  // Element and value steps
  spec('id', 'id()', 'Return the element id.', 'map', ['Vertex', 'Edge', 'VertexProperty'], fixed(OBJECT)),
  spec('label', 'label()', 'Return the element label.', 'map', ['Vertex', 'Edge', 'VertexProperty'], fixed(STRING)),
  spec('key', 'key()', 'Return the property key.', 'map', ['VertexProperty', 'Property'], fixed(STRING)),
  spec('value', 'value()', 'Return the property value.', 'map', ['VertexProperty', 'Property'], fixed(OBJECT)),
  spec('values', 'values(...keys)', 'Return property values.', 'flatMap', 'Any', fixed(OBJECT), [keyAuto]),
  spec('valueMap', 'valueMap(...keys)', 'Return a map of property keys to lists of values.', 'map', ['Vertex', 'Edge', 'VertexProperty'], fixed(mapOf(STRING, listOf(OBJECT))), [keyAuto]),
  spec('elementMap', 'elementMap(...keys)', 'Return a map including element id, label, and properties.', 'map', ['Vertex', 'Edge', 'VertexProperty'], fixed(mapOf(OBJECT, OBJECT)), [keyAuto]),
  spec('propertyMap', 'propertyMap(...keys)', 'Return a map of property keys to properties.', 'map', ['Vertex', 'Edge', 'VertexProperty'], fixed(mapOf(STRING, listOf(PROPERTY))), [keyAuto]),
  spec('properties', 'properties(...keys)', 'Return properties of an element.', 'flatMap', ['Vertex', 'Edge', 'VertexProperty'], elementProperty, [keyAuto]),
  spec('property', 'property(key, value)', 'Set a property on an element.', 'modulator', ['Vertex', 'Edge', 'VertexProperty'], same, [keyAutoFirst]),
  spec('map', 'map(traversal)', 'Map each traverser through a traversal.', 'map', 'Any', fixed(OBJECT)),
  spec('flatMap', 'flatMap(traversal)', 'Flat-map each traverser through a traversal.', 'flatMap', 'Any', fixed(OBJECT)),

  // Graph navigation
  spec('out', 'out(...labels)', 'Traverse outgoing edges to adjacent vertices.', 'flatMap', ['Vertex'], fixed(VERTEX), [labelEdge]),
  spec('in', 'in(...labels)', 'Traverse incoming edges to adjacent vertices.', 'flatMap', ['Vertex'], fixed(VERTEX), [labelEdge]),
  spec('both', 'both(...labels)', 'Traverse both directions to adjacent vertices.', 'flatMap', ['Vertex'], fixed(VERTEX), [labelEdge]),
  spec('outE', 'outE(...labels)', 'Traverse outgoing edges.', 'flatMap', ['Vertex'], fixed(EDGE), [labelEdge]),
  spec('inE', 'inE(...labels)', 'Traverse incoming edges.', 'flatMap', ['Vertex'], fixed(EDGE), [labelEdge]),
  spec('bothE', 'bothE(...labels)', 'Traverse edges in both directions.', 'flatMap', ['Vertex'], fixed(EDGE), [labelEdge]),
  spec('outV', 'outV()', 'Move from an edge to its outgoing vertex.', 'map', ['Edge'], fixed(VERTEX)),
  spec('inV', 'inV()', 'Move from an edge to its incoming vertex.', 'map', ['Edge'], fixed(VERTEX)),
  spec('bothV', 'bothV()', 'Move from an edge to both endpoint vertices.', 'flatMap', ['Edge'], fixed(VERTEX)),
  spec('otherV', 'otherV()', 'Move from an edge to the vertex that was not traversed from.', 'map', ['Edge'], fixed(VERTEX)),
  spec('to', 'to(label)', 'Reference a step label or target vertex.', 'modulator', 'Any', same),
  spec('from', 'from(label)', 'Reference a step label or source vertex.', 'modulator', 'Any', same),

  // Path and selectors
  spec('path', 'path()', 'Return the path of a traverser.', 'map', 'Any', fixed(PATH)),
  spec('select', 'select(labels...)', 'Select values from labeled steps.', 'map', 'Any', fixed(mapOf(STRING, OBJECT))),
  spec('project', 'project(keys...)', 'Project selected values into a map.', 'map', 'Any', fixed(mapOf(STRING, OBJECT))),
  spec('by', 'by(key) | by(traversal)', 'Modulate how a step produces its result.', 'modulator', 'Any', same, [keyAuto]),
  spec('order', 'order()', 'Order traversers by a comparator.', 'modulator', 'Any', same),
  spec('group', 'group()', 'Group traversers into a map.', 'map', 'Any', fixed(mapOf(OBJECT, OBJECT))),
  spec('groupCount', 'groupCount()', 'Count traversers grouped by key.', 'map', 'Any', fixed(mapOf(OBJECT, NUMBER))),
  spec('aggregate', 'aggregate(label)', 'Aggregate traversers as a side effect.', 'modulator', 'Any', same),
  spec('store', 'store(label)', 'Store traversers as a side effect.', 'modulator', 'Any', same),
  spec('cap', 'cap(label)', 'Return a stored side effect.', 'map', 'Any', fixed(OBJECT)),
  spec('sack', 'sack() | sack(operator)', 'Read or update a traverser sack.', 'modulator', 'Any', same),
  spec('subgraph', 'subgraph(label)', 'Collect traversed edges and vertices into a subgraph.', 'modulator', 'Any', same),
  spec('tree', 'tree()', 'Return the traversal tree.', 'map', 'Any', fixed(OBJECT)),

  // Branching and repetition
  spec('local', 'local(traversal)', 'Apply a traversal to each traverser locally.', 'branch', 'Any', same),
  spec('union', 'union(traversal, ...)', 'Apply multiple traversals to each traverser.', 'branch', 'Any', same),
  spec('optional', 'optional(traversal)', 'Apply a traversal if it produces a result.', 'branch', 'Any', same),
  spec('coalesce', 'coalesce(traversal, ...)', 'Apply the first traversal that produces a result.', 'branch', 'Any', same),
  spec('choose', 'choose(predicate, then, else)', 'Conditionally choose a traversal.', 'branch', 'Any', same),
  spec('branch', 'branch(traversal)', 'Route traversers to different traversals.', 'branch', 'Any', same),
  spec('repeat', 'repeat(traversal)', 'Repeat a traversal until a condition is met.', 'repeat', 'Any', same),
  spec('emit', 'emit(predicate?)', 'Emit traversers while repeating.', 'modulator', 'Any', same),
  spec('until', 'until(predicate)', 'Stop repeating when a predicate is met.', 'modulator', 'Any', same),
  spec('times', 'times(n)', 'Repeat a traversal a fixed number of times.', 'modulator', 'Any', same),
  spec('option', 'option(pick, traversal)', 'Choose a branch for a particular pick.', 'modulator', 'Any', same),

  // Modulators and scalar operations
  spec('as', 'as(label)', 'Label the current step.', 'modulator', 'Any', same),
  spec('constant', 'constant(value)', 'Return the same constant for every traverser.', 'map', 'Any', fixed(OBJECT)),
  spec('math', 'math(expression)', 'Evaluate a mathematical expression.', 'map', 'Any', fixed(NUMBER)),
  spec('format', 'format(template)', 'Format a string from the traverser.', 'map', 'Any', fixed(STRING)),

  // Collections and terminals
  spec('unfold', 'unfold()', 'Flatten a collection, map, or iterator into its elements.', 'flatMap', 'Any', unfold),
  spec('fold', 'fold()', 'Collect all traversers into a list.', 'map', 'Any', list),
  spec('count', 'count()', 'Count the traversers.', 'map', 'Any', fixed(NUMBER)),
  spec('sum', 'sum()', 'Sum numeric traversers.', 'map', 'Any', fixed(NUMBER)),
  spec('min', 'min()', 'Return the minimum traverser.', 'map', 'Any', fixed(NUMBER)),
  spec('max', 'max()', 'Return the maximum traverser.', 'map', 'Any', fixed(NUMBER)),
  spec('mean', 'mean()', 'Return the average of numeric traversers.', 'map', 'Any', fixed(NUMBER)),
  spec('limit', 'limit(n)', 'Limit the number of traversers.', 'modulator', 'Any', same),
  spec('range', 'range(low, high)', 'Keep traversers within a range of positions.', 'modulator', 'Any', same),
  spec('skip', 'skip(n)', 'Skip the first n traversers.', 'modulator', 'Any', same),
  spec('tail', 'tail(n?)', 'Keep the last traversers.', 'modulator', 'Any', same),
  spec('explain', 'explain()', 'Explain how the traversal will be executed.', 'terminal', 'Any', fixed(OBJECT)),
  spec('profile', 'profile()', 'Profile the traversal execution.', 'terminal', 'Any', fixed(OBJECT)),
  spec('next', 'next()', 'Return the next result of the traversal.', 'terminal', 'Any', same),
  spec('toList', 'toList()', 'Collect the traversal results into a list.', 'terminal', 'Any', list),
  spec('toSet', 'toSet()', 'Collect the traversal results into a set.', 'terminal', 'Any', set),
  spec('toBulkSet', 'toBulkSet()', 'Collect the traversal results into a bulk set.', 'terminal', 'Any', set),
  spec('iterate', 'iterate()', 'Execute the traversal and discard the results.', 'terminal', 'Any', fixed(NONE)),
]

export const SOURCE_BY_NAME = new Map(SOURCE_STEPS.map((s) => [s.name, s]))
export const TRAVERSAL_BY_NAME = new Map(TRAVERSAL_STEPS.map((s) => [s.name, s]))
export const ALL_STEPS: StepSpec[] = [...SOURCE_STEPS, ...TRAVERSAL_STEPS]

export function stepFor(root: 'g' | '__', name: string, input: TypeInfo): StepSpec | undefined {
  if (input.kind === 'Source') {
    return SOURCE_BY_NAME.get(name)
  }
  return TRAVERSAL_BY_NAME.get(name)
}

export function inferStepFor(
  root: 'g' | '__',
  name: string,
  input: TypeInfo,
  argCount = 0,
): TypeInfo {
  if (input.kind === 'Unknown') {
    return UNKNOWN
  }
  const step = stepFor(root, name, input)
  if (!step) {
    return UNKNOWN
  }
  if (!acceptsInput(step, input)) {
    return UNKNOWN
  }
  if (
    argCount > 0 &&
    (name === 'group' || name === 'groupCount' || name === 'profile' || name === 'tree')
  ) {
    return input
  }
  if (name === 'select') {
    return argCount > 1 ? mapOf(STRING, OBJECT) : OBJECT
  }
  return applyOutput(step.output, input)
}

export function stepsForInput(root: 'g' | '__', input: TypeInfo): StepSpec[] {
  if (input.kind === 'Source') {
    return SOURCE_STEPS
  }
  if (input.kind === 'Unknown') {
    return TRAVERSAL_STEPS
  }
  return TRAVERSAL_STEPS.filter((step) => acceptsInput(step, input))
}

export function isSpecificFor(step: StepSpec, input: TypeInfo): boolean {
  return (
    input.kind !== 'Any' &&
    input.kind !== 'Unknown' &&
    step.accepts !== 'Any' &&
    step.accepts.includes(input.kind)
  )
}


export interface EnumMemberSpec {
  name: string
  description: string
}

export const ENUM_ROOTS: Record<string, EnumMemberSpec[]> = {
  P: [
    { name: 'eq', description: 'Equal to the given value.' },
    { name: 'neq', description: 'Not equal to the given value.' },
    { name: 'lt', description: 'Less than the given value.' },
    { name: 'lte', description: 'Less than or equal to the given value.' },
    { name: 'gt', description: 'Greater than the given value.' },
    { name: 'gte', description: 'Greater than or equal to the given value.' },
    { name: 'within', description: 'Match any value in the given collection.' },
    { name: 'without', description: 'Match none of the values in the given collection.' },
    { name: 'between', description: 'Match a value in the range start..end.' },
    { name: 'inside', description: 'Match a value strictly inside the range start..end.' },
    { name: 'outside', description: 'Match a value outside the range start..end.' },
    { name: 'not', description: 'Negate another predicate.' },
  ],
  TextP: [
    { name: 'containing', description: 'Match strings containing the given text.' },
    { name: 'startingWith', description: 'Match strings starting with the given text.' },
    { name: 'endingWith', description: 'Match strings ending with the given text.' },
    { name: 'notContaining', description: 'Match strings not containing the given text.' },
    { name: 'notStartingWith', description: 'Match strings not starting with the given text.' },
    { name: 'notEndingWith', description: 'Match strings not ending with the given text.' },
    { name: 'regex', description: 'Match strings against a regular expression.' },
    { name: 'notRegex', description: 'Match strings that do not match a regular expression.' },
  ],
  Order: [
    { name: 'asc', description: 'Sort in ascending order.' },
    { name: 'desc', description: 'Sort in descending order.' },
    { name: 'shuffle', description: 'Sort in random order.' },
  ],
  T: [
    { name: 'id', description: 'Reference the element id.' },
    { name: 'label', description: 'Reference the element label.' },
    { name: 'key', description: 'Reference the property key.' },
    { name: 'value', description: 'Reference the property value.' },
  ],
  Column: [
    { name: 'keys', description: 'Select the keys of a map entry.' },
    { name: 'values', description: 'Select the values of a map entry.' },
  ],
  Cardinality: [
    { name: 'single', description: 'Allow a single value for a property key.' },
    { name: 'set', description: 'Allow a set of values for a property key.' },
    { name: 'list', description: 'Allow a list of values for a property key.' },
  ],
}
