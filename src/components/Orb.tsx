import { useStore } from "@nanostores/react";
import gsap from "gsap";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Presence } from "../chat/chatMachine";
import { $reducedMotion } from "../stores/motion";
import { $voiceLevel } from "../stores/voice";

/** Per-state look: wobble amount, speed, and two colors. */
const LOOK: Record<Presence, { amp: number; speed: number; a: string; b: string }> = {
  idle: { amp: 0.06, speed: 0.35, a: "#f4c7a1", b: "#e07a5f" },
  listening: { amp: 0.12, speed: 1.2, a: "#a8dadc", b: "#2a9d8f" },
  thinking: { amp: 0.1, speed: 2.2, a: "#cdb4db", b: "#7b5ea7" },
  responding: { amp: 0.14, speed: 1.0, a: "#ffd6a5", b: "#f28f3b" },
  reconnecting: { amp: 0.05, speed: 3.0, a: "#e9ecef", b: "#adb5bd" },
  offline: { amp: 0.02, speed: 0.2, a: "#e9ecef", b: "#868e96" },
  failed: { amp: 0.04, speed: 0.4, a: "#ffccd5", b: "#c9184a" },
};

const vertex = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  varying vec3 vNormal;
  varying float vWave;
  void main() {
    vec3 p = position;
    float w = sin(p.x * 4.0 + uTime) * sin(p.y * 3.0 + uTime * 1.3) * sin(p.z * 5.0 + uTime * 0.7);
    vWave = w;
    p += normal * w * uAmp;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec3 vNormal;
  varying float vWave;
  void main() {
    float fresnel = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 2.0);
    vec3 color = mix(uColorA, uColorB, clamp(fresnel + vWave * 0.5, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0);
  }
`;

function canUseWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function Orb({ presence, size = 112 }: { presence: Presence; size?: number }) {
  const reduced = useStore($reducedMotion);
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setLook: (p: Presence, animate: boolean) => void } | null>(null);
  const [webgl] = useState(canUseWebGL);

  useEffect(() => {
    if (!webgl || !host.current) return;
    const el = host.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(size, size);
    el.appendChild(renderer.domElement);
    renderer.domElement.setAttribute("data-testid", "orb-canvas");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10);
    camera.position.z = 3.6;
    const uniforms = {
      uTime: { value: 0 },
      uAmp: { value: LOOK[presence].amp },
      uColorA: { value: new THREE.Color(LOOK[presence].a) },
      uColorB: { value: new THREE.Color(LOOK[presence].b) },
    };
    const mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 48),
      new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment }),
    );
    scene.add(mesh);

    const state = { speed: LOOK[presence].speed, baseAmp: LOOK[presence].amp, running: false, animating: false };
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      uniforms.uTime.value += dt * state.speed;
      uniforms.uAmp.value = state.baseAmp + $voiceLevel.get() * 0.18;
      mesh.rotation.y += dt * 0.15;
      renderer.render(scene, camera);
      if (state.running) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (state.running) return;
      state.running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      state.running = false;
      cancelAnimationFrame(raf);
    };

    api.current = {
      setLook(p, animate) {
        const look = LOOK[p];
        const a = new THREE.Color(look.a);
        const b = new THREE.Color(look.b);
        gsap.killTweensOf([state, uniforms.uColorA.value, uniforms.uColorB.value]);
        state.animating = animate;
        if (animate) {
          gsap.to(state, { speed: look.speed, baseAmp: look.amp, duration: 0.6, ease: "power2.out" });
          gsap.to(uniforms.uColorA.value, { r: a.r, g: a.g, b: a.b, duration: 0.6 });
          gsap.to(uniforms.uColorB.value, { r: b.r, g: b.g, b: b.b, duration: 0.6 });
          start();
        } else {
          // Reduced motion: no loop, no wobble. One still frame per state.
          stop();
          state.speed = 0;
          state.baseAmp = 0;
          uniforms.uColorA.value.copy(a);
          uniforms.uColorB.value.copy(b);
          uniforms.uAmp.value = 0;
          renderer.render(scene, camera);
        }
      },
    };

    const onVisibility = () => (document.hidden ? stop() : state.animating && start());
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
      gsap.killTweensOf([state, uniforms.uColorA.value, uniforms.uColorB.value]);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
    // The renderer is created once per size; presence changes go through setLook.
  }, [webgl, size]);

  useEffect(() => {
    api.current?.setLook(presence, !reduced);
  }, [presence, reduced]);

  const look = LOOK[presence];
  return (
    <div
      ref={host}
      aria-hidden="true"
      data-presence={presence}
      data-motion={reduced ? "reduced" : "full"}
      className="orb shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        // Fallback when WebGL is missing; covered by the canvas otherwise.
        background: webgl ? undefined : `radial-gradient(circle at 35% 30%, ${look.a}, ${look.b})`,
      }}
    />
  );
}
