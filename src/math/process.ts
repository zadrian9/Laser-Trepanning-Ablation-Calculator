/**
 * Zero-input derived process & thermal/heat-accumulation metrics.
 */

import type { HoleType, PhysicsScalars } from '../types/physics.ts';

export type HeatAccumulationRisk = 'Low' | 'Moderate' | 'High';

export interface ProcessMetrics {
  pulsesPerOrbit: number;
  pulsePitch_um: number;
  timePerPass_ms: number;
  heatAccumulationRisk: HeatAccumulationRisk;
}

export function computeProcessMetrics(
  scalars: Pick<
    PhysicsScalars,
    | 'outputRepRate_kHz'
    | 'scanSpeed_mm_s'
    | 'spotOverlap_pct'
    | 'avgIrradiance_MW_cm2'
    | 'effectiveScanRadius_um'
  >,
  scanSpeedInput: number,
  holeType: HoleType,
): ProcessMetrics {
  const repRateHz = Math.max(0, scalars.outputRepRate_kHz * 1000);
  const linearSpeedMmS = Math.max(0, scalars.scanSpeed_mm_s);

  let timePerPass_ms = 0;
  if (holeType === 'round') {
    timePerPass_ms = scanSpeedInput > 0 ? 1000 / scanSpeedInput : 0;
  } else {
    const sideMm = (2 * Math.max(0, scalars.effectiveScanRadius_um)) / 1000;
    const perimeterMm = 4 * sideMm;
    timePerPass_ms = linearSpeedMmS > 0 ? (perimeterMm / linearSpeedMmS) * 1000 : 0;
  }

  const pulsesPerOrbit = repRateHz * (timePerPass_ms / 1000);
  const pulsePitch_um =
    repRateHz > 0 ? (linearSpeedMmS * 1000) / repRateHz : 0;

  let riskScore = 0;
  if (scalars.outputRepRate_kHz >= 250) riskScore += 2;
  else if (scalars.outputRepRate_kHz >= 100) riskScore += 1;

  if (scalars.spotOverlap_pct >= 95) riskScore += 2;
  else if (scalars.spotOverlap_pct >= 88) riskScore += 1;

  if (scalars.avgIrradiance_MW_cm2 >= 15) riskScore += 2;
  else if (scalars.avgIrradiance_MW_cm2 >= 5) riskScore += 1;

  const heatAccumulationRisk: HeatAccumulationRisk =
    riskScore >= 4 ? 'High' : riskScore >= 2 ? 'Moderate' : 'Low';

  return {
    pulsesPerOrbit,
    pulsePitch_um,
    timePerPass_ms,
    heatAccumulationRisk,
  };
}
