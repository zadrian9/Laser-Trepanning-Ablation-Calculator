/**
 * CSV metrics & configuration report builder (RFC-4180 escaped).
 */

import {
  findLaserPreset,
  findMaterialPreset,
  findScanheadPreset,
  resolvePhysicsInput,
} from '../data/presets.ts';
import type { PhysicsScalars } from '../types/physics.ts';
import { toCalculatorInput, type AppState } from './schema.ts';

function csvEscape(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatNum(value: number, decimals = 4): string {
  if (!Number.isFinite(value)) return 'N/A';
  return Number(value.toFixed(decimals)).toString();
}

export function buildMetricsCsv(
  state: AppState,
  scalars: PhysicsScalars,
): string {
  const resolved = resolvePhysicsInput(toCalculatorInput(state));
  const laser = findLaserPreset(state.laserId);
  const scanhead = findScanheadPreset(state.scanheadId);
  const material = findMaterialPreset(state.materialId);

  const rows: Array<[string, string, string]> = [
    ['Section', 'Parameter', 'Value'],
    ['Equipment', 'Laser Source', laser.name],
    ['Equipment', 'Scanhead Type', scanhead.name],
    ['Equipment', 'Hole Geometry', state.holeType],
    ['Equipment', 'Material Preset (Generic Fth)', material.name],
    ['Equipment', 'Wavelength (um)', formatNum(resolved.wavelength_um, 4)],
    ['Equipment', 'Pulse Width (fs)', formatNum(resolved.pulseWidth_fs, 2)],
    ['Equipment', 'M^2', formatNum(resolved.mSquared, 3)],
    ['Equipment', 'Focal Length (mm)', formatNum(resolved.focalLength_mm, 2)],
    ['Equipment', 'Beam Diameter (mm)', formatNum(resolved.beamDiameter_mm, 2)],
    ['Equipment', 'Transmission (%)', formatNum(resolved.transmission_pct, 2)],
    ['Process', 'Base Power (W)', formatNum(resolved.basePower_W, 3)],
    ['Process', 'Base Rep Rate (kHz)', formatNum(resolved.baseRepRate_kHz, 3)],
    ['Process', 'Pulse Divider', String(resolved.divider)],
    ['Process', 'Attenuator (%)', formatNum(resolved.attenuator_pct, 2)],
    ['Process', 'Scan Speed (Hz or mm/s)', formatNum(resolved.scanSpeed_Hz, 3)],
    ['Process', 'Ablation Threshold (J/cm^2)', formatNum(resolved.ablationThreshold_J_cm2, 4)],
    ['Geometry', 'Entrance Diameter (um)', formatNum(resolved.entranceDia_um, 2)],
    ['Geometry', 'Exit Diameter (um)', formatNum(resolved.exitDia_um, 2)],
    ['Geometry', 'Material Thickness (um)', formatNum(resolved.materialThick_um, 2)],
    ['Geometry', 'Part Surface Z (um)', formatNum(resolved.partSurface_Z_um, 2)],
    ['Kinematics', 'State Mode', state.stateMode],
    ['Kinematics', 'Transition Progress (%)', formatNum(state.transitionProgress_pct, 1)],
    ['Kinematics', 'Active Scan Dia (um)', formatNum(scalars.activeScanDia_um, 2)],
    ['Kinematics', 'Active AOI', formatNum(scalars.activeAOI, 3)],
    ['Kinematics', 'Active Z', formatNum(scalars.activeZ, 2)],
    ['Kinematics', 'Attack Angle (deg)', formatNum((scalars.attackAngle_rad * 180) / Math.PI, 3)],
    ['Kinematics', 'Z Focus Shift (um)', formatNum(scalars.zShift_um, 2)],
    ['Kinematics', 'Effective Scan Radius (um)', formatNum(scalars.effectiveScanRadius_um, 2)],
    ['Optics', 'Pulse Energy Base (uJ)', formatNum(scalars.pulseEnergyBase_uJ, 3)],
    ['Optics', 'Pulse Energy Output (uJ)', formatNum(scalars.pulseEnergyOutput_uJ, 3)],
    ['Optics', 'Average Power (W)', formatNum(scalars.avgPower_W, 3)],
    ['Optics', 'Peak Power (MW)', formatNum(scalars.peakPower_MW, 3)],
    ['Optics', '1/e^2 Spot Size (um)', formatNum(scalars.spotSize_um, 3)],
    ['Optics', 'Rayleigh Range (um)', formatNum(scalars.rayleighRange_um, 3)],
    ['Optics', 'Peak Fluence (J/cm^2)', formatNum(scalars.peakFluence_J_cm2, 3)],
    ['Optics', 'Peak Irradiance (TW/cm^2)', formatNum(scalars.peakIrradiance_TW_cm2, 4)],
    ['Optics', 'Average Irradiance (MW/cm^2)', formatNum(scalars.avgIrradiance_MW_cm2, 4)],
    ['Optics', 'Linear Scan Speed (mm/s)', formatNum(scalars.scanSpeed_mm_s, 3)],
    ['Optics', 'Spot Overlap (%)', formatNum(scalars.spotOverlap_pct, 3)],
    ['Optics', 'Ablated Spot @ Focus (um)', formatNum(scalars.ablatedSpotAt0_um, 3)],
    ['Optics', 'Ablated Spot @ Lookup Z (um)', formatNum(scalars.ablatedSpotAtLookupZ_um, 3)],
    ['Optics', 'Threshold Normalized Radius', formatNum(scalars.thresholdR, 4)],
    ['Optics', 'Energy Above Threshold (%)', formatNum(scalars.energyAboveThresh_pct, 3)],
    ['Optics', 'Beam Divergence (mrad)', formatNum(scalars.beamDivergence_mrad, 3)],
    ['Safety', 'Exit Aperture 1 Max R (um)', formatNum(scalars.exitAperture1MaxR_um, 2)],
    ['Safety', 'Exit Aperture 2 Max R (um)', formatNum(scalars.exitAperture2MaxR_um, 2)],
    ['Safety', 'Nozzle Clipping', scalars.nozzleClipping ? 'YES' : 'NO'],
    ['Safety', 'Wall Overcut', scalars.wallOvercut ? 'YES' : 'NO'],
    ['Safety', 'Max Wall Overcut (um)', formatNum(scalars.maxOvercut_um, 2)],
    ['Safety', 'Wavelength Mismatch', scalars.wavelengthMismatch ? 'YES' : 'NO'],
    ['Safety', 'Arges + Square Warning', scalars.argesSquareWarning ? 'YES' : 'NO'],
  ];

  return rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}
