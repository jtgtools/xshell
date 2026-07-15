import { describe, it, expect } from 'vitest'
import { navierSsPlateCenter, beamTipDeflection } from '../benchmarks/utils/analytical.js'
import { BenchmarkResult, printBenchmarkTable } from '../benchmarks/utils/report.js'

describe('navierSsPlateCenter', () => {
  it('returns 0 for M=N=0 (no terms summed)', () => {
    const w = navierSsPlateCenter(1, 1, 1, 0.3, 0, 0)
    expect(w).toBe(0)
  })

  it('converges to a positive definite value for a unit plate with M=N=1', () => {
    // a=1, p=1, D=1, nu=0.3, M=1, N=1
    // w = sign * 16p / (pi^2 * m * n) / (pi^4 * D * (m^2/a^2 + n^2/a^2)^2)
    // m=1, n=1: sign = -1 ((1+1)/2 = 1, odd -> -1)
    // p_mn = 16/pi^2 ≈ 1.6211
    // denom = pi^4 * 1 * (1+1)^2 = pi^4 * 4 ≈ 389.6364
    // w = -1.6211 / 389.6364 ≈ -0.00416
    const w = navierSsPlateCenter(1, 1, 1, 0.3, 1, 1)
    const expected = -16 / (Math.PI ** 6) // = -16/pi^6 * 1/(1*1*(1+1)^2) wait let me compute properly
    // w = (-1) * (16*1/pi^2) / (pi^4 * 1 * (1/1+1/1)^2) = -16/pi^6 / 4 = -4/pi^6
    expect(w).toBeCloseTo(-4 / (Math.PI ** 6), 10)
  })

  it('produces finite result for realistic plate parameters', () => {
    // Steel plate: a=1m, t=0.01m, E=200GPa, nu=0.3
    // p = 1000 Pa
    const E = 200e9
    const nu = 0.3
    const t = 0.01
    const D = E * t ** 3 / (12 * (1 - nu ** 2))
    const p = 1000
    const w = navierSsPlateCenter(1, p, D, nu, 11, 11)
    expect(Number.isFinite(w)).toBe(true)
    expect(w).toBeLessThan(0)
    expect(Math.abs(w)).toBeGreaterThan(1e-7)
    expect(Math.abs(w)).toBeLessThan(1e-3)
  })
})

describe('beamTipDeflection', () => {
  it('computes Euler-Bernoulli tip deflection (no shear)', () => {
    // L=1, P=1000, E=200e9, I=1e-4, G=80e9, A=0.01
    const w = beamTipDeflection(1, 1000, 200e9, 1e-4, 80e9, 0.01, false)
    const bending = 1000 * 1 ** 3 / (3 * 200e9 * 1e-4)
    expect(w).toBeCloseTo(bending, 10)
  })

  it('includes shear correction when shearCorr=true', () => {
    const L = 2, P = 5000, E = 200e9, I = 8.333e-6, G = 80e9, A = 0.01
    const bending = P * L ** 3 / (3 * E * I)
    const alphaS = 6 / 5
    const shear = alphaS * P * L / (G * A)
    const w = beamTipDeflection(L, P, E, I, G, A, true)
    expect(w).toBeCloseTo(bending + shear, 10)
  })

  it('returns only bending when shearCorr=false', () => {
    const L = 2, P = 5000, E = 200e9, I = 8.333e-6, G = 80e9, A = 0.01
    const bending = P * L ** 3 / (3 * E * I)
    const w = beamTipDeflection(L, P, E, I, G, A, false)
    expect(w).toBeCloseTo(bending, 10)
  })

  it('handles zero shear (G=Infinity approximation with large G)', () => {
    const w = beamTipDeflection(1, 1000, 200e9, 1e-4, 1e15, 0.01, true)
    const bending = 1000 / (3 * 200e9 * 1e-4)
    expect(w).toBeCloseTo(bending, 6) // shear term is negligible
  })
})

describe('printBenchmarkTable', () => {
  it('exists and is a function', () => {
    expect(printBenchmarkTable).toBeInstanceOf(Function)
  })

  it('prints a table with passed results without crashing', () => {
    const results: BenchmarkResult[] = [{
      name: 'Square Plate Test',
      elementType: 'MITC4',
      meshSize: '4x4',
      passed: true,
      metrics: [{
        key: 'w_center',
        value: 0.004161,
        reference: 0.004160,
        ratio: 1.0002,
      }],
      errors: [],
    }]
    // Should not throw
    expect(() => printBenchmarkTable(results)).not.toThrow()
  })

  it('prints failed results and only marks the process failed in assert mode', () => {
    const results: BenchmarkResult[] = [{
      name: 'Failed Test',
      elementType: 'DKT',
      meshSize: '8x8',
      passed: false,
      metrics: [{
        key: 'w_center',
        value: 0.005,
        reference: 0.004,
        ratio: 1.25,
      }],
      errors: ['Error: convergence failure'],
    }]
    const originalExitCode = process.exitCode
    try {
      process.exitCode = undefined
      expect(() => printBenchmarkTable(results)).not.toThrow()
      expect(process.exitCode).toBeUndefined()
      printBenchmarkTable(results, { assert: true })
      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = originalExitCode
    }
  })
})
