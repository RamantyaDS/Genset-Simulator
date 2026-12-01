import { CameraControls, Environment, Lightformer } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, N8AO, SMAA } from '@react-three/postprocessing';
import { useEffect, useRef } from 'react';
import type * as THREE from 'three';
import { showAlarms } from '../dse';
import { playEvent, updateSound } from '../sound';
import { advance, onSimEvent, sim, useUI } from '../store';
import { controls, goTo } from './camera';
import { Canopy, CANOPY, SILENT_STACK } from './Canopy';
import { PANEL_POS } from './ControlPanel';
import { Flows } from './Flows';
import { FocusHighlight } from './FocusHighlight';
import { FuelSystem } from './FuelSystem';
import { Director, SkyLight, Weather } from './Weather';
import { ThermalView } from './Thermal';
import { Details, GensetRoom, ROOM_STACK } from './Dressing';
import { ModParts, STRAIGHT_TOP } from './ModParts';
import { loadFrac } from '../sim/genset';
import { MAX_DPR } from './Adaptive';
import { CylinderCutaway } from './Cylinder';
import { HeatHaze, type HazeSources } from './HeatHaze';
import { Genset } from './Genset';
import { LoadBank } from './LoadBank';
import { Site } from './Site';
import { Smoke } from './Smoke';
import { TourHighlight } from './TourHighlight';

const SILENT_SHIFT = -1.5; // where the set sits inside the container

/** Runs the simulation, the sound and the UI refresh from the render loop. */
function Driver() {
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    const off = onSimEvent((e) => {
      playEvent(e);
      if (e === 'alarm') showAlarms(sim);
    });
    return off;
  }, []);
  useFrame((_, dt) => {
    advance(dt);
    const { view, xray } = useUI.getState();
    updateSound(camera.position.length(), view === 'silent' && !xray);
  });
  useEffect(() => {
    const id = setInterval(() => useUI.getState().bump(), 150);
    return () => clearInterval(id);
  }, []);
  return null;
}

function Intro() {
  useEffect(() => {
    controls.current?.setLookAt(18, 10, 20, 0, 1, 0, false);
    const id = setTimeout(() => goTo('genset'), 200);
    return () => clearTimeout(id);
  }, []);
  return null;
}

/**
 * The site, the genset and its effects, without fog, lights or post effects. The Traknus World mounts this as one zone
 * (the office building's standby set); `drive` is false there while the player walks around: the orbit camera, the
 * cinematic director and the framing of the intro only run while the player operates the set.
 */
export function ZoneContent({ drive = true }: { drive?: boolean }) {
  const setGroup = useRef<THREE.Group>(null);
  const view = useUI((s) => s.view);
  const silent = view === 'silent';
  const shift: [number, number, number] = silent ? [SILENT_SHIFT, CANOPY.base, 0] : [0, 0, 0];
  const room = useUI((s) => s.room) && !silent;
  const stack: [number, number, number] = silent ? SILENT_STACK : room ? ROOM_STACK : [0.74, 2.62, 0];
  // a fitted straight-pipe build: the smoke leaves from the tops of its two pipes (not in the canopy or the room)
  const straightOut = () => !silent && !room && !!sim.mod?.build.straight;
  const panelWorld: [number, number, number] = [PANEL_POS[0] + shift[0], PANEL_POS[1] + shift[1], PANEL_POS[2]];
  return (
    <>
      <Site panelAt={panelWorld} />
      <group position={shift} ref={setGroup}>
        <Genset />
        <ModParts
          root={setGroup}
          build={() => sim.mod?.build ?? null}
          boost={() => (sim.firing ? (sim.rpm / 1500) * (0.4 + 2.2 * Math.min(1.1, loadFrac(sim))) : 0)}
          outside={!silent}
          straightOk={!silent && !room}
        />
        <Details />
        <Flows />
        <TourHighlight />
      </group>
      {silent && <Canopy />}
      <LoadBank at={[panelWorld[0] + (silent ? 4.2 : 2.6), 0, 2.6]} panelAt={silent ? [panelWorld[0], 0.3, 1.3] : panelWorld} />
      <FocusHighlight />
      <GensetRoom />
      <ThermalView />
      <CylinderCutaway />
      <Weather />
      <FuelSystem />
      <Smoke
        key={`${view}${room}`}
        at={() => (straightOut() ? [0.74, STRAIGHT_TOP, Math.random() < 0.5 ? 0.3 : -0.3] : stack)}
      />

      {drive && <Director />}
      {drive && (
        <>
          <CameraControls ref={controls} makeDefault minDistance={1.5} maxDistance={80} maxPolarAngle={Math.PI * 0.48} smoothTime={0.7} />
          <Intro />
        </>
      )}
      <Driver />
    </>
  );
}

// Edges are smoothed by SMAA at the end of the effect chain. The composer's default 8× multisampling looked the same
// but cost more than everything else together on integrated GPUs (24 fps instead of 60 at 1.5× resolution), and the
// canvas's own antialiasing is never seen behind the composer.
export function Experience() {
  const hemi = useRef<THREE.HemisphereLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const view = useUI((s) => s.view);
  const silent = view === 'silent';
  const room = useUI((s) => s.room) && !silent;
  const hq = useUI((s) => s.hq);
  const stack: [number, number, number] = silent ? SILENT_STACK : room ? ROOM_STACK : [0.74, 2.62, 0];
  // hot air: exhaust rises and drifts downwind; radiator air blows out of the radiator face (or the canopy's louvred end)
  const haze: HazeSources = {
    exhaust: { from: stack, to: [stack[0] + 0.9, stack[1] + 3.2, stack[2]], width: 0.45 },
    radiator: silent
      ? { from: [-6.15, 1.6, 0], to: [-7.6, 2.6, 0], width: 1.1 }
      : { from: [-2.9, 1.4, 0], to: [-4.3, 2.3, 0], width: 0.95 },
  };
  return (
    <Canvas shadows gl={{ antialias: false }} dpr={[1, MAX_DPR]} onPointerMissed={() => useUI.getState().set({ focus: null })} camera={{ position: [18, 10, 20], fov: 40, near: 0.1, far: 200 }}>
      <fog attach="fog" args={["#1b2532", 40, 150]} />
      <hemisphereLight ref={hemi} args={['#9fb6d6', '#2a2620', 0.5]} />
      <directionalLight
        ref={sun}
        position={[12, 16, 10]}
        intensity={1.6}
        color="#ffe2c0"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
        shadow-bias={-0.0004}
      />
      <spotLight position={[-6, 9, 7]} angle={0.5} penumbra={0.7} intensity={180} color="#fff4e0" />
      <Environment resolution={256} environmentIntensity={0.55}>
        <Lightformer form="rect" intensity={2} position={[0, 8, -10]} scale={[20, 6, 1]} color="#b9cdf0" />
        <Lightformer form="rect" intensity={1.4} position={[-10, 4, 4]} rotation-y={Math.PI / 2} scale={[10, 4, 1]} color="#ffd9a8" />
        <Lightformer form="circle" intensity={3} position={[6, 9, 6]} scale={3} />
      </Environment>

      <SkyLight hemi={hemi} sun={sun} />
      <ZoneContent />
      <EffectComposer multisampling={0}>
        {hq ? <N8AO aoRadius={1.2} intensity={2.2} distanceFalloff={0.6} halfRes quality="performance" aoSamples={10} denoiseSamples={4} /> : <></>}
        <HeatHaze sources={haze} />
        <Bloom mipmapBlur luminanceThreshold={1} intensity={0.8} />
        <SMAA />
      </EffectComposer>
    </Canvas>
  );
}
