/**
 * Tab 5 — Interactive 3D Precession View (zero-dependency Canvas 2D perspective renderer).
 * Displays tapered hole frustum/prism, 2-plane nozzle rings, precessing beam path,
 * and active 1/e^2 + ablation cones at the selected orbit angle.
 */

import {
  CONTOUR_STEPS,
  PATH_STEPS,
  PLANE_INDEX,
  type HoleType,
  type PhysicsOutput,
} from '../types/physics.ts';
import { createEl, replaceChildrenSafe } from '../ui/domHelpers.ts';
import {
  formatNumberSafe,
  resolveThemePalette,
  type BaseCanvasConfig,
  type CrosshairReadout,
  type SummaryTableSpec,
  type ThemeMode,
  type ThemePalette,
} from './baseCanvas.ts';
import { orbitDegreesToIndex } from './topDownCanvas.ts';

const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_YAW_DEG = 35;
const DEFAULT_PITCH_DEG = 24;
const DEFAULT_ZOOM = 1.0;

export interface View3dTransitionContext {
  stateMode: 'single' | 'transition';
  transitionProgress_pct: number;
  direction: 'CCW' | 'CW';
  startZShift_um: number;
  endZShift_um: number;
  startRadius_um: number;
  endRadius_um: number;
}

export class View3dCanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private output: PhysicsOutput | null = null;
  private transitionCtx: View3dTransitionContext | null = null;
  private holeType: HoleType = 'round';
  private orbitDeg = 0;

  private yawDeg = DEFAULT_YAW_DEG;
  private pitchDeg = DEFAULT_PITCH_DEG;
  private zoom = DEFAULT_ZOOM;

  private theme: ThemeMode;
  private palette: ThemePalette;
  private visible = true;
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;

  private onCrosshairChange?: (readout: CrosshairReadout | null) => void;
  private resizeObserver: ResizeObserver | null = null;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;

  constructor(
    canvas: HTMLCanvasElement,
    config: BaseCanvasConfig = {},
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.theme = config.defaultTheme ?? 'dark';
    this.palette = resolveThemePalette(this.theme, config.rootElement);
    this.onCrosshairChange = config.onCrosshairChange;

    this.bindEvents();
    this.setupResizeObserver();
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private setupResizeObserver(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w <= 0 || h <= 0) return;
        this.syncSize(w, h);
      }
    });
    this.resizeObserver.observe(this.canvas);
  }

  private syncSize(w: number, h: number): void {
    const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
    if (w === this.cssWidth && h === this.cssHeight && dpr === this.dpr) return;
    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.render();
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.dragging) {
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yawDeg = (this.yawDeg + dx * 0.45) % 360;
      this.pitchDeg = Math.max(-85, Math.min(85, this.pitchDeg + dy * 0.45));
      this.render();
    }
    this.onCrosshairChange?.({
      screenX: e.offsetX,
      screenY: e.offsetY,
      worldX: this.yawDeg,
      worldY: this.pitchDeg,
      labelX: `Yaw: ${this.yawDeg.toFixed(0)}°`,
      labelY: `Pitch: ${this.pitchDeg.toFixed(0)}°`,
    });
  };

  private onPointerUp = (): void => {
    this.dragging = false;
  };

  private onPointerLeave = (): void => {
    this.dragging = false;
    this.onCrosshairChange?.(null);
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.zoom = Math.max(0.25, Math.min(8, this.zoom * factor));
    this.render();
  };

  setOutput(output: PhysicsOutput): void {
    this.output = output;
    this.render();
  }

  setTransitionContext(ctx: View3dTransitionContext): void {
    this.transitionCtx = ctx;
    this.render();
  }

  setHoleType(holeType: HoleType): void {
    this.holeType = holeType;
    this.render();
  }

  setOrbitAngleDeg(deg: number): void {
    this.orbitDeg = Number.isFinite(deg) ? deg : 0;
    this.render();
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme;
    this.palette = resolveThemePalette(theme);
    this.render();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) {
      const rect = this.canvas.getBoundingClientRect?.();
      if (rect && rect.width > 0 && rect.height > 0) {
        this.syncSize(Math.floor(rect.width), Math.floor(rect.height));
      } else {
        this.render();
      }
    }
  }

  resetView(): void {
    this.yawDeg = DEFAULT_YAW_DEG;
    this.pitchDeg = DEFAULT_PITCH_DEG;
    this.zoom = DEFAULT_ZOOM;
    this.render();
  }

  exportPNG(filename: string): Promise<boolean> {
    if (typeof this.canvas.toBlob !== 'function') {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      this.canvas.toBlob((blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve(true);
      }, 'image/png');
    });
  }

  renderSummaryTable(container: HTMLElement): void {
    const spec = this.getSummaryTableSpec();
    const doc = container.ownerDocument ?? document;
    const table = createEl('table', { className: 'summary-table' }, [], doc);
    table.appendChild(createEl('caption', { text: spec.caption }, [], doc));
    const thead = createEl('thead', {}, [], doc);
    const hRow = createEl('tr', {}, [], doc);
    for (const h of spec.headers) {
      hRow.appendChild(createEl('th', { text: h, attrs: { scope: 'col' } }, [], doc));
    }
    thead.appendChild(hRow);
    table.appendChild(thead);
    const tbody = createEl('tbody', {}, [], doc);
    for (const row of spec.rows) {
      const tr = createEl('tr', {}, [], doc);
      for (const cell of row) {
        tr.appendChild(createEl('td', { text: cell }, [], doc));
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    replaceChildrenSafe(container, [table]);
  }

  getSummaryTableSpec(): SummaryTableSpec {
    if (!this.output) {
      return {
        caption: '3D Precession View Summary',
        headers: ['Metric', 'Value'],
        rows: [['Status', 'No physics output computed yet']],
      };
    }
    const s = this.output.scalars;
    return {
      caption: '3D Precession View Summary',
      headers: ['Parameter', 'Value'],
      rows: [
        ['Camera Yaw / Pitch', `${this.yawDeg.toFixed(1)}° / ${this.pitchDeg.toFixed(1)}°`],
        ['Orbit Angle', `${this.orbitDeg.toFixed(1)}°`],
        ['Entrance Diameter', `${formatNumberSafe(s.holeEntranceRadius_um * 2, 1)} µm`],
        ['Exit Diameter', `${formatNumberSafe(s.holeExitRadius_um * 2, 1)} µm`],
        ['Material Thickness', `${formatNumberSafe(s.materialThick_um, 1)} µm`],
        ['Nozzle Aperture Dia', `${formatNumberSafe(s.nozzleApertureRadius_um * 2, 1)} µm`],
        ['Attack Angle', `${formatNumberSafe((s.attackAngle_rad * 180) / Math.PI, 2)}°`],
      ],
    };
  }

  private project(
    x: number,
    y: number,
    z: number,
    zCenter: number,
    scale: number,
    cx: number,
    cy: number,
  ): { sx: number; sy: number; depth: number } {
    const yaw = this.yawDeg * DEG_TO_RAD;
    const pitch = this.pitchDeg * DEG_TO_RAD;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    // Rotate around Z (yaw), then tilt (pitch), keeping +Z pointing downward on screen
    const x1 = x * cosY - y * sinY;
    const y1 = x * sinY + y * cosY;
    const dz = z - zCenter;

    const y2 = y1 * cosP - dz * sinP;
    const z2 = y1 * sinP + dz * cosP;

    const persp = 1 / (1 + y2 * 0.00018);
    return {
      sx: cx + x1 * scale * persp,
      sy: cy + z2 * scale * persp,
      depth: y2,
    };
  }

  render(): void {
    if (!this.visible || !this.ctx || this.cssWidth <= 0 || this.cssHeight <= 0) {
      return;
    }
    const ctx = this.ctx;
    const p = this.palette;
    const w = this.cssWidth;
    const h = this.cssHeight;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, w, h);

    if (!this.output) {
      ctx.fillStyle = p.text;
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Computing 3D precession geometry...', w / 2, h / 2);
      ctx.restore();
      return;
    }

    const out = this.output;
    const s = out.scalars;
    const tp = out.trepanningPath;
    // Convert focus-relative planeZ to part-fixed Z coordinates so the workpiece/nozzle stay fixed
    // while the beam waist & precession orbit move vertically along Z.
    const zShift = s.zShift_um;
    const zTop = tp.planeZ[PLANE_INDEX.TOP] + zShift;
    const zBot = tp.planeZ[PLANE_INDEX.BOTTOM] + zShift;
    const zNoz1 = tp.planeZ[PLANE_INDEX.EXIT_APERTURE_1] + zShift;
    const zNoz2 = tp.planeZ[PLANE_INDEX.EXIT_APERTURE_2] + zShift;
    const zFocus = tp.planeZ[PLANE_INDEX.FOCUS] + zShift;
    const zMid = (zTop + zBot) * 0.5;

    const maxR = Math.max(
      120,
      s.holeEntranceRadius_um,
      s.holeExitRadius_um,
      s.nozzleApertureRadius_um,
      s.effectiveScanRadius_um + 80,
    );
    const zMinScene = Math.min(zNoz1, zFocus);
    const zMaxScene = Math.max(zBot, zFocus);
    const spanZ = Math.max(200, Math.abs(zMaxScene - zMinScene));
    const baseScale = Math.min((w * 0.58) / (maxR * 2), (h * 0.68) / spanZ);
    const scale = baseScale * this.zoom;
    const cx = w * 0.5;
    const cy = h * 0.56;

    const proj = (x: number, y: number, z: number) =>
      this.project(x, y, z, zMid, scale, cx, cy);

    // 1. Optical axis
    const axTop = proj(0, 0, zMinScene - 200);
    const axBot = proj(0, 0, zMaxScene + 250);
    ctx.strokeStyle = p.opticalAxis;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(axTop.sx, axTop.sy);
    ctx.lineTo(axBot.sx, axBot.sy);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. 2-Plane Nozzle Rings
    const nozR = s.nozzleApertureRadius_um;
    const nozColor = s.nozzleClipping ? p.clipping : p.nozzleAperture;
    for (const zNoz of [zNoz1, zNoz2]) {
      this.strokeCircle3D(ctx, 0, 0, zNoz, nozR, 64, proj, nozColor, 1.5);
    }

    // 3. Target Hole Walls (Entrance & Exit)
    const entR = s.holeEntranceRadius_um;
    const exitR = s.holeExitRadius_um;
    if (this.holeType === 'square') {
      this.strokeSquare3D(ctx, zTop, entR, proj, p.holeEntrance, 1.8);
      this.strokeSquare3D(ctx, zBot, exitR, proj, p.holeExit, 1.8, [5, 4]);
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      ctx.strokeStyle = p.holeWall;
      ctx.lineWidth = 1.2;
      for (const [sx, sy] of corners) {
        const a = proj(sx * entR, sy * entR, zTop);
        const b = proj(sx * exitR, sy * exitR, zBot);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
    } else {
      this.strokeCircle3D(ctx, 0, 0, zTop, entR, 72, proj, p.holeEntrance, 1.8);
      this.strokeCircle3D(ctx, 0, 0, zBot, exitR, 72, proj, p.holeExit, 1.8, [5, 4]);
      ctx.strokeStyle = p.holeWall;
      ctx.lineWidth = 1;
      for (let k = 0; k < 8; k++) {
        const th = (k / 8) * Math.PI * 2;
        const a = proj(entR * Math.cos(th), entR * Math.sin(th), zTop);
        const b = proj(exitR * Math.cos(th), exitR * Math.sin(th), zBot);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
    }

    // 4. Precessing Beam Center Paths on Top, Focus (moving Z), & Bottom planes
    this.strokePathPlane3D(ctx, out, PLANE_INDEX.TOP, zTop, proj, p.sliceColors[1] ?? p.beamWaist, 1.5);
    this.strokePathPlane3D(ctx, out, PLANE_INDEX.BOTTOM, zBot, proj, p.sliceColors[5] ?? p.beamWaist, 1.5);
    ctx.setLineDash([4, 3]);
    this.strokePathPlane3D(ctx, out, PLANE_INDEX.FOCUS, zFocus, proj, p.warning, 2.0);
    ctx.setLineDash([]);

    // Helical Z-descent trajectory in Transition mode
    if (this.transitionCtx && this.transitionCtx.stateMode === 'transition') {
      const tc = this.transitionCtx;
      const turns = 4;
      const segs = 160;
      const dirSign = tc.direction === 'CW' ? -1 : 1;
      const progFrac = Math.max(0, Math.min(1, tc.transitionProgress_pct / 100));

      ctx.strokeStyle = p.accent;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const f = i / segs;
        const th = dirSign * f * turns * Math.PI * 2;
        const rH = tc.startRadius_um + f * (tc.endRadius_um - tc.startRadius_um);
        const zH = tc.startZShift_um + f * (tc.endZShift_um - tc.startZShift_um);
        const pt = proj(rH * Math.cos(th), rH * Math.sin(th), zH);
        if (i === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.stroke();

      const activeSteps = Math.max(1, Math.round(segs * progFrac));
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i <= activeSteps; i++) {
        const f = i / segs;
        const th = dirSign * f * turns * Math.PI * 2;
        const rH = tc.startRadius_um + f * (tc.endRadius_um - tc.startRadius_um);
        const zH = tc.startZShift_um + f * (tc.endZShift_um - tc.startZShift_um);
        const pt = proj(rH * Math.cos(th), rH * Math.sin(th), zH);
        if (i === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 5. Active Beam Cone & Caustic Envelope at current orbit angle
    const orbitIdx = orbitDegreesToIndex(this.orbitDeg);
    const clampedIdx = Math.max(0, Math.min(CONTOUR_STEPS - 1, orbitIdx));
    const cFocusBase = (PLANE_INDEX.FOCUS * PATH_STEPS + clampedIdx) * 2;

    const rayPlanes = [
      PLANE_INDEX.EXIT_APERTURE_1,
      PLANE_INDEX.EXIT_APERTURE_2,
      PLANE_INDEX.TOP,
      PLANE_INDEX.FOCUS,
      PLANE_INDEX.BOTTOM,
    ]
      .map((plIdx) => {
        const zPl = tp.planeZ[plIdx] + zShift;
        const base = (plIdx * PATH_STEPS + clampedIdx) * 2;
        return {
          plIdx,
          zPl,
          cxPl: tp.planeCenterXY[base],
          cyPl: tp.planeCenterXY[base + 1],
          wPl: tp.planeW[plIdx],
          rAbl: tp.planeRAbl[plIdx],
        };
      })
      .sort((a, b) => a.zPl - b.zPl);

    // Draw beam waist & ablation rings along the active ray
    const yawRad = this.yawDeg * DEG_TO_RAD;
    const perpX = Math.cos(yawRad);
    const perpY = -Math.sin(yawRad);
    const leftPts: Array<{ sx: number; sy: number }> = [];
    const rightPts: Array<{ sx: number; sy: number }> = [];

    for (const pl of rayPlanes) {
      if (Number.isFinite(pl.wPl) && pl.wPl > 0) {
        const isFocus = pl.plIdx === PLANE_INDEX.FOCUS;
        this.strokeCircle3D(
          ctx,
          pl.cxPl,
          pl.cyPl,
          pl.zPl,
          pl.wPl,
          32,
          proj,
          p.beamWaist,
          isFocus ? 2.0 : 1.2,
        );
        leftPts.push(proj(pl.cxPl - pl.wPl * perpX, pl.cyPl - pl.wPl * perpY, pl.zPl));
        rightPts.push(proj(pl.cxPl + pl.wPl * perpX, pl.cyPl + pl.wPl * perpY, pl.zPl));
      }
      if (Number.isFinite(pl.rAbl) && pl.rAbl > 0) {
        this.strokeCircle3D(ctx, pl.cxPl, pl.cyPl, pl.zPl, pl.rAbl, 32, proj, p.ablation, 1.4);
      }
    }

    // Connect 1/e^2 caustic envelope edges across sorted Z-planes
    if (leftPts.length >= 2) {
      ctx.strokeStyle = p.beamWaist;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(leftPts[0].sx, leftPts[0].sy);
      for (let i = 1; i < leftPts.length; i++) ctx.lineTo(leftPts[i].sx, leftPts[i].sy);
      ctx.moveTo(rightPts[0].sx, rightPts[0].sy);
      for (let i = 1; i < rightPts.length; i++) ctx.lineTo(rightPts[i].sx, rightPts[i].sy);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Active optical ray centerline across sorted planes
    const firstRay = rayPlanes[0];
    const lastRay = rayPlanes[rayPlanes.length - 1];
    const pRayStart = proj(firstRay.cxPl, firstRay.cyPl, firstRay.zPl);
    const pRayEnd = proj(lastRay.cxPl, lastRay.cyPl, lastRay.zPl);
    ctx.strokeStyle = p.ablation;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pRayStart.sx, pRayStart.sy);
    ctx.lineTo(pRayEnd.sx, pRayEnd.sy);
    ctx.stroke();

    // Focal waist marker dot & Focus Z callout
    const focusX = tp.planeCenterXY[cFocusBase];
    const focusY = tp.planeCenterXY[cFocusBase + 1];
    const pFocus = proj(focusX, focusY, zFocus);
    ctx.fillStyle = p.warning;
    ctx.beginPath();
    ctx.arc(pFocus.sx, pFocus.sy, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = p.warning;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Focus Z: ${zFocus.toFixed(0)} µm`, pFocus.sx + 8, pFocus.sy);

    // 6. HUD Pill
    const progressPart =
      this.transitionCtx && this.transitionCtx.stateMode === 'transition'
        ? `  |  Progress ${this.transitionCtx.transitionProgress_pct.toFixed(0)}%`
        : '';
    const hud = `Yaw ${this.yawDeg.toFixed(0)}°  |  Pitch ${this.pitchDeg.toFixed(0)}°  |  Orbit ${this.orbitDeg.toFixed(0)}°  |  Focus Z ${zFocus.toFixed(0)} µm${progressPart}`;
    ctx.font = '12px system-ui, sans-serif';
    const textW = ctx.measureText(hud).width;
    ctx.fillStyle = p.pillBg;
    ctx.strokeStyle = p.pillBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(12, 12, textW + 20, 26, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.textBright;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(hud, 22, 25);

    ctx.restore();
  }

  private strokeCircle3D(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    z: number,
    r: number,
    steps: number,
    proj: (x: number, y: number, z: number) => { sx: number; sy: number },
    color: string,
    lineWidth: number,
    dash: number[] = [],
  ): void {
    if (!Number.isFinite(r) || r <= 0) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const th = (i / steps) * Math.PI * 2;
      const pt = proj(cx + r * Math.cos(th), cy + r * Math.sin(th), z);
      if (i === 0) ctx.moveTo(pt.sx, pt.sy);
      else ctx.lineTo(pt.sx, pt.sy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private strokeSquare3D(
    ctx: CanvasRenderingContext2D,
    z: number,
    halfSide: number,
    proj: (x: number, y: number, z: number) => { sx: number; sy: number },
    color: string,
    lineWidth: number,
    dash: number[] = [],
  ): void {
    if (!Number.isFinite(halfSide) || halfSide <= 0) return;
    const pts = [
      proj(-halfSide, -halfSide, z),
      proj(halfSide, -halfSide, z),
      proj(halfSide, halfSide, z),
      proj(-halfSide, halfSide, z),
    ];
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private strokePathPlane3D(
    ctx: CanvasRenderingContext2D,
    out: PhysicsOutput,
    planeIdx: number,
    z: number,
    proj: (x: number, y: number, z: number) => { sx: number; sy: number },
    color: string,
    lineWidth: number,
  ): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    const stride = 20;
    let started = false;
    for (let i = 0; i < CONTOUR_STEPS; i += stride) {
      const base = (planeIdx * PATH_STEPS + i) * 2;
      const pt = proj(out.trepanningPath.planeCenterXY[base], out.trepanningPath.planeCenterXY[base + 1], z);
      if (!started) {
        ctx.moveTo(pt.sx, pt.sy);
        started = true;
      } else {
        ctx.lineTo(pt.sx, pt.sy);
      }
    }
    if (started) ctx.closePath();
    ctx.stroke();
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.resizeObserver?.disconnect();
  }
}
