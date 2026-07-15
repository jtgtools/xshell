export interface BenchmarkMetric {
  key: string
  value: number
  reference: number
  ratio: number
}

export interface BenchmarkResult {
  name: string
  elementType: 'MITC4' | 'DKT'
  meshSize: string
  passed: boolean
  metrics: BenchmarkMetric[]
  errors: string[]
}

export function printBenchmarkTable(
  results: BenchmarkResult[],
  options: { assert?: boolean } = {}
): void {
  const date = new Date().toISOString().split('T')[0]
  console.log('# xshell Benchmark Report')
  console.log(`Generated: ${date}`)
  console.log('')

  const header = '| Case | Element | Mesh | Metric | Value | Reference | Ratio | Pass |'
  const separator = '|------|---------|------|--------|-------|-----------|-------|------|'

  console.log(header)
  console.log(separator)

  let passed = 0

  for (const r of results) {
    if (r.passed) passed++

    for (const m of r.metrics) {
      const valueStr = m.value.toExponential(4)
      const refStr = m.reference.toExponential(4)
      const ratioStr = m.ratio.toFixed(4)
      const passStr = r.passed ? '✓' : '✗'
      console.log(`| ${r.name} | ${r.elementType} | ${r.meshSize} | ${m.key} | ${valueStr} | ${refStr} | ${ratioStr} | ${passStr} |`)
    }

    for (const err of r.errors) {
      console.log(`| ${r.name} | ${r.elementType} | ${r.meshSize} | ERROR | ${err} | - | - | ✗ |`)
    }
  }

  const total = results.length
  console.log(`\n**Result: ${passed}/${total} cases passed**`)

  if (options.assert && passed !== total) process.exitCode = 1
}
