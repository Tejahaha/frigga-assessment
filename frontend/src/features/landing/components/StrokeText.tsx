// React Bits StrokeText, adapted from the user-supplied mount/draw/wipe variant.
import { useId, useLayoutEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import "./StrokeText.css";

interface StrokeTextProps {
  text: string;
  className?: string;
  strokeColor?: string;
  strokeWidth?: number;
  drawDuration?: number;
  fillDelay?: number;
  stagger?: number;
  hoverRedraw?: boolean;
}

const palette = ["#1e3fd8", "#38bdf8", "#a5d8ff", "#f6f8ff"];

interface TextBox {
  x: number;
  y: number;
  width: number;
  height: number;
  dash: number;
  multiline: boolean;
  viewportWidth: number;
  viewportHeight: number;
}

export default function StrokeText({
  text,
  className = "",
  strokeColor = palette[1],
  strokeWidth = 1.4,
  drawDuration = 1.6,
  fillDelay = 0.2,
  stagger = 0.05,
  hoverRedraw = false,
}: StrokeTextProps) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const outlineRef = useRef<SVGTextElement>(null);
  const wipeRef = useRef<SVGRectElement>(null);
  const inkRef = useRef<SVGLinearGradientElement>(null);
  const introPlayed = useRef(false);
  const [multiline, setMultiline] = useState(false);
  const [box, setBox] = useState<TextBox>();
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const id = useId();
  const wipeId = `stroke-wipe-${id}`;
  const inkId = `stroke-ink-${id}`;
  const lines = multiline ? text.split("\n") : [text.replace(/\s+/g, " ")];

  useLayoutEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(preference.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const outline = outlineRef.current;
    if (!root || !outline) return;
    let active = true;
    let fontsReady = false;

    function measure() {
      if (!active || !fontsReady || !root || !outline) return;
      const style = getComputedStyle(root);
      const wrap = style.whiteSpace === "pre-line";
      if (wrap !== multiline) {
        setMultiline(wrap);
        return;
      }
      const fontSize = parseFloat(style.fontSize);
      const bounds = outline.getBBox();
      if (!bounds.width || !bounds.height) return;
      const pad = Math.max(strokeWidth * 2, fontSize * 0.035);
      const next = {
        x: bounds.x - pad,
        y: bounds.y - pad,
        width: bounds.width + 2 * pad,
        height: bounds.height + 2 * pad,
        dash: Math.max(fontSize * 7, 200),
        multiline,
        viewportWidth: root.clientWidth,
        viewportHeight: root.clientHeight,
      };
      setBox((previous) =>
        previous && previous.multiline === next.multiline &&
        Math.abs(previous.x - next.x) < 0.1 && Math.abs(previous.y - next.y) < 0.1 &&
        Math.abs(previous.width - next.width) < 0.1 && Math.abs(previous.height - next.height) < 0.1 &&
        previous.dash === next.dash && previous.viewportWidth === next.viewportWidth &&
        previous.viewportHeight === next.viewportHeight ? previous : next,
      );
    }

    const observer = new ResizeObserver(measure);
    observer.observe(root);
    const style = getComputedStyle(root);
    const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const measureAfterFonts = () => {
      fontsReady = true;
      measure();
    };
    void document.fonts.load(font, text).then(measureAfterFonts, measureAfterFonts);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [multiline, strokeWidth, text]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const outline = outlineRef.current;
    const wipe = wipeRef.current;
    const ink = inkRef.current;
    if (!root || !outline || !wipe || !ink || !box || box.multiline !== multiline) return;

    const strokes = Array.from(outline.querySelectorAll("[data-stroke-char]"));
    const start = box.x;
    const end = start + box.width;
    const band = box.width * 0.28;
    const fillDuration = Math.max(0.4, drawDuration * 0.6);
    const settled = { x1: end + band, x2: end };
    const dash = box.dash;
    let redraw: gsap.core.Timeline | undefined;
    let canRedraw = true;

    gsap.set(strokes, { strokeDasharray: box.dash, strokeDashoffset: 0, strokeOpacity: 1 });
    gsap.set(wipe, { attr: { x: start, y: box.y, width: box.width, height: box.height } });
    gsap.set(ink, { attr: settled });
    root.dataset.ready = "true";
    root.dataset.phase = "settled";
    if (reduced) return;

    let intro: gsap.core.Timeline | undefined;
    if (!introPlayed.current) {
      canRedraw = false;
      root.dataset.phase = "draw";
      gsap.set(strokes, { strokeDashoffset: box.dash });
      gsap.set(wipe, { attr: { width: 0 } });
      gsap.set(ink, { attr: { x1: start, x2: start - band } });
      const fillStart = drawDuration + fillDelay;
      intro = gsap.timeline({
        defaults: { overwrite: "auto" },
        onComplete: () => {
          introPlayed.current = true;
          canRedraw = true;
          root.dataset.phase = "settled";
        },
      });
      intro.to(strokes, { strokeDashoffset: 0, duration: drawDuration, stagger, ease: "power2.out" }, 0)
        .call(() => { root.dataset.phase = "fill"; }, [], fillStart)
        .to(wipe, { attr: { width: box.width }, duration: fillDuration, ease: "power2.inOut" }, fillStart)
        .to(ink, { attr: { x1: end, x2: end - band }, duration: fillDuration, ease: "power2.inOut" }, fillStart)
        .to(ink, { attr: settled, duration: fillDuration * 0.55, ease: "power2.out" }, fillStart + fillDuration);
    }

    function onPointerEnter(event: PointerEvent) {
      if (!root || !canRedraw || redraw?.isActive() || event.pointerType === "touch") return;
      root.dataset.phase = "redraw";
      redraw = gsap.timeline({
        onComplete: () => { root.dataset.phase = "settled"; },
      })
        .to(strokes, { strokeOpacity: 0, duration: 0.2, ease: "power1.out" })
        .set(strokes, { strokeDashoffset: dash, strokeOpacity: 1 })
        .to(strokes, { strokeDashoffset: 0, duration: drawDuration * 0.8, stagger, ease: "power2.out" });
    }
    if (hoverRedraw) root.addEventListener("pointerenter", onPointerEnter);
    return () => {
      root.removeEventListener("pointerenter", onPointerEnter);
      intro?.kill();
      redraw?.kill();
    };
  }, [box, drawDuration, fillDelay, hoverRedraw, multiline, reduced, stagger]);

  const glyphs = (outline: boolean) => lines.map((line, row) => (
    <tspan key={row} x={0} y={`${row * 0.98}em`}>
      {Array.from(line).map((char, index) => (
        <tspan key={index} data-stroke-char={outline && char !== " " ? "" : undefined}>
          {char}
        </tspan>
      ))}
    </tspan>
  ));
  const viewBox = box && [
    -box.viewportWidth / 2,
    box.y + (box.height - box.viewportHeight) / 2,
    box.viewportWidth,
    box.viewportHeight,
  ].join(" ");

  return (
    <span ref={rootRef} className={`stroke-text ${className}`}>
      <span className="stroke-text-fallback">{text}</span>
      <svg
        className="stroke-text-art"
        viewBox={viewBox}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={inkId} ref={inkRef} gradientUnits="userSpaceOnUse" y1="0" y2="0">
            {palette.map((color, index) => <stop key={color} offset={index / (palette.length - 1)} stopColor={color} />)}
          </linearGradient>
          <clipPath id={wipeId} clipPathUnits="userSpaceOnUse"><rect ref={wipeRef} /></clipPath>
        </defs>
        <text ref={outlineRef} fill="none" stroke={strokeColor} strokeWidth={strokeWidth}
          strokeLinejoin="round" strokeLinecap="round" textAnchor="middle"
          className="stroke-text-outline">{glyphs(true)}</text>
        <text fill={`url(#${inkId})`} clipPath={`url(#${wipeId})`} textAnchor="middle">
          {glyphs(false)}
        </text>
      </svg>
    </span>
  );
}
