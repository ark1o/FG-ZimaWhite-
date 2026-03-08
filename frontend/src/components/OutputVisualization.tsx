"use client";

type Props = {
  activations: number[] | undefined;
};

const SHAPE_CONFIGS = [
  { rotX: 0, rotY: 0, rotZ: 0 },
  { rotX: 25, rotY: 35, rotZ: 10 },
  { rotX: -20, rotY: -25, rotZ: 5 },
  { rotX: 40, rotY: 15, rotZ: -15 },
  { rotX: -15, rotY: 45, rotZ: 20 },
  { rotX: 30, rotY: -40, rotZ: -10 },
  { rotX: -35, rotY: 20, rotZ: 15 },
  { rotX: 15, rotY: -15, rotZ: -25 },
  { rotX: -10, rotY: 50, rotZ: 5 },
  { rotX: 45, rotY: -30, rotZ: 30 },
];

const SIZE = 24;
const CENTER = SIZE / 2;
const RADIUS = 9;

function rotate3D(
  x: number,
  y: number,
  z: number,
  rotX: number,
  rotY: number,
  rotZ: number
) {
  const rx = (rotX * Math.PI) / 180;
  const ry = (rotY * Math.PI) / 180;
  const rz = (rotZ * Math.PI) / 180;

  let y1 = y * Math.cos(rx) - z * Math.sin(rx);
  let z1 = y * Math.sin(rx) + z * Math.cos(rx);

  let x2 = x * Math.cos(ry) + z1 * Math.sin(ry);
  let z2 = -x * Math.sin(ry) + z1 * Math.cos(ry);

  let x3 = x2 * Math.cos(rz) - y1 * Math.sin(rz);
  let y3 = x2 * Math.sin(rz) + y1 * Math.cos(rz);

  return { x: x3, y: y3, z: z2 };
}

function project(point: { x: number; y: number; z: number }) {
  const scale = 1 / (1 + point.z * 0.05);
  return {
    x: CENTER + point.x * scale,
    y: CENTER + point.y * scale,
    z: point.z,
  };
}

const VERTICES_3D = [
  { x: 0, y: -RADIUS, z: 0 },
  { x: RADIUS, y: 0, z: 0 },
  { x: 0, y: 0, z: RADIUS },
  { x: -RADIUS, y: 0, z: 0 },
  { x: 0, y: 0, z: -RADIUS },
  { x: 0, y: RADIUS, z: 0 },
];

const EDGES = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [5, 1],
  [5, 2],
  [5, 3],
  [5, 4],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 1],
];

export function OutputVisualization({ activations }: Props) {
  const values = activations ?? Array(10).fill(0.1);

  return (
    <div className="flex items-center justify-between w-full py-2">
      {values.map((activation, i) => {
        const intensity = Math.max(0, Math.min(1, activation));
        const config = SHAPE_CONFIGS[i];

        const opacity = 0.15 + intensity * 0.85;
        const glowStrength = intensity * 14;
        const strokeWidth = 0.5 + intensity * 1.0;

        const vertices2D = VERTICES_3D.map((v) => {
          const rotated = rotate3D(
            v.x,
            v.y,
            v.z,
            config.rotX,
            config.rotY,
            config.rotZ
          );
          return project(rotated);
        });

        const edgesWithDepth = EDGES.map(([a, b]) => {
          const avgZ = (vertices2D[a].z + vertices2D[b].z) / 2;
          return { a, b, avgZ, isFront: avgZ > 0 };
        });

        edgesWithDepth.sort((e1, e2) => e1.avgZ - e2.avgZ);

        return (
          <div key={i} className="flex flex-col items-center gap-1">
            <svg
              width={SIZE}
              height={SIZE}
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              className="transition-all duration-150"
              style={{
                filter: `drop-shadow(0 0 ${glowStrength}px rgba(255, 255, 255, ${
                  intensity * 0.9
                }))`,
              }}
            >
              {edgesWithDepth.map(({ a, b, isFront }, idx) => {
                const p1 = vertices2D[a];
                const p2 = vertices2D[b];
                return (
                  <line
                    key={idx}
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={`rgba(255, 255, 255, ${
                      isFront ? opacity : opacity * 0.35
                    })`}
                    strokeWidth={isFront ? strokeWidth : strokeWidth * 0.6}
                    strokeDasharray={isFront ? "none" : "1.5,1.5"}
                  />
                );
              })}

              {vertices2D.map((v, idx) => (
                <circle
                  key={`v-${idx}`}
                  cx={v.x}
                  cy={v.y}
                  r={strokeWidth * 0.4}
                  fill={`rgba(255, 255, 255, ${
                    v.z > 0 ? opacity : opacity * 0.4
                  })`}
                />
              ))}
            </svg>
            <span
              className="text-[10px] font-mono transition-all duration-150"
              style={{
                color: `rgba(255, 255, 255, ${0.3 + intensity * 0.7})`,
                textShadow:
                  intensity > 0.5
                    ? `0 0 ${glowStrength / 2}px rgba(255, 255, 255, ${
                        intensity * 0.5
                      })`
                    : "none",
              }}
            >
              {i}
            </span>
          </div>
        );
      })}
    </div>
  );
}
