/**
 * Pure-TS Constrained Inverse Trepanning Solver.
 * Computes recommended ScanDia, AOI, and Z Focus from target hole geometry
 * (EntranceDia, ExitDia, MaterialThick, PartSurfaceZ) while respecting
 * scanhead maxAttack_deg, 2-plane nozzle clearance, and wall-overcut limits.
 */

import { resolvePhysicsInput } from '../data/presets.ts';
import type { CalculatorInput, ResolvedPhysicsInput } from '../types/physics.ts';
import { computeIsofluenceLines, computeIsofluenceZMax } from './isofluence.ts';
import { calculateOptics, type OpticsResult } from './optics.ts';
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

export type SolveFocusPlacement = 'start' | 'middle' | 'end';

export interface InverseSolveResult {
  scanDia_um: number;
  aoi: number;
  z: number;
  focusPlacement: SolveFocusPlacement;
  focusDepthPct: number;
  nozzleClipping: boolean;
  wallOvercut: boolean;
  maxOvercut_um: number;
  taperError_um: number;
  feasible: boolean;
}

interface SolverScratchBuffers {
  isoView: Float64Array;
  theta: Float64Array;
  planeZ: Float64Array;
  planeW: Float64Array;
  planeRAbl: Float64Array;
  planeCenterXY: Float64Array;
  plane1e2XY: Float64Array;
  planeAblXY: Float64Array;
  holeEntranceXY: Float64Array;
  holeExitXY: Float64Array;
  profileView: Float64Array;
}

function createScratchBuffers(): SolverScratchBuffers {
  return {
    isoView: new Float64Array(ISO_LEN),
    theta: new Float64Array(PATH_STEPS),
    planeZ: new Float64Array(PLANE_COUNT),
    planeW: new Float64Array(PLANE_COUNT),
    planeRAbl: new Float64Array(PLANE_COUNT),
    planeCenterXY: new Float64Array(PLANE_CENTER_LEN),
    plane1e2XY: new Float64Array(PLANE_1E2_LEN),
    planeAblXY: new Float64Array(PLANE_ABL_LEN),
    holeEntranceXY: new Float64Array(HOLE_CIRCLE_LEN),
    holeExitXY: new Float64Array(HOLE_CIRCLE_LEN),
    profileView: new Float64Array(PROFILE_LEN),
  };
}

function evaluateCandidate(
  baseResolved: ResolvedPhysicsInput,
  baseOptics: OpticsResult,
  scratch: SolverScratchBuffers,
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

  const pathSummary = computeTrepanningPath(
    candidate,
    active,
    baseOptics.w0_um,
    baseOptics.rayleighRange_um,
    baseOptics.peakFluence_J_cm2,
    {
      theta: scratch.theta,
      planeZ: scratch.planeZ,
      planeW: scratch.planeW,
      planeRAbl: scratch.planeRAbl,
      planeCenterXY: scratch.planeCenterXY,
      plane1e2XY: scratch.plane1e2XY,
      planeAblXY: scratch.planeAblXY,
      holeEntranceXY: scratch.holeEntranceXY,
      holeExitXY: scratch.holeExitXY,
    },
  );

  const profileSummary = computeTrepanningProfile(
    candidate,
    active,
    scratch.isoView,
    scratch.planeZ,
    scratch.planeCenterXY,
    scratch.profileView,
  );

  // Estimate taper match at entrance and exit using geometric beam center + ablation radius
  const attackRad = profileSummary.attackAngle_rad;
  const zTop = candidate.partSurface_Z_um - active.zShift_um;
  const zBot = zTop + candidate.materialThick_um;
  const rAbl0 = baseOptics.ablatedSpotAt0_um / 2;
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

export function solveTrepanningState(
  input: CalculatorInput,
  focusPlacement: SolveFocusPlacement = 'middle',
): InverseSolveResult {
  const resolved = resolvePhysicsInput(input);
  const entR = resolved.entranceDia_um / 2;
  const exitR = resolved.exitDia_um / 2;
  const thick = Math.max(1, resolved.materialThick_um);
  const totalXY = Math.max(0.01, resolved.jobScaling * resolved.nodeScaling);

  // Beam waist, Rayleigh range, and peak fluence depend only on laser/scanhead optics (not scanDia/AOI/Z)
  const baseOptics = calculateOptics(resolved, Math.max(1, entR), totalXY);
  const rAbl0 = baseOptics.ablatedSpotAt0_um / 2;
  const nozzleRadius_um = (resolved.nozzleApertureDia_mm * 1000) / 2;

  // Target taper angle (positive = exit > entrance)
  const rawAngleDeg = (Math.atan2(exitR - entR, thick) * 180) / Math.PI;
  const clampedAngleDeg = Math.max(
    -resolved.maxAttack_deg * 0.95,
    Math.min(resolved.maxAttack_deg * 0.95, rawAngleDeg),
  );

  let targetFrac = 0.5;
  let focusFractions: number[] = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65];
  if (focusPlacement === 'start') {
    targetFrac = 0.0;
    focusFractions = [0.0, 0.05, 0.1, 0.15, 0.2, 0.3];
  } else if (focusPlacement === 'end') {
    targetFrac = 1.0;
    focusFractions = [1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.65, 0.55];
  }

  const radiusScales = [1.0, 0.9, 0.8, 0.65, 0.5, 0.3, 0.15];
  const angleScales = [1.0, 0.85, 0.7, 0.5, 0.25, 0.0];
  const rot2Sign = Math.cos((resolved.rotation2_deg * Math.PI) / 180) >= 0 ? -1 : 1;
  const scratch = createScratchBuffers();

  let best: InverseSolveResult | null = null;
  let bestFeasible = false;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const fFrac of focusFractions) {
    const zShiftTarget = resolved.partSurface_Z_um + fFrac * thick;
    const rAtFocusTarget = Math.max(
      0,
      entR + fFrac * (exitR - entR) - rAbl0 * 0.9,
    );
    const zPlacementPenalty = Math.abs(fFrac - targetFrac) * 600;

    // Precompute isofluence table once per focus depth
    const zMaxIso = computeIsofluenceZMax(
      resolved.materialThick_um,
      resolved.partSurface_Z_um,
      resolved.focusRelZ_um,
      zShiftTarget,
    );
    computeIsofluenceLines(
      baseOptics.w0_um,
      baseOptics.rayleighRange_um,
      baseOptics.peakFluence_J_cm2,
      resolved.ablationThreshold_J_cm2,
      zMaxIso,
      scratch.isoView,
    );

    const zNoz1 =
      -(resolved.nozzleWD_mm + resolved.nozzleThick_mm) * 1000 - zShiftTarget;
    const wNoz1 =
      baseOptics.rayleighRange_um > 0
        ? baseOptics.w0_um *
          Math.sqrt(1 + (zNoz1 / baseOptics.rayleighRange_um) ** 2)
        : 0;

    for (const rScale of radiusScales) {
      const rEff = rAtFocusTarget * rScale;

      for (const aScale of angleScales) {
        const angleDeg = clampedAngleDeg * aScale;

        // Fast analytic nozzle-clipping pre-filter once a feasible candidate is already found
        if (bestFeasible) {
          const approxNozR =
            Math.abs(rEff + zNoz1 * Math.tan((angleDeg * Math.PI) / 180)) + wNoz1;
          if (approxNozR > nozzleRadius_um * 1.15) {
            continue;
          }
        }

        let scanDia_um: number;
        let aoi: number;
        let z: number;

        if (resolved.scanheadBrand === 'Arges') {
          scanDia_um = rEff / totalXY;
          aoi =
            resolved.maxAttack_deg > 0
              ? ((rot2Sign * angleDeg) / resolved.maxAttack_deg) * 100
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
          aoi = (-rot2Sign * angleDeg) / aoiSq;
          z = -zShiftTarget;
        }

        const evalRes = evaluateCandidate(
          resolved,
          baseOptics,
          scratch,
          scanDia_um,
          aoi,
          z,
        );
        const feasible = !evalRes.nozzleClipping && !evalRes.wallOvercut;
        const score =
          (evalRes.nozzleClipping ? 1_000_000 : 0) +
          (evalRes.wallOvercut ? 10_000 + evalRes.maxOvercut_um * 100 : 0) +
          zPlacementPenalty +
          evalRes.taperError_um;

        if (score < bestScore) {
          bestScore = score;
          bestFeasible = feasible;
          best = {
            scanDia_um: Number(scanDia_um.toFixed(2)),
            aoi: Number(aoi.toFixed(2)),
            z: Number(z.toFixed(1)),
            focusPlacement,
            focusDepthPct: Number((fFrac * 100).toFixed(0)),
            nozzleClipping: evalRes.nozzleClipping,
            wallOvercut: evalRes.wallOvercut,
            maxOvercut_um: evalRes.maxOvercut_um,
            taperError_um: evalRes.taperError_um,
            feasible,
          };
        }
      }
    }

    if (bestFeasible) {
      break;
    }
  }

  return (
    best ?? {
      scanDia_um: input.endDia_um,
      aoi: input.endAOI,
      z: input.endZ,
      focusPlacement,
      focusDepthPct: Math.round(targetFrac * 100),
      nozzleClipping: false,
      wallOvercut: false,
      maxOvercut_um: 0,
      taperError_um: 0,
      feasible: false,
    }
  );
}
