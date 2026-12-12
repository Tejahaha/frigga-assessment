// React Bits ScrambledText, adapted from the source supplied by the user.
// Inspired by Tom Miller: https://codepen.io/creativeocean/pen/NPWLwJM
// Local adaptations: semantic span option, inherited typography, scoped CSS,
// live reduced-motion preference, and restoration when effects change.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { gsap } from "gsap";
import { SplitText } from "gsap/SplitText";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";
import "./ScrambledText.css";

gsap.registerPlugin(SplitText, ScrambleTextPlugin);
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;
type ScrambleEffect = "scramble" | "lift" | "blur" | "magnify";
export interface ScrambledTextProps {
  as?: "div" | "span";
  radius?: number;
  duration?: number;
  speed?: number;
  scrambleChars?: string;
  scrambleColor?: string;
  effect?: ScrambleEffect;
  strength?: number;
  trail?: number;
  clickBurst?: boolean;
  intro?: boolean;
  fontFamily?: string;
  color?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}
interface CharPoint {
  x: number;
  y: number;
  energy: number;
  dx: number;
  dy: number;
  shown: boolean;
}
interface Wave {
  x: number;
  y: number;
  age: number;
  r: number;
  fade: number;
  reach: number;
  life: number;
  hit: Uint8Array;
}
const PHYSICAL = new Set<ScrambleEffect>(["lift", "blur", "magnify"]);
const falloff = (distance: number, radius: number) => {
  if (distance >= radius) return 0;
  const f = 1 - (distance / radius) ** 2;
  return f * f;
};

export default function ScrambledText({
  as: Root = "div",
  radius = 100,
  duration = 1.2,
  speed = 0.5,
  scrambleChars = ".:",
  scrambleColor = "",
  effect = "scramble",
  strength = 1,
  trail = 0.6,
  clickBurst = true,
  intro = true,
  fontFamily = "",
  color = "",
  className = "",
  style = {},
  children,
}: ScrambledTextProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const resetRef = useRef<() => void>(() => {});
  const introStarted = useRef(false);
  const settings = {
    radius,
    duration,
    speed,
    scrambleChars,
    scrambleColor,
    effect,
    strength,
    trail,
    clickBurst,
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const textKey = typeof children === "string" ? children : undefined;
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [fontsReady, setFontsReady] = useState(
    () => typeof document === "undefined" || document.fonts.status === "loaded",
  );
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(preference.matches);
    preference.addEventListener("change", update);
    update();
    return () => preference.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (fontsReady) return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) setFontsReady(true);
    });
    return () => { active = false; };
  }, [fontsReady]);

  useIsomorphicLayoutEffect(() => {
    const root = rootRef.current;
    const textEl = textRef.current;
    if (!root || !textEl || !fontsReady || reduced) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const split = SplitText.create(textEl, {
      type: "chars",
      tag: "span",
      smartWrap: true,
      aria: "none",
    });
    const chars = split.chars as HTMLElement[];
    const originals = chars.map((char) => char.textContent ?? "");
    const glyphs = chars.map((char, i) => {
      char.classList.add("scrambled-text-char");
      const sizer = document.createElement("span");
      const glyph = document.createElement("span");
      sizer.textContent = originals[i];
      sizer.style.visibility = "hidden";
      glyph.textContent = originals[i];
      glyph.className = "scrambled-text-glyph";
      char.replaceChildren(sizer, glyph);
      return glyph;
    });
    const points: CharPoint[] = chars.map(() => ({
      x: 0,
      y: 0,
      energy: 0,
      dx: 0,
      dy: 0,
      shown: false,
    }));
    const pointer = { x: 0, y: 0, sx: 0, sy: 0, inside: false };
    const waves: Wave[] = [];
    let measured = false;
    let fontPx = 16;
    let raf = 0;
    let last = 0;
    let moveFrame = 0;
    let decode: gsap.core.Timeline | null = null;
    let observer: IntersectionObserver | null = null;
    const scramble = (index: number, length: number, revealDelay = 0): gsap.TweenVars => {
      const { speed, scrambleChars, scrambleColor } = settingsRef.current;
      const glyph = glyphs[index];
      return {
        overwrite: true,
        duration: length,
        ease: "none",
        scrambleText: {
          text: originals[index],
          chars: scrambleChars,
          speed,
          revealDelay,
        },
        onStart: () => {
          if (scrambleColor) glyph.style.setProperty("--glyph-glitch-blue", scrambleColor);
          glyph.classList.add("is-glitching");
        },
        onUpdate(this: gsap.core.Tween) {
          glyph.style.setProperty("--glyph-ink-progress", `${this.progress() * 100}%`);
        },
        onComplete: () => glyph.classList.remove("is-glitching"),
      };
    };
    if (intro && !introStarted.current && !preference.matches) {
      const introLength = settingsRef.current.duration;
      const timeline = gsap.timeline({
        paused: true,
        onComplete: () => { delete root.dataset.revealing; },
      });
      glyphs.forEach((glyph, index) => {
        const reveal = 0.15 + introLength *
          (0.75 * (index / glyphs.length) + 0.25 * Math.random());
        timeline.to(glyph, scramble(index, reveal + 0.1, reveal), 0);
      });
      timeline.time(0.001);
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting || preference.matches) return;
        observer?.disconnect();
        introStarted.current = true;
        root.dataset.revealing = "true";
        timeline.play();
      }, { rootMargin: "0px 0px -10% 0px" });
      observer.observe(root);
      decode = timeline;
    }
    const offsetOf = (el: HTMLElement): [number, number] => {
      let x = 0,
        y = 0;
      for (
        let node: HTMLElement | null = el;
        node;
        node = node.offsetParent as HTMLElement | null
      ) {
        x += node.offsetLeft;
        y += node.offsetTop;
      }
      return [x, y];
    };
    const measure = () => {
      fontPx = parseFloat(window.getComputedStyle(textEl).fontSize) || 16;
      const [rootX, rootY] = offsetOf(root);
      chars.forEach((char, i) => {
        const [x, y] = offsetOf(char);
        points[i].x = x - rootX + char.offsetWidth / 2;
        points[i].y = y - rootY + char.offsetHeight / 2;
      });
      measured = true;
    };
    const toLocal = (e: PointerEvent): [number, number] => {
      const rect = root.getBoundingClientRect();
      const scaleX = root.offsetWidth ? rect.width / root.offsetWidth : 1;
      const scaleY = root.offsetHeight ? rect.height / root.offsetHeight : 1;
      return [
        (e.clientX - rect.left) / (scaleX || 1),
        (e.clientY - rect.top) / (scaleY || 1),
      ];
    };
    const clear = (i: number) => {
      const char = chars[i];
      char.style.transform = "";
      char.style.filter = "";
      char.style.opacity = "";
      char.style.zIndex = "";
      points[i].shown = false;
    };
    const paint = (i: number, mode: string, amount: number) => {
      const p = points[i],
        e = p.energy;
      if (e < 0.001) {
        if (p.shown) clear(i);
        return;
      }
      const char = chars[i];
      p.shown = true;
      if (mode === "lift") {
        char.style.transform = `translate3d(0, ${(-e * fontPx * 0.75 * amount).toFixed(2)}px, 0)`;
      } else if (mode === "blur") {
        char.style.filter = `blur(${(e * fontPx * 0.24 * amount).toFixed(2)}px)`;
        char.style.opacity = (1 - e * Math.min(0.7, 0.45 * amount)).toFixed(3);
        char.style.transform = `scale(${(1 + e * 0.15 * amount).toFixed(4)})`;
      } else {
        char.style.transform = `translate3d(${p.dx.toFixed(2)}px, ${p.dy.toFixed(2)}px, 0) scale(${(1 + e * 0.85 * amount).toFixed(4)})`;
        char.style.zIndex = `${Math.round(e * 10)}`;
      }
    };
    const tick = (now: number) => {
      raf = 0;
      if (preference.matches) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      if (!measured) measure();
      const s = settingsRef.current;
      const mode = PHYSICAL.has(s.effect) ? s.effect : "";
      const amount = Math.max(0, s.strength),
        reach = Math.max(1, s.radius);
      const width = Math.max(fontPx * 1.3, 16),
        swell = mode === "magnify" ? 0.55 : 1;
      const follow = 1 - Math.exp(-dt / 0.06),
        attack = 1 - Math.exp(-dt / 0.08);
      const release = 1 - Math.exp(-dt / Math.max(0.04, s.trail / 3));
      pointer.sx += (pointer.x - pointer.sx) * follow;
      pointer.sy += (pointer.y - pointer.sy) * follow;
      for (const wave of waves) {
        wave.age += dt;
        const t = Math.min(1, wave.age / wave.life);
        wave.r = wave.reach * (1 - (1 - t) * (1 - t));
        wave.fade = t < 0.75 ? 1 : 1 - ((t - 0.75) / 0.25) ** 2;
      }
      let busy =
        waves.length > 0 ||
        Math.abs(pointer.x - pointer.sx) + Math.abs(pointer.y - pointer.sy) >
          0.2;
      for (let i = 0; i < chars.length; i += 1) {
        const p = points[i];
        let target = 0,
          tx = 0,
          ty = 0;
        if (mode && pointer.inside) {
          const ax = p.x - pointer.sx,
            ay = p.y - pointer.sy;
          target = falloff(Math.hypot(ax, ay), reach);
          tx = ax * 0.5 * amount * target;
          ty = ay * 0.5 * amount * target;
        }
        for (const wave of waves) {
          const ax = p.x - wave.x,
            ay = p.y - wave.y,
            d = Math.hypot(ax, ay);
          const strengthAt = 1 - (0.6 * d) / wave.reach;
          if (!wave.hit[i] && d <= wave.r) {
            wave.hit[i] = 1;
            gsap.to(
              glyphs[i],
              scramble(i, Math.max(0.2, s.duration * (0.2 + 0.5 * strengthAt))),
            );
          }
          if (mode) {
            const band =
              swell *
              strengthAt *
              wave.fade *
              Math.exp(-(((d - wave.r) / width) ** 2));
            if (band > target) {
              const push = (fontPx * 0.6 * amount * band) / (d || 1);
              target = band;
              tx = ax * push;
              ty = ay * push;
            }
          }
        }
        const k = target > p.energy ? attack : release;
        p.energy += (target - p.energy) * k;
        if (Math.abs(target - p.energy) > 0.0005) busy = true;
        if (mode === "magnify") {
          p.dx += (tx - p.dx) * k;
          p.dy += (ty - p.dy) * k;
        }
        if (!mode) {
          if (p.shown) clear(i);
          continue;
        }
        paint(i, mode, amount);
      }
      for (let j = waves.length - 1; j >= 0; j -= 1) {
        if (waves[j].age >= waves[j].life) waves.splice(j, 1);
      }
      if (busy) raf = requestAnimationFrame(tick);
      else last = 0;
    };
    const wake = () => {
      if (!raf && !preference.matches) raf = requestAnimationFrame(tick);
    };
    const scrambleNearPointer = () => {
      moveFrame = 0;
      if (preference.matches) return;
      if (!measured) measure();
      const { radius, duration } = settingsRef.current;
      glyphs.forEach((glyph, index) => {
        const p = points[index],
          dist = Math.hypot(pointer.x - p.x, pointer.y - p.y);
        if (dist < radius) gsap.to(glyph, scramble(index, duration * (1 - dist / radius)));
      });
    };
    const handleEnter = () => {
      measured = false;
    };
    const handleMove = (e: PointerEvent) => {
      if (preference.matches) return;
      const [x, y] = toLocal(e);
      pointer.x = x;
      pointer.y = y;
      if (!pointer.inside) {
        pointer.sx = x;
        pointer.sy = y;
        pointer.inside = true;
      }
      if (PHYSICAL.has(settingsRef.current.effect)) wake();
      else if (!moveFrame)
        moveFrame = requestAnimationFrame(scrambleNearPointer);
    };
    const handleLeave = () => {
      pointer.inside = false;
      wake();
    };
    const handleDown = (e: PointerEvent) => {
      if (
        preference.matches ||
        !settingsRef.current.clickBurst ||
        (e.pointerType === "mouse" && e.button !== 0)
      )
        return;
      if (!measured) measure();
      const [x, y] = toLocal(e);
      let reach = 0;
      for (const point of points) reach = Math.max(reach, Math.hypot(point.x - x, point.y - y));
      reach += fontPx;
      if (waves.length > 3) waves.shift();
      waves.push({
        x,
        y,
        age: 0,
        r: 0,
        fade: 1,
        reach,
        life: 0.45 + reach / 1100,
        hit: new Uint8Array(chars.length),
      });
      wake();
    };
    resetRef.current = () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(moveFrame);
      raf = 0;
      moveFrame = 0;
      last = 0;
      pointer.inside = false;
      waves.length = 0;
      observer?.disconnect();
      decode?.kill();
      delete root.dataset.revealing;
      gsap.killTweensOf(glyphs);
      points.forEach((p) => {
        p.energy = 0;
        p.dx = 0;
        p.dy = 0;
      });
      chars.forEach((_, i) => {
        clear(i);
        glyphs[i].textContent = originals[i];
        glyphs[i].style.removeProperty("--glyph-ink-progress");
        glyphs[i].classList.remove("is-glitching");
      });
    };
    const resize = new ResizeObserver(() => {
      measured = false;
    });
    resize.observe(root);
    void document.fonts.ready.then(() => { measured = false; });
    root.addEventListener("pointerenter", handleEnter);
    root.addEventListener("pointermove", handleMove);
    root.addEventListener("pointerleave", handleLeave);
    root.addEventListener("pointerdown", handleDown);
    return () => {
      root.removeEventListener("pointerenter", handleEnter);
      root.removeEventListener("pointermove", handleMove);
      root.removeEventListener("pointerleave", handleLeave);
      root.removeEventListener("pointerdown", handleDown);
      resize.disconnect();
      resetRef.current();
      resetRef.current = () => {};
      split.revert();
    };
  }, [intro, textKey, fontsReady, reduced]);

  const previousEffect = useRef(effect);
  useIsomorphicLayoutEffect(() => {
    if (previousEffect.current !== effect) resetRef.current();
    previousEffect.current = effect;
  }, [effect]);

  return (
    <Root
      ref={(node) => {
        rootRef.current = node;
      }}
      className={`scrambled-text ${className}`}
      style={{
        ...style,
        ...(color ? { color } : {}),
        ...(fontFamily ? { fontFamily } : {}),
      }}
    >
      <span className="scrambled-text-accessible">{children}</span>
      <span
        key={textKey}
        ref={textRef}
        className="scrambled-text-visual"
        aria-hidden="true"
      >
        {children}
      </span>
    </Root>
  );
}
