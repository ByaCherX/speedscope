import {buildCallTree} from './call-tree-processor'
import {CallTreeProfileBuilder} from './profile'
import {computeLineAttribution, findFunctionRange, tokenizeLine} from './source-attribution'

describe('source-attribution', () => {
  it('detects Python function range using indentation and skips decorators/comments', () => {
    const lines = [
      '@timed',
      'def process_order(order):',
      '    # validate',
      '    validate_items(order.items)',
      '',
      '    total = compute_tax(order)',
      '    return total',
      '',
      'def unrelated():',
      '    pass',
    ]

    const range = findFunctionRange(lines, 1, 'python', 'process_order')
    expect(range).toEqual({startLine: 2, endLine: 7})
  })

  it('detects brace-delimited TypeScript function range ignoring strings and comments', () => {
    const lines = [
      'export function render(items: string[]) {',
      '  const braces = "{ not a block }"',
      '  // } comment brace',
      '  return items.map(x => {',
      '    return formatItem(x)',
      '  })',
      '}',
      'const after = 1',
    ]

    const range = findFunctionRange(lines, 1, 'typescript', 'render')
    expect(range).toEqual({startLine: 1, endLine: 7})
  })

  it('computes hybrid child call-site attribution inside function body and skips comments', () => {
    const builder = new CallTreeProfileBuilder(100)
    const parentFrame = {
      key: 'process_order',
      name: 'process_order',
      file: '/app/orders.py',
      line: 1,
    }
    const validateFrame = {
      key: 'validate_items',
      name: 'OrderService.validate_items',
      file: '/app/orders.py',
      line: 10,
    }
    const taxFrame = {
      key: 'compute_tax',
      name: 'compute_tax',
      file: '/app/tax.py',
      line: 5,
    }

    builder.enterFrame(parentFrame, 0)
    builder.enterFrame(validateFrame, 10)
    builder.leaveFrame(validateFrame, 35) // 25
    builder.enterFrame(taxFrame, 35)
    builder.leaveFrame(taxFrame, 95) // 60
    builder.leaveFrame(parentFrame, 100) // self = 15, total = 100

    const profile = builder.build()
    const tree = buildCallTree(profile, {
      minProportion: 0,
      hideLibraryFrames: false,
      searchResults: null,
    })
    const parentNode = tree.roots[0]

    const lines = [
      'def process_order(order):',
      '    # compute_tax(order) should be ignored in comment',
      '    validate_items(order.items)',
      '    return compute_tax(order)',
    ]
    const range = findFunctionRange(lines, 1, 'python', 'process_order')
    const attrMap = computeLineAttribution({
      lines,
      language: 'python',
      resolvedRelativePath: 'orders.py',
      profile,
      selectedNode: parentNode,
      denominator: 100,
      functionRange: range,
    })

    // Line 1: header
    expect(attrMap.get(1)?.totalWeight).toBe(100)
    expect(attrMap.get(1)?.heatLevel).toBe('high')

    // Line 2: comment skipped
    expect(attrMap.get(2)).toBeUndefined()

    // Line 3: validate_items (25%) -> medium
    expect(attrMap.get(3)?.kind).toBe('call-site')
    expect(attrMap.get(3)?.totalWeight).toBe(25)
    expect(attrMap.get(3)?.heatLevel).toBe('medium')
    expect(attrMap.get(3)?.callSites[0].node.node.frame.name).toBe('OrderService.validate_items')

    // Line 4: compute_tax (60%) -> high
    expect(attrMap.get(4)?.kind).toBe('call-site')
    expect(attrMap.get(4)?.totalWeight).toBe(60)
    expect(attrMap.get(4)?.heatLevel).toBe('high')
    expect(attrMap.get(4)?.callSites[0].node.node.frame.name).toBe('compute_tax')
  })

  it('aggregates exact line-level frames in the same file', () => {
    const builder = new CallTreeProfileBuilder(100)
    const fnLine1 = {key: 'fn:1', name: 'worker', file: 'src/worker.ts', line: 1}
    const fnLine4 = {key: 'fn:4', name: 'worker (line 4)', file: 'src/worker.ts', line: 4}
    builder.enterFrame(fnLine1, 0)
    builder.enterFrame(fnLine4, 20)
    builder.leaveFrame(fnLine4, 90)
    builder.leaveFrame(fnLine1, 100)

    const profile = builder.build()
    const tree = buildCallTree(profile, {
      minProportion: 0,
      hideLibraryFrames: false,
      searchResults: null,
    })

    const lines = [
      'export function worker() {',
      '  const x = 1',
      '  const y = 2',
      '  return heavyLoop(x + y)',
      '}',
    ]

    const attrMap = computeLineAttribution({
      lines,
      language: 'typescript',
      resolvedRelativePath: 'src/worker.ts',
      profile,
      selectedNode: tree.roots[0],
      denominator: 100,
      functionRange: {startLine: 1, endLine: 5},
    })

    expect(attrMap.get(1)?.kind).toBe('exact')
    expect(attrMap.get(1)?.totalWeight).toBe(100)
    expect(attrMap.get(4)?.kind).toBe('exact')
    expect(attrMap.get(4)?.totalWeight).toBe(70)
    expect(attrMap.get(4)?.heatLevel).toBe('high')
  })

  it('tokenizes Python and TypeScript lines', () => {
    const pyTokens = tokenizeLine('    return compute_tax("tr", 42) # done', 'python')
    expect(pyTokens.some(t => t.type === 'keyword' && t.text === 'return')).toBe(true)
    expect(pyTokens.some(t => t.type === 'function' && t.text === 'compute_tax')).toBe(true)
    expect(pyTokens.some(t => t.type === 'string' && t.text === '"tr"')).toBe(true)
    expect(pyTokens.some(t => t.type === 'number' && t.text === '42')).toBe(true)
    expect(pyTokens.some(t => t.type === 'comment' && t.text === '# done')).toBe(true)
  })
})
