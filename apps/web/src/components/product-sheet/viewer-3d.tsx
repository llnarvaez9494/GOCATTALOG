'use client';

import type { ProductDimensions } from '@gocattalog/domain';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { Group, Object3D } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Visor 3D (React Three Fiber). Con un modelo del fabricante (asset `3d_model`, glTF/GLB) lo
 * carga; si no hay modelo o no se puede leer, dibuja un volumen esquemático con las MEDIDAS
 * REALES del producto (en metros), para tener escala y forma aproximada. Se carga solo al
 * abrir el modal (import dinámico, sin SSR).
 */
export interface Viewer3DProps {
  modelUrl: string | null;
  dimensions: ProductDimensions | null;
  category: string;
  onModelError?: () => void;
}

const IN = 0.0254;

function Controls() {
  const { camera, gl } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    c.autoRotate = true;
    c.autoRotateSpeed = 1.2;
    controls.current = c;
    return () => {
      c.dispose();
    };
  }, [camera, gl]);
  useFrame(() => controls.current?.update());
  return null;
}

function Schematic({
  dimensions,
  category,
}: {
  dimensions: ProductDimensions | null;
  category: string;
}) {
  const w = (dimensions?.widthIn ?? 26) * IN;
  const d = (dimensions?.depthIn ?? 26) * IN;
  const h = (dimensions?.heightIn.max ?? 40) * IN;
  const seat = (dimensions?.seatHeightIn?.max ?? (h * 0.45) / IN) * IN;
  const material = <meshStandardMaterial color="#8a94a6" roughness={0.6} />;
  const isSeat = /seating|lounge/.test(category);
  if (isSeat) {
    return (
      <group position={[0, 0, 0]}>
        <mesh position={[0, seat, 0]} castShadow>
          <boxGeometry args={[w * 0.9, 0.06, d * 0.8]} />
          {material}
        </mesh>
        <mesh position={[0, (seat + h) / 2, -d * 0.38]} castShadow>
          <boxGeometry args={[w * 0.85, h - seat, 0.05]} />
          {material}
        </mesh>
        <mesh position={[0, seat / 2, 0]}>
          <cylinderGeometry args={[0.025, 0.025, seat, 16]} />
          {material}
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[w * 0.4, w * 0.4, 0.03, 5]} />
          {material}
        </mesh>
      </group>
    );
  }
  // Mesas, escritorios, almacenaje: cubierta + volumen.
  const isStorage = /storage/.test(category);
  return (
    <group>
      <mesh position={[0, h - 0.02, 0]} castShadow>
        <boxGeometry args={[w, 0.04, d]} />
        {material}
      </mesh>
      {isStorage ? (
        <mesh position={[0, (h - 0.04) / 2, 0]}>
          <boxGeometry args={[w * 0.98, h - 0.04, d * 0.98]} />
          {material}
        </mesh>
      ) : (
        [-1, 1].flatMap((sx) =>
          [-1, 1].map((sz) => (
            <mesh
              key={`${String(sx)}${String(sz)}`}
              position={[sx * (w / 2 - 0.04), (h - 0.04) / 2, sz * (d / 2 - 0.04)]}
            >
              <boxGeometry args={[0.04, h - 0.04, 0.04]} />
              {material}
            </mesh>
          )),
        )
      )}
    </group>
  );
}

function Model({ url, onError }: { url: string; onError: () => void }) {
  const [scene, setScene] = useState<Object3D | null>(null);
  const group = useRef<Group>(null);
  useEffect(() => {
    let alive = true;
    new GLTFLoader().load(
      url,
      (gltf) => {
        if (alive) setScene(gltf.scene);
      },
      undefined,
      () => {
        if (alive) onError();
      },
    );
    return () => {
      alive = false;
    };
  }, [url, onError]);
  return scene ? <primitive ref={group} object={scene} /> : null;
}

export default function Viewer3D({ modelUrl, dimensions, category, onModelError }: Viewer3DProps) {
  const [modelFailed, setModelFailed] = useState(false);
  const size = useMemo(() => {
    const h = (dimensions?.heightIn.max ?? 40) * IN;
    const w = (dimensions?.widthIn ?? 26) * IN;
    return Math.max(h, w);
  }, [dimensions]);
  const useModel = modelUrl !== null && !modelFailed;
  return (
    <Canvas
      shadows
      camera={{ position: [size * 1.6, size * 1.2, size * 1.9], fov: 40 }}
      data-testid="viewer-3d"
      className="!h-full !w-full"
    >
      <color attach="background" args={['#f4f5f7']} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 4, 3]} intensity={1.1} castShadow />
      <gridHelper args={[4, 16, '#c7ccd4', '#e2e5ea']} />
      <Suspense fallback={null}>
        {useModel ? (
          <Model
            url={modelUrl}
            onError={() => {
              setModelFailed(true);
              onModelError?.();
            }}
          />
        ) : (
          <Schematic dimensions={dimensions} category={category} />
        )}
      </Suspense>
      <Controls />
    </Canvas>
  );
}
