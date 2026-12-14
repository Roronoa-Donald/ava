import { useEffect, useRef, useState } from "react";
import { buildHologram } from "@/lib/hologramGeometry";

const useReducedMotion = () => {
  const [reduce, setReduce] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduce;
};

const VERT = `
precision highp float;
attribute vec3 aPos; attribute float aLight; attribute float aKind;
uniform float uTime, uYaw, uPitch, uSpeak, uBlink, uAspect, uDpr, uGlitch, uHeight, uZoom, uShift, uDensity;
varying float vLight; varying float vKind; varying float vY; varying float vDepth;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  vec3 p = aPos;
  float mouth = exp(-pow(p.x / .16, 2.)) * smoothstep(-.185, -.2, p.y) * smoothstep(-.62, -.3, p.y) * step(.12, p.z);
  p.y -= mouth * uSpeak * .05;
  float lid = exp(-pow((abs(p.x) - .22) / .12, 2.) - pow((p.y - .205) / .07, 2.));
  p.z += lid * uBlink * .03;
  float cy = cos(uYaw), sy = sin(uYaw), cx = cos(uPitch), sx = sin(uPitch);
  float sway = smoothstep(-1.1, -.2, p.y);
  vec3 q = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  q = vec3(q.x, q.y * cx - q.z * sx, q.y * sx + q.z * cx);
  p = mix(p, q, sway);
  float row = floor(aPos.y * 26.);
  float slice = step(.93, hash(row + floor(uTime * 9.)));
  p.x += slice * uGlitch * (hash(row * 3. + floor(uTime * 22.)) - .5) * .16;
  float persp = 1. / (2.9 - p.z);
  gl_Position = vec4(p.x * persp * 1.72 * uZoom / uAspect, (p.y + .06 - uShift) * persp * 1.72 * uZoom, 0., 1.);
  gl_PointSize = max(uDpr, uDpr * (uHeight / 720.) * (aKind > .5 && aKind < 1.5 ? 2.05 : 2.15) * persp * 2.6 * mix(1., uZoom, .6) * (.8 + .5 * min(aLight, 1.)));
  // In small views, draw only a share of the points (never the eyes), so the
  // light they add up to stays the same as in the large view.
  if (aKind < .5 || aKind > 1.5) { if (hash(aPos.x * 157.3 + aPos.y * 311.7 + aPos.z * 71.1) > uDensity) gl_PointSize = 0.; }
  vLight = aLight; vKind = aKind; vY = aPos.y; vDepth = p.z;
}`;
const FRAG = `
precision highp float;
uniform float uTime, uBlink, uSpeak;
uniform float uExposure;
varying float vLight; varying float vKind; varying float vY; varying float vDepth;
void main(){
  vec2 c = gl_PointCoord - .5;
  float d = smoothstep(.5, .18, length(c));
  vec3 cool = vec3(.36, .86, 1.), warm = vec3(1., .36, .66);
  vec3 col = mix(warm, cool, smoothstep(-.9, .75, vY));
  if (vKind > 1.5 && vKind < 2.5) col = mix(col, warm, .55);
  // Green irises; the catchlight stays white.
  // Natural green irises: warm hazel round the pupil, soft moss green, a darker
  // green rim. The catchlight stays white.
  if (vKind > .5 && vKind < 1.5) {
    float ring = clamp((vKind - 1.) / .4, 0., 1.);
    col = mix(vec3(.6, .53, .34), vec3(.4, .56, .37), smoothstep(.3, .62, ring));
    col = mix(col, vec3(.2, .3, .22), smoothstep(.84, 1., ring));
    if (vLight > 1.2) col = vec3(1.);
  }
  float lines = .88 + .12 * sin(vY * 190. - uTime * 3.);
  float sweep = exp(-pow((vY - (1.3 - mod(uTime * .34, 3.2))) * 9., 2.));
  float flick = .93 + .07 * sin(uTime * 31.) * sin(uTime * 7.3);
  float a = vLight * d * lines * flick * (.95 + .3 * uSpeak) * (.3 + .7 * smoothstep(-.4, .3, vDepth));
  if (vKind > 1.5 && vKind < 2.5) a = vLight * d * lines * flick * mix(.35, 1.25, smoothstep(-.65, .1, vDepth));
  a += sweep * .22 * d * vLight;
  if (vKind > .5 && vKind < 1.5) a *= 1. - uBlink;
  a *= uExposure;
  gl_FragColor = vec4(col * a, a);
}`;

const compile = (gl: WebGLRenderingContext, type: number, src: string) => {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
};

interface HologramProps {
  /** True while she is talking: opens the mouth and brightens the light. */
  speaking?: boolean;
  /** Live loudness of her voice (0-1). When given, the mouth follows it instead of a generic talking rhythm. */
  getLevel?: () => number;
  /** Overall brightness, 1 = as designed. Lower keeps detail in the bright hair. */
  exposure?: number;
  /** "face" frames her head closely; "dock" shows head, hair and shoulders. */
  framing?: "bust" | "face" | "dock";
  className?: string;
  /** The cursor anywhere on screen (screen pixels), fed by the main process. When given, she looks at it instead of following only the pointer inside this window. */
  getLook?: () => { x: number; y: number } | null;
  /** Stop drawing entirely (her window is hidden). */
  paused?: boolean;
  /** Frame-rate cap, to keep her light when nothing much is happening. */
  fps?: number;
}

/** Ava, drawn as a live point cloud. Purely decorative for assistive tech. */
const Hologram = ({ speaking = false, getLevel, exposure = 1, framing = "bust", className = "", getLook, paused = false, fps = 60 }: HologramProps) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const speakingRef = useRef(speaking);
  const levelRef = useRef(getLevel);
  levelRef.current = getLevel;
  const exposureRef = useRef(exposure);
  exposureRef.current = exposure;
  const lookRef = useRef(getLook);
  lookRef.current = getLook;
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  const pausedRef = useRef(paused);
  const kickRef = useRef<() => void>(() => {});
  const reduce = useReducedMotion();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);
  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) kickRef.current();
  }, [paused]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) {
      setFailed(true);
      return;
    }
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Hologram shader:", gl.getProgramInfoLog(program));
      setFailed(true);
      return;
    }
    gl.useProgram(program);

    const data = buildHologram();
    const count = data.length / 5;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const attr = (name: string, size: number, offset: number) => {
      const loc = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 20, offset);
    };
    attr("aPos", 3, 0);
    attr("aLight", 1, 12);
    attr("aKind", 1, 16);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const u = (n: string) => gl.getUniformLocation(program, n);
    const U = {
      time: u("uTime"), yaw: u("uYaw"), pitch: u("uPitch"), speak: u("uSpeak"), blink: u("uBlink"),
      aspect: u("uAspect"), dpr: u("uDpr"), glitch: u("uGlitch"), height: u("uHeight"), zoom: u("uZoom"), shift: u("uShift"), density: u("uDensity"), exposure: u("uExposure"),
    };

    // Small views render at a higher internal resolution so they stay crisp.
    const dpr = Math.min((window.devicePixelRatio || 1) * (canvas.clientHeight < 360 ? 1.6 : 1), 3);
    const resize = () => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    let tx = 0, ty = 0.07, yaw = -0.28, pitch = 0.07, speak = 0, raf = 0, visible = true, running = false, last = 0;
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const draw = (ms: number) => {
      running = false;
      if (pausedRef.current || !visible) return;
      if (!reduce) {
        running = true;
        raf = requestAnimationFrame(draw);
        // Frame cap: skip this frame if the last one was drawn too recently.
        if (last && ms - last < 1000 / fpsRef.current - 2) return;
      }
      const dt = last ? Math.min(0.1, (ms - last) / 1000) : 1 / 60;
      last = ms;
      const t = ms / 1000;
      const look = lookRef.current?.();
      if (look) {
        // She looks at the cursor wherever it is on screen, measured from her face.
        const r = canvas.getBoundingClientRect();
        const dx = look.x - (window.screenX + r.left + r.width / 2);
        const dy = look.y - (window.screenY + r.top + r.height * 0.4);
        tx = clamp((dx / 1000) * 1.1, 0.6);
        ty = 0.07 + clamp((dy / 1000) * 0.5, 0.2);
      }
      // Same easing at any frame rate.
      const ease = 1 - Math.pow(0.95, dt * 60);
      yaw += (tx - yaw) * ease;
      pitch += (ty - pitch) * ease;
      const level = levelRef.current?.();
      const talk = !speakingRef.current
        ? 0
        : level !== undefined && level >= 0
          ? Math.min(1, level * 3.2)
          : 0.35 + 0.65 * Math.abs(Math.sin(t * 11) * Math.sin(t * 6.1 + 1));
      speak += (talk - speak) * (1 - Math.pow(0.7, dt * 60));
      const blinkPhase = t % 4.3;
      const blink = reduce ? 0 : blinkPhase < 0.16 ? Math.sin((blinkPhase / 0.16) * Math.PI) : 0;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(U.time, t);
      gl.uniform1f(U.yaw, yaw + (reduce ? 0 : Math.sin(t * 0.6) * 0.06));
      gl.uniform1f(U.pitch, pitch + (reduce ? 0 : Math.sin(t * 0.45) * 0.025));
      gl.uniform1f(U.speak, reduce ? 0 : speak);
      gl.uniform1f(U.blink, blink);
      gl.uniform1f(U.aspect, canvas.width / canvas.height);
      gl.uniform1f(U.dpr, dpr);
      gl.uniform1f(U.height, canvas.clientHeight);
      gl.uniform1f(U.zoom, framing === "face" ? 1.75 : framing === "dock" ? 1.28 : 1);
      gl.uniform1f(U.shift, framing === "face" ? 0.22 : framing === "dock" ? 0.12 : 0);
      // How big she is on screen, relative to the full hero view.
      const zoom = framing === "face" ? 1.75 : framing === "dock" ? 1.28 : 1;
      const scale = (canvas.clientHeight * zoom) / 760;
      // Every point is always drawn; in small views each one is dimmer instead,
      // so the light adds up to the same as the large view without losing detail.
      gl.uniform1f(U.density, 1);
      gl.uniform1f(U.exposure, Math.min(1, Math.max(0.42, scale * 1.35)) * exposureRef.current);
      gl.uniform1f(U.glitch, !reduce && t % 6.5 < 0.28 ? 1 : 0);
      gl.drawArrays(gl.POINTS, 0, count);
    };
    const kick = () => {
      if (running || pausedRef.current || !visible) return;
      running = true;
      raf = requestAnimationFrame(draw);
    };
    kickRef.current = kick;

    resize();
    yaw = tx = -0.28;
    kick();

    const ro = new ResizeObserver(() => {
      resize();
      if (reduce) kick();
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      const was = visible;
      visible = entry.isIntersecting;
      if (visible && !was) kick();
    });
    io.observe(canvas);
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      tx = Math.max(-0.6, Math.min(0.6, ((e.clientX - (r.left + r.width / 2)) / window.innerWidth) * 1.1));
      ty = 0.07 + Math.max(-0.2, Math.min(0.2, ((e.clientY - (r.top + r.height * 0.4)) / window.innerHeight) * 0.4));
    };
    // With a screen-wide cursor feed, the window's own pointer events would fight it.
    if (!reduce && !lookRef.current) window.addEventListener("pointermove", onMove, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      running = false;
      kickRef.current = () => {};
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [reduce, framing]);

  if (failed) return null;
  return <canvas ref={ref} aria-hidden className={className} />;
};

export default Hologram;
