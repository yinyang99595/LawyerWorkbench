import { type CSSProperties, type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { useOptionalTheme, type EffectiveTheme, type TitleMaterial } from '../theme/theme-state';

interface LiquidMetalTitleProps {
  text: string;
  /** page：首页“工作台”标题，优先占用唯一活动渲染槽；brand：侧栏品牌字标。 */
  variant: 'brand' | 'page';
  className?: string;
}

interface MetalInstance {
  id: string;
  priority: number;
  visible: boolean;
  activate(): void;
  deactivate(): void;
}

const instances = new Map<string, MetalInstance>();
let activeInstanceId: string | null = null;

/** 同一时刻只允许一个标题 Canvas 常驻渲染：首页标题优先于侧栏字标，其余退回静态金属渐变。 */
function refreshActiveInstance(): void {
  let best: MetalInstance | null = null;
  for (const instance of instances.values()) {
    if (!instance.visible) continue;
    if (!best || instance.priority > best.priority) best = instance;
  }
  if ((best?.id ?? null) === activeInstanceId) return;
  if (activeInstanceId) instances.get(activeInstanceId)?.deactivate();
  activeInstanceId = best?.id ?? null;
  best?.activate();
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  const media = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return Boolean(media) || document.documentElement.classList.contains('reduced-motion');
}

const VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_mask;
uniform float u_time;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;
uniform vec3 u_c4;
void main() {
  vec4 mask = texture2D(u_mask, vec2(v_uv.x, 1.0 - v_uv.y));
  float band = sin((v_uv.x * 2.1 + v_uv.y * 1.15) * 6.28318 + u_time * 0.85) * 0.5 + 0.5;
  float ripple = sin((v_uv.x * 4.3 - v_uv.y * 1.9) * 6.28318 - u_time * 0.5 + 1.7) * 0.5 + 0.5;
  vec3 color = mix(u_c1, u_c2, smoothstep(0.12, 0.88, band));
  color = mix(color, u_c3, smoothstep(0.52, 0.96, ripple) * 0.72);
  float spec = pow(max(0.0, band * 0.62 + ripple * 0.52 - 0.56), 6.0);
  color = mix(color, u_c4, clamp(spec, 0.0, 1.0));
  gl_FragColor = vec4(color, mask.a);
}
`;

function parseColor(value: string): [number, number, number] {
  const hex = value.trim().replace('#', '');
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return [0, 1, 2].map((index) => parseInt(hex[index] + hex[index], 16) / 255) as [number, number, number];
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
  }
  return [0.7, 0.75, 0.8];
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

interface MetalRuntime {
  dispose(): void;
  resize(): void;
  render(now: number): void;
}

function createMetalRuntime(
  canvas: HTMLCanvasElement,
  textCanvas: HTMLCanvasElement,
  host: HTMLElement,
  textElement: HTMLElement,
  getText: () => string
): MetalRuntime | null {
  if (typeof WebGLRenderingContext === 'undefined') return null;
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: true });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  const uniformTime = gl.getUniformLocation(program, 'u_time');
  const uniformMask = gl.getUniformLocation(program, 'u_mask');
  const colorUniforms = ['u_c1', 'u_c2', 'u_c3', 'u_c4'].map((name) => gl!.getUniformLocation(program, name));
  gl.uniform1i(uniformMask, 0);

  const drawTextMask = (): void => {
    const style = getComputedStyle(textElement);
    const width = Math.max(1, Math.round(host.clientWidth));
    const height = Math.max(1, Math.round(host.clientHeight));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    textCanvas.width = Math.round(width * dpr);
    textCanvas.height = Math.round(height * dpr);
    canvas.width = textCanvas.width;
    canvas.height = textCanvas.height;
    const context = textCanvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, textCanvas.width, textCanvas.height);
    const size = parseFloat(style.fontSize) || 16;
    const weight = style.fontWeight || '600';
    const family = style.fontFamily || 'sans-serif';
    context.font = `${weight} ${size * dpr}px ${family}`;
    context.fillStyle = '#ffffff';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const letterSpacing = parseFloat(style.letterSpacing);
    if ('letterSpacing' in context && Number.isFinite(letterSpacing)) {
      (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacing * dpr}px`;
    }
    context.fillText(getText(), textCanvas.width / 2, textCanvas.height * 0.54);
  };

  const uploadMask = (): void => {
    drawTextMask();
    gl!.activeTexture(gl!.TEXTURE0);
    gl!.bindTexture(gl!.TEXTURE_2D, texture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, textCanvas);
    const computed = getComputedStyle(host);
    const colors = ['--metal-c1', '--metal-c2', '--metal-c3', '--metal-c4'].map((name) => parseColor(computed.getPropertyValue(name) || '#888888'));
    colors.forEach((color, index) => gl!.uniform3f(colorUniforms[index], color[0], color[1], color[2]));
  };

  const resize = (): void => {
    if (!gl || !host.isConnected) return;
    const width = Math.max(1, Math.round(host.clientWidth * Math.min(2, Math.max(1, window.devicePixelRatio || 1))));
    const height = Math.max(1, Math.round(host.clientHeight * Math.min(2, Math.max(1, window.devicePixelRatio || 1))));
    if (canvas.width !== width || canvas.height !== height) uploadMask();
    gl.viewport(0, 0, canvas.width, canvas.height);
  };

  uploadMask();
  resize();

  return {
    resize,
    render(now: number) {
      if (!gl) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uniformTime, now / 1000);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      if (!gl) return;
      gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      gl = null;
    }
  };
}

/**
 * 液态金属标题：真实 DOM 文本始终存在（可被读屏与页内搜索），WebGL Canvas 只作为视觉层叠在文字位置。
 * - 材质：silver（默认）/ blue / amber / pearl / off，由外观设置即时切换并持久化；
 * - WebGL 不可用、减少动效或未占用唯一渲染槽时退回 tokens.css 的静态金属渐变；
 * - 离开视口、窗口隐藏、被更高优先级标题接管或卸载时暂停；
 * - 同一时刻整个应用最多只有一个活动 Canvas 渲染（首页标题优先，侧栏字标退回静态渐变）。
 */
export function LiquidMetalTitle({ text, variant, className }: LiquidMetalTitleProps): ReactElement {
  const theme = useOptionalTheme();
  const material: TitleMaterial = theme?.titleMaterial ?? 'silver';
  const effectiveTheme: EffectiveTheme = theme?.effectiveTheme ?? 'light';
  const instanceId = useId();
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => prefersReducedMotion());
  const hostRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textValueRef = useRef(text);
  textValueRef.current = text;

  // 系统“减少动效”或 html.reduced-motion 在运行期变化时立即停用 Canvas 并退回静态渐变。
  useEffect(() => {
    const update = () => setReducedMotion(prefersReducedMotion());
    const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    media?.addEventListener?.('change', update);
    const observer = typeof MutationObserver === 'function' && typeof document !== 'undefined'
      ? new MutationObserver(update)
      : null;
    if (observer) observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    update();
    return () => {
      media?.removeEventListener?.('change', update);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    const textElement = textRef.current;
    const canvas = canvasRef.current;
    if (!host || !textElement || !canvas) return undefined;
    if (material === 'off' || reducedMotion) {
      host.dataset.metalActive = 'false';
      return undefined;
    }

    let runtime: MetalRuntime | null = null;
    let frame = 0;
    let inView = true;
    let disposed = false;
    let activated = false;
    let startTime = 0;

    const stopLoop = (): void => {
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    const tick = (now: number): void => {
      if (!activated || disposed || document.hidden) {
        frame = 0;
        return;
      }
      if (!startTime) startTime = now;
      runtime?.render(now - startTime);
      frame = window.requestAnimationFrame(tick);
    };

    const instance: MetalInstance = {
      id: instanceId,
      priority: variant === 'page' ? 2 : 1,
      visible: false,
      activate() {
        if (disposed) return;
        if (!runtime) {
          if (!textCanvasRef.current) textCanvasRef.current = document.createElement('canvas');
          runtime = createMetalRuntime(canvas, textCanvasRef.current, host, textElement, () => textValueRef.current);
        }
        if (!runtime) return;
        activated = true;
        host.dataset.metalActive = 'true';
        canvas.addEventListener('webglcontextlost', onContextLost);
        if (!frame && !document.hidden) frame = window.requestAnimationFrame(tick);
      },
      deactivate() {
        activated = false;
        stopLoop();
        host.dataset.metalActive = 'false';
        canvas.removeEventListener('webglcontextlost', onContextLost);
      }
    };

    function onContextLost(event: Event): void {
      event.preventDefault();
      runtime?.dispose();
      runtime = null;
      instance.deactivate();
    }

    const syncVisibility = (): void => {
      if (disposed) return;
      const visible = inView && document.visibilityState !== 'hidden';
      if (instance.visible === visible) return;
      instance.visible = visible;
      if (!visible) instance.deactivate();
      refreshActiveInstance();
    };

    const onVisibility = () => {
      if (disposed) return;
      instance.visible = inView && document.visibilityState !== 'hidden';
      if (!instance.visible) instance.deactivate();
      refreshActiveInstance();
    };

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        inView = entry.isIntersecting;
        syncVisibility();
      }, { threshold: 0.01 });
      observer.observe(host);
    }

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        if (activated) runtime?.resize();
      });
      resizeObserver.observe(host);
    }

    const onResize = () => { if (activated) runtime?.resize(); };

    instances.set(instanceId, instance);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);
    if (document.fonts?.ready) void document.fonts.ready.then(() => { if (activated && !disposed) runtime?.resize(); }).catch(() => undefined);
    instance.visible = inView && document.visibilityState !== 'hidden';
    refreshActiveInstance();

    return () => {
      disposed = true;
      stopLoop();
      observer?.disconnect();
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      instances.delete(instanceId);
      if (activeInstanceId === instanceId) {
        activeInstanceId = null;
        runtime?.dispose();
        runtime = null;
        refreshActiveInstance();
      } else {
        runtime?.dispose();
        runtime = null;
      }
      host.dataset.metalActive = 'false';
    };
  }, [instanceId, material, effectiveTheme, variant, text, reducedMotion]);

  const style = { '--metal-title-id': instanceId } as CSSProperties;
  return <span
    ref={hostRef}
    className={`liquid-metal-title${variant === 'page' ? ' liquid-metal-page' : ' liquid-metal-brand'}${className ? ` ${className}` : ''}`}
    data-material={material}
    data-metal-variant={variant}
    data-metal-active="false"
    style={style}
  >
    <span ref={textRef} className="liquid-metal-text">{text}</span>
    <canvas ref={canvasRef} className="liquid-metal-canvas" aria-hidden="true" />
  </span>;
}
