"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import * as THREE from "three";

type LayerActivations = number[];

type Props = {
  layers?: {
    input?: LayerActivations;
    hidden1?: LayerActivations;
    hidden2?: LayerActivations;
    output?: LayerActivations;
  };
  hiddenBloom?: number; // 0-1, bloom for hidden layers (pad/lead)
  outputBloom?: number; // 0-1, bloom for output layer (arp)
};

type NeuronGroup = THREE.Group & {
  userData: {
    fillMesh: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
    edgeMesh: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
    glowSprite: THREE.Sprite | null;
    baseSize: number;
  };
};

type Connection = {
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  sourceLayer: number;
  sourceIdx: number;
  targetLayer: number;
  targetIdx: number;
};

const OUTPUT_COLORS = [
  new THREE.Color(0x53ff4b), // green
  new THREE.Color(0x59eafd), // cyan
  new THREE.Color(0xf30472), // pink
  new THREE.Color(0xf97020),
];

const WHITE = new THREE.Color(0xffffff);
const tempColor = new THREE.Color();
const boostedColor = new THREE.Color();

function getIntermediateColor(value: number): THREE.Color {
  const brightness = 0.3 + value * 0.7;
  tempColor.copy(WHITE).multiplyScalar(brightness);
  return tempColor;
}

function getOutputColor(digitIndex: number): THREE.Color {
  return OUTPUT_COLORS[digitIndex % OUTPUT_COLORS.length];
}

export function NeuralNetwork3D({
  layers,
  hiddenBloom = 0,
  outputBloom = 0,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const layerRefs = useRef<NeuronGroup[][]>([]);
  const connectionRefs = useRef<Connection[]>([]);
  const animationRef = useRef<number | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / container.clientHeight,
      0.1,
      1000
    );
    camera.position.set(0, 0, 115);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    createNeuralNetwork(scene, layerRefs, connectionRefs);

    const animate = () => {
      animationRef.current = requestAnimationFrame(animate);
      scene.rotation.y += 0.002;
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      if (!cameraRef.current || !rendererRef.current || !containerRef.current) {
        return;
      }
      const { clientWidth, clientHeight } = containerRef.current;
      cameraRef.current.aspect = clientWidth / clientHeight;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(clientWidth, clientHeight);
    };

    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);

      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry?.dispose();
          if (object.material instanceof THREE.Material) {
            object.material.dispose();
          }
        }
        if (
          object instanceof THREE.LineSegments ||
          object instanceof THREE.Line
        ) {
          object.geometry?.dispose();
          if (object.material instanceof THREE.Material) {
            object.material.dispose();
          }
        }
        if (object instanceof THREE.Sprite) {
          if (object.material instanceof THREE.SpriteMaterial) {
            object.material.map?.dispose();
            object.material.dispose();
          }
        }
      });

      if (rendererRef.current) {
        rendererRef.current.dispose();
        rendererRef.current.forceContextLoss();
      }
      if (container && renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      layerRefs.current = [];
      connectionRefs.current = [];
    };
  }, []);

  useEffect(() => {
    if (!layers || !layerRefs.current.length) return;
    const { input = [], hidden1 = [], hidden2 = [], output = [] } = layers;
    const layerActivations = [
      normalize(input),
      normalize(hidden1),
      normalize(hidden2),
      normalize(output),
    ];

    layerActivations.forEach((activation, layerIndex) => {
      const neurons = layerRefs.current[layerIndex];
      if (!neurons) return;
      const isOutputLayer = layerIndex === 3;
      const isInputLayer = layerIndex === 0;
      const bloomModulation = isOutputLayer ? outputBloom : hiddenBloom;

      activation.forEach((value, idx) => {
        const neuron = neurons[idx];
        if (!neuron?.userData?.fillMesh?.material) return;

        if (isOutputLayer) {
          const baseColor = getOutputColor(idx);
          const intensity = 0.4 + value * 1.6;
          boostedColor.copy(baseColor).multiplyScalar(intensity);
        } else {
          const color = getIntermediateColor(value);
          const intensity = 1 + value * 0.5;
          boostedColor.copy(color).multiplyScalar(intensity);
        }

        const fillMat = neuron.userData.fillMesh.material;
        fillMat.opacity = value * 0.9;
        fillMat.color.copy(boostedColor);

        const edgeMat = neuron.userData.edgeMesh.material;
        edgeMat.opacity = Math.max(0.4, value);
        edgeMat.color.copy(boostedColor);

        const glow = neuron.userData.glowSprite;
        if (glow && !isInputLayer) {
          const baseSize = neuron.userData.baseSize;
          const activationBloom = Math.pow(value, 1.5);

          if (bloomModulation > 0.01 && activationBloom > 0.01) {
            const bloomMultiplier = isOutputLayer ? 2.0 : 1.0;
            const glowScale =
              baseSize *
              (3 + activationBloom * 10 * (0.7 + bloomModulation * 0.6) * bloomMultiplier);
            glow.scale.set(glowScale, glowScale, 1);
            const glowOpacity =
              Math.min(1, activationBloom * 0.9 * (0.4 + bloomModulation * 0.6) * bloomMultiplier);
            (glow.material as THREE.SpriteMaterial).opacity = glowOpacity;
          } else {
            const staticMultiplier = isOutputLayer ? 2.0 : 1.0;
            const glowScale = baseSize * (2 + activationBloom * 5 * staticMultiplier);
            glow.scale.set(glowScale, glowScale, 1);
            const glowOpacity = Math.min(1, activationBloom * 0.4 * staticMultiplier);
            (glow.material as THREE.SpriteMaterial).opacity = glowOpacity;
          }
          (glow.material as THREE.SpriteMaterial).color.copy(boostedColor);
        }
      });
    });

    connectionRefs.current.forEach((conn) => {
      const sourceActivation =
        layerActivations[conn.sourceLayer]?.[conn.sourceIdx] ?? 0;
      const targetActivation =
        layerActivations[conn.targetLayer]?.[conn.targetIdx] ?? 0;
      const avgActivation = (sourceActivation + targetActivation) / 2;

      const isToOutput = conn.targetLayer === 3;
      if (isToOutput) {
        const baseColor = getOutputColor(conn.targetIdx);
        const intensity = 0.5 + avgActivation * 1.5;
        boostedColor.copy(baseColor).multiplyScalar(intensity);
      } else {
        const intensity = 0.3 + avgActivation * 0.7;
        boostedColor.copy(WHITE).multiplyScalar(intensity);
      }

      conn.line.material.opacity = Math.max(0.05, avgActivation * 0.7);
      conn.line.material.color.copy(boostedColor);
    });
  }, [layers, hiddenBloom, outputBloom]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full border border-white/5 bg-black"
    />
  );
}

function normalize(values: number[]): number[] {
  if (!values.length) return [];
  let max = 0;
  for (let i = 0; i < values.length; i++) {
    const abs = Math.abs(values[i]);
    if (abs > max) max = abs;
  }
  max = max || 1;
  const result = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    result[i] = Math.min(1, Math.abs(values[i]) / max);
  }
  return result;
}

function createGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
  gradient.addColorStop(0.1, "rgba(255, 255, 255, 0.8)");
  gradient.addColorStop(0.2, "rgba(255, 255, 255, 0.5)");
  gradient.addColorStop(0.4, "rgba(255, 255, 255, 0.2)");
  gradient.addColorStop(0.6, "rgba(255, 255, 255, 0.08)");
  gradient.addColorStop(0.8, "rgba(255, 255, 255, 0.02)");
  gradient.addColorStop(1, "rgba(255, 255, 255, 0)");

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(canvas);
  return texture;
}

let glowTexture: THREE.CanvasTexture | null = null;
function getGlowTexture(): THREE.CanvasTexture {
  if (!glowTexture) {
    glowTexture = createGlowTexture();
  }
  return glowTexture;
}

function createDigitLabel(digit: number): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 48px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(digit.toString(), 32, 32);

  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(2.25, 2.25, 1);

  return sprite;
}

function createNeuralNetwork(
  scene: THREE.Scene,
  layerRefs: MutableRefObject<NeuronGroup[][]>,
  connectionRefs: MutableRefObject<Connection[]>
) {
  const layers: NeuronGroup[][] = [];
  const connections: Connection[] = [];
  const layerSizes = [784, 128, 16, 10];
  const layerSpacing = 20;

  layerSizes.forEach((size, layerIdx) => {
    const neurons: NeuronGroup[] = [];
    const isOutputLayer = layerIdx === 3;

    const gridSize = isOutputLayer ? size : Math.ceil(Math.sqrt(size));
    const boxSize = layerIdx === 0 ? 0.9 : 3.0;
    const spacing = layerIdx === 0 ? 0.75 : 3.75;

    const sharedBoxGeometry = new THREE.BoxGeometry(boxSize, boxSize, boxSize);
    const sharedEdgesGeometry = new THREE.EdgesGeometry(sharedBoxGeometry);

    for (let i = 0; i < size; i++) {
      const rawRow = isOutputLayer ? 0 : Math.floor(i / gridSize);
      const row = layerIdx === 0 ? gridSize - 1 - rawRow : rawRow;
      const col = isOutputLayer ? i : i % gridSize;
      const colOffset = isOutputLayer ? size / 2 : gridSize / 2;
      const rowOffset = isOutputLayer ? 0 : gridSize / 2;

      const group = new THREE.Group() as NeuronGroup;

      const fillMaterial = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
      });
      const fillMesh = new THREE.Mesh(sharedBoxGeometry, fillMaterial);

      const edgeMaterial = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
      });
      const edgeMesh = new THREE.LineSegments(
        sharedEdgesGeometry,
        edgeMaterial
      );

      let glowSprite: THREE.Sprite | null = null;
      if (layerIdx !== 0) {
        const glowMaterial = new THREE.SpriteMaterial({
          map: getGlowTexture(),
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        glowSprite = new THREE.Sprite(glowMaterial);
        glowSprite.scale.set(boxSize * 2, boxSize * 2, 1);
        group.add(glowSprite);
      }

      group.add(fillMesh);
      group.add(edgeMesh);

      if (isOutputLayer) {
        const label = createDigitLabel(i);
        label.position.y = -boxSize * 1.2;
        group.add(label);
      }

      group.userData.fillMesh = fillMesh;
      group.userData.edgeMesh = edgeMesh;
      group.userData.glowSprite = glowSprite;
      group.userData.baseSize = boxSize;

      group.position.x =
        (col - colOffset) * spacing + (isOutputLayer ? spacing / 2 : 0);
      group.position.y = (row - rowOffset) * spacing;
      group.position.z = layerIdx * layerSpacing - 27;

      scene.add(group);
      neurons.push(group);
    }

    layers.push(neurons);
  });

  for (let l = 0; l < layers.length - 1; l++) {
    const currentLayer = layers[l];
    const nextLayer = layers[l + 1];
    const connectionSampleRate = l === 0 ? 0.001 : 0.04;

    currentLayer.forEach((neuron1, srcIdx) => {
      nextLayer.forEach((neuron2, tgtIdx) => {
        if (Math.random() < connectionSampleRate) {
          const points = [neuron1.position.clone(), neuron2.position.clone()];
          const geometry = new THREE.BufferGeometry().setFromPoints(points);
          const material = new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.05,
          });
          const line = new THREE.Line(geometry, material);
          scene.add(line);

          connections.push({
            line,
            sourceLayer: l,
            sourceIdx: srcIdx,
            targetLayer: l + 1,
            targetIdx: tgtIdx,
          });
        }
      });
    });
  }

  layerRefs.current = layers;
  connectionRefs.current = connections;
}
