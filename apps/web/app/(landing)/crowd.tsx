"use client";

import { useEffect, useRef } from "react";

type Dot = {
  x: number; y: number; r: number; base: number; phase: number; speed: number; flash: number; red: boolean; depth: number;
  tx: number; ty: number; tr: number; color: [number, number, number, number] | null; delay: number; angle: number; fling: number;
};

// The Hiosis mark (components/brand.tsx, 64 x 78 units), recoloured as light on dark.
const facets: [string, string][] = [
  ["m30 2 10 10v54L30 77 20 66V12Z", "255,226,214,.34"],
  ["M30 19 40 12v54L30 77Z", "255,236,226,.58"],
  ["M30 2v75L20 66V12Z", "255,236,226,.2"],
  ["m13 18 5 7v34l-7 9-9-10V31Z", "255,236,226,.3"],
  ["M11 33v35l7-9V25Z", "240,72,84,.85"],
  ["m48 18 13 13v27L49 68l-6-9V25Z", "255,236,226,.42"],
  ["M50 34v33l11-9V31Z", "255,236,226,.2"],
  ["m30 2 10 10-10 7-10-7Z", "255,186,164,1"],
  ["m13 18 5 7-7 8-9-2Z", "255,186,164,1"],
  ["m48 18 13 13-11 3-7-9Z", "255,186,164,1"],
];
const seams = "M30 3v73M13 20l-2 46M48 20l2 46";

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const expoOut = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

/**
 * A stadium of phone lights: rows recede to a horizon, twinkle, follow the cursor and do the wave.
 * When `progress` is given (0 → 1, driven by scroll), the crowd gathers into the Hiosis mark and then bursts apart.
 */
export function Crowd({ className, intensity = 1, progress }: { className?: string; intensity?: number; progress?: { current: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let dots: Dot[] = [];
    let width = 0, height = 0, frame = 0, visible = true;
    const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999 };

    function sampleMark(count: number) {
      const size = Math.min(height * 0.5, width * 0.62);
      const scale = size / 78;
      const markW = 64 * scale, markH = 78 * scale;
      const off = document.createElement("canvas");
      off.width = Math.ceil(markW); off.height = Math.ceil(markH);
      const g = off.getContext("2d", { willReadFrequently: true })!;
      g.scale(scale, scale);
      for (const [d, fill] of facets) { g.fillStyle = `rgba(${fill})`; g.fill(new Path2D(d)); }
      g.strokeStyle = "rgba(240,72,84,1)"; g.lineWidth = 1.4; g.stroke(new Path2D(seams));
      const data = g.getImageData(0, 0, off.width, off.height).data;
      const step = Math.max(3, Math.round(Math.sqrt((off.width * off.height * 0.42) / count)));
      const left = width / 2 - markW / 2, top = height * 0.44 - markH / 2;
      const points: { x: number; y: number; c: [number, number, number, number]; r: number }[] = [];
      for (let py = 0; py < off.height; py += step) {
        for (let px = 0; px < off.width; px += step) {
          const i = (py * off.width + px) * 4;
          if (data[i + 3] < 20) continue;
          points.push({ x: left + px + (Math.random() - 0.5) * step * 0.3, y: top + py + (Math.random() - 0.5) * step * 0.3, c: [data[i], data[i + 1], data[i + 2], data[i + 3] / 255], r: step * 0.36 });
        }
      }
      for (let i = points.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [points[i], points[j]] = [points[j], points[i]]; }
      return points;
    }

    function layout() {
      const ratio = Math.min(devicePixelRatio || 1, 2);
      width = canvas!.clientWidth; height = canvas!.clientHeight;
      canvas!.width = width * ratio; canvas!.height = height * ratio;
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      dots = [];
      const horizon = height * 0.34;
      const rows = Math.round(Math.min(46, height / 16));
      for (let row = 0; row < rows; row++) {
        const t = row / (rows - 1);
        const depth = Math.pow(t, 1.7);
        const y = horizon + depth * (height - horizon) * 1.02;
        const gap = 7 + depth * 26;
        const curve = (1 - depth) * height * 0.06;
        for (let x = -gap * Math.random(); x < width + gap; x += gap * (0.75 + Math.random() * 0.5)) {
          const offCentre = (x - width / 2) / (width / 2);
          dots.push({
            x, y: y + curve * offCentre * offCentre + (Math.random() - 0.5) * gap * 0.35,
            r: 0.5 + depth * 1.9, base: 0.05 + Math.random() * 0.16 * (0.4 + depth),
            phase: Math.random() * Math.PI * 2, speed: 0.4 + Math.random() * 1.6,
            flash: Math.random() < 0.035 ? 1 : 0, red: Math.random() < 0.06, depth,
            tx: 0, ty: 0, tr: 0, color: null, delay: Math.random() * 0.35, angle: Math.random() * Math.PI * 2, fling: 0.4 + Math.random() * 0.9,
          });
        }
      }
      if (!progress) return;
      const targets = sampleMark(Math.floor(dots.length * 0.85));
      const order = dots.map((_, i) => i).sort(() => Math.random() - 0.5);
      targets.slice(0, dots.length).forEach((t, i) => {
        const dot = dots[order[i]];
        dot.tx = t.x; dot.ty = t.y; dot.tr = t.r; dot.color = t.c;
        dot.angle = Math.atan2(t.y - height * 0.44, t.x - width / 2) + (Math.random() - 0.5) * 0.8;
      });
    }

    function draw(time: number) {
      const seconds = time / 1000;
      const p = progress?.current ?? 0;
      // gather 0.1 → 0.55, hold, burst 0.78 → 1
      const gather = (p - 0.1) / 0.45;
      const burst = smooth((p - 0.78) / 0.22);
      const crowdFade = 1 - smooth(gather);
      pointer.x += (pointer.tx - pointer.x) * 0.08;
      pointer.y += (pointer.ty - pointer.y) * 0.08;
      context!.clearRect(0, 0, width, height);
      const wavePeriod = 7;
      const waveT = (seconds % wavePeriod) / 2.6;
      const waveX = -0.2 * width + waveT * width * 1.4;
      for (const dot of dots) {
        let alpha = dot.base + Math.sin(seconds * dot.speed + dot.phase) * dot.base * 0.6;
        if (dot.flash) alpha += Math.max(0, Math.sin(seconds * dot.speed * 0.7 + dot.phase)) ** 12 * 0.9;
        const dx = dot.x - pointer.x, dy = dot.y - pointer.y;
        const near = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 220);
        let lift = 0;
        if (waveT < 1.2) {
          const w = Math.max(0, 1 - Math.abs(dot.x - waveX) / (90 + dot.depth * 60));
          alpha += w * 0.5 * crowdFade; lift = w * (2 + dot.depth * 7) * crowdFade;
        }
        let x = dot.x, y = dot.y - lift, r = dot.r;
        let rgb: [number, number, number] = dot.red ? [240, 72, 84] : [255, 236, 226];
        if (dot.color) {
          const e = expoOut((gather - dot.delay) / 0.65);
          const sway = Math.sin(seconds * 1.3 + dot.phase) * 0.6 * e;
          x += (dot.tx - x) * e + sway;
          y += (dot.ty - y) * e + Math.cos(seconds * 1.1 + dot.phase) * 0.6 * e;
          r += (dot.tr - r) * e;
          const [cr, cg, cb, ca] = dot.color;
          rgb = [rgb[0] + (cr - rgb[0]) * e, rgb[1] + (cg - rgb[1]) * e, rgb[2] + (cb - rgb[2]) * e];
          const shimmer = 0.82 + Math.sin(seconds * dot.speed * 1.4 + dot.phase) * 0.18;
          alpha = alpha * (1 - e) + ca * shimmer * e + near * 0.35;
          if (burst > 0) {
            const distance = burst * burst * Math.max(width, height) * 0.7 * dot.fling;
            x += Math.cos(dot.angle) * distance; y += Math.sin(dot.angle) * distance;
            alpha *= 1 - burst; r *= 1 + burst * 1.5;
          }
        } else {
          alpha = (alpha + near * 0.55) * crowdFade;
        }
        alpha = Math.min(1, alpha * intensity);
        if (alpha < 0.02) continue;
        context!.fillStyle = `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${alpha})`;
        context!.beginPath();
        context!.arc(x, y, r, 0, Math.PI * 2);
        context!.fill();
      }
    }

    function loop(time: number) {
      if (visible) draw(time);
      frame = requestAnimationFrame(loop);
    }

    layout();
    if (still) draw(0); else frame = requestAnimationFrame(loop);
    let resizeTimer = 0;
    // Ignore small height changes (mobile browser bars) so the formation doesn't reshuffle mid-scroll.
    const resize = new ResizeObserver(() => {
      if (canvas.clientWidth === width && Math.abs(canvas.clientHeight - height) < 140) return;
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => { layout(); if (still) draw(0); }, 120);
    });
    resize.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    seen.observe(canvas);
    const move = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer.tx = event.clientX - box.left; pointer.ty = event.clientY - box.top;
      if (pointer.x < -999) { pointer.x = pointer.tx; pointer.y = pointer.ty; }
    };
    const leave = () => { pointer.tx = -9999; pointer.ty = -9999; };
    addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame); clearTimeout(resizeTimer); resize.disconnect(); seen.disconnect();
      removeEventListener("pointermove", move); document.removeEventListener("pointerleave", leave);
    };
  }, [intensity, progress]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
