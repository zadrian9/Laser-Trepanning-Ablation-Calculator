/**
 * Pure-TS Constrained Inverse Trepanning Solver.
 * Computes recommended ScanDia, AOI, and Z Focus from target hole geometry
 * (EntranceDia, ExitDia, MaterialThick, PartSurfaceZ) while respecting
 * scanhead maxAttack_deg, 2-plane nozzle clearance, and wall-overcut limits.
 */

import { resolvePhysicsInput } from '../data/presets.ts';
import type { CalculatorInput, ResolvedPhysicsInput } from '../types/physics.ts';
import { computeIsofluenceLines, computeIsofluenceZMax } from './isofluence.ts';
import { calculateOptics } from './optics.ts';
import {
  computeTrepanningPath,
  computeTrepanningProfile,
  resolveActiveState,
} from './trepanning.ts';
import {
  HOLE_CIRCLE_LEN,
  ISO_LEN,
  PATH_STEPS,
  PLANE_1E2_LEN,
  PLANE_ABL_LEN,
  PLANE_CENTER_LEN,
  PLANE_COUNT,
  PROFILE_LEN,
} from '../types/physics.ts';

export interface InverseSolveResult {
  scanDia_um: number;
  aoi: number;
  z: number;
  nozzleClipping: boolean;
  wallOvercut: boolean;
  maxOvercut_um: number;
  taperError_um: number;
  feasible: boolean;
}

function evaluateCandidate(
  baseResolved: ResolvedPhysicsInput,
  scanDia_um: number,
  aoi: number,
  z: number,
): {
  nozzleClipping: boolean;
  wallOvercut: boolean;
  maxOvercut_um: number;
  taperError_um: number;
} {
  const candidate: ResolvedPhysicsInput = {
    ...baseResolved,
    stateMode: 'single',
    endDia_um: scanDia_um,
    endAOI: aoi,
    endZ: z,
  };

  const active = resolveActiveState(candidate);
  const optics = calculateOptics(
    candidate,
    active.effectiveScanRadius_um,
    active.totalXYScaling,
  );

  const zMaxIso = computeIsofluenceZMax(
    candidate.materialThick_um,
    candidate.partSurface_Z_um,
    candidate.focusRelZ_um,
    active.zShift_um,
  );
  const isoView = new Float64Array(ISO_LEN);
  computeIsofluenceLines(
    optics.w0_um,
    optics.rayleighRange_um,
    optics.peakFluence_J_cm2,
    candidate.ablationThreshold_J_cm2,
    zMaxIso,
    isoView,
  );

  const planeZ = new Float64Array(PLANE_COUNT);
  const planeCenterXY = new Float64Array(PLANE_CENTER_LEN);
  const pathSummary = computeTrepanningPath(
    candidate,
    active,
    optics.w0_um,
    optics.rayleighRange_um,
    optics.peakFluence_J_cm2,
    {
      theta: new Float64Array(PATH_STEPS),
      planeZ,
      planeW: new Float64Array(PLANE_COUNT),
      planeRAbl: new Float64Array(PLANE_COUNT),
      planeCenterXY,
      plane1e2XY: new Float64Array(PLANE_1E2_LEN),
      planeAblXY: new Float64Array(PLANE_ABL_LEN),
      holeEntranceXY: new Float64Array(HOLE_CIRCLE_LEN),
      holeExitXY: new Float64Array(HOLE_CIRCLE_LEN),
    },
  );

  const profileSummary = computeTrepanningProfile(
    candidate,
    active,
    isoView,
    planeZ,
    planeCenterXY,
    new Float64Array(PROFILE_LEN),
  );

  // Estimate taper match at entrance and exit using geometric beam center + ablation radius
  const attackRad = profileSummary.attackAngle_rad;
  const zTop = candidate.partSurface_Z_um - active.zShift_um;
  const zBot = zTop + candidate.materialThick_um;
  const rAbl0 = optics.ablatedSpotAt0_um / 2;
  const rTopEst = Math.abs(active.effectiveScanRadius_um + zTop * Math.tan(attackRad)) + rAbl0;
  const rBotEst = Math.abs(active.effectiveScanRadius_um + zBot * Math.tan(attackRad)) + rAbl0;
  const taperError_um =
    Math.abs(rTopEst - candidate.entranceDia_um / 2) +
    Math.abs(rBotEst - candidate.exitDia_um / 2);

  return {
    nozzleClipping: pathSummary.nozzleClipping,
    wallOvercut: profileSummary.wallOvercut,
    maxOvercut_um: profileSummary.maxOvercut_um,
    taperError_um,
  };
}

export function solveTrepanningState(input: CalculatorInput): InverseSolveResult {
  const resolved = resolvePhysicsInput(input);
  const entR = resolved.entranceDia_um / 2;
  const exitR = resolved.exitDia_um / 2;
  const thick = Math.max(1, resolved.materialThick_um);
  const totalXY = Math.max(0.01, resolved.jobScaling * resolved.nodeScaling);

  // Nominal optics at focus to account for ablated kerf radius
  const baseOptics = calculateOptics(resolved, Math.max(1, entR), totalXY);
  const rAbl0 = baseOptics.ablatedSpotAt0_um / 2;

  // Target taper angle (positive = exit > entrance)
  const rawAngleDeg = (Math.atan2(exitR - entR, thick) * 180) / Math.PI;
  const clampedAngleDeg = Math.max(
    -resolved.maxAttack_deg * 0.95,
    Math.min(resolved.maxAttack_deg * 0.95, rawAngleDeg),
  );

  const focusFractions = [0.5, 0.25, 0.0, 0.75, 1.0];
  const radiusScales = [1.0, 0.9, 0.8, 0.65, 0.5, 0.35];
  const angleScales = [1.0, 0.85, 0.7, 0.5, -1.0, -0.85, -0.7];

  let best: InverseSolveResult | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const fFrac of focusFractions) {
    const zShiftTarget = resolved.partSurface_Z_um + fFrac * thick;
    const rAtFocusTarget = Math.max(
      0,
      entR + fFrac * (exitR - entR) - rAbl0 * 0.9,
    );

    for (const rScale of radiusScales) {
      const rEff = rAtFocusTarget * rScale;

      for (const aScale of angleScales) {
        const angleDeg = clampedAngleDeg * aScale;

        let scanDia_um: number;
        let aoi: number;
        let z: number;

        if (resolved.scanheadBrand === 'Arges') {
          scanDia_um = rEff / totalXY;
          aoi =
            resolved.maxAttack_deg > 0
              ? (angleDeg / resolved.maxAttack_deg) * 100
              : 0;
          z =
            resolved.maxZTravel_um > 0
              ? (zShiftTarget / resolved.maxZTravel_um) * 100
              : 0;
        } else {
          const aoiSq =
            resolved.holeType === 'square' ? Math.SQRT1_2 : 1.0;
          scanDia_um =
            resolved.holeType === 'square'
              ? rEff / totalXY
              : (rEff * 2) / totalXY;
          aoi = -angleDeg / aoiSq;
          z = -zShiftTarget;
        }

        const evalRes = evaluateCandidate(resolved, scanDia_um, aoi, z);
        const feasible = !evalRes.nozzleClipping && !evalRes.wallOvercut;
        const score =
          (evalRes.nozzleClipping ? 1_000_000 : 0) +
          (evalRes.wallOvercut ? 10_000 + evalRes.maxOvercut_um * 100 : 0) +
          evalRes.taperError_um;

        if (score < bestScore) {
          bestScore = score;
          best = {
            scanDia_um: Number(scanDia_um.toFixed(2)),
            aoi: Number(aoi.toFixed(2)),
            z: Number(z.toFixed(1)),
            nozzleClipping: evalRes.nozzleClipping,
            wallOvercut: evalRes.wallOvercut,
            maxOvercut_um: evalRes.maxOvercut_um,
            taperError_um: evalRes.taperError_um,
            feasible,
          };
        }
      }
    }
  }

  return (
    best ?? {
      scanDia_um: input.endDia_um,
      aoi: input.endAOI,
      z: input.endZ,
      nozzleClipping: false,
      wallOvercut: false,
      maxOvercut_um: 0,
      taperError_um: 0,
      feasible: false,
    }
  );
}
