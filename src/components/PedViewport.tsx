import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { ClothItem, ComponentSlot, PedGender, SLOT_INFO } from '../types/cloth';
import { tauriInvoke } from '../lib/tauri';
import {
  RotateCcw,
  Minimize2,
  Layers,
  Eye,
  ExternalLink,
  Target,
  X,
  Compass,
  Palette,
  Loader2,
  AlertCircle,
  Shirt,
  Search,
  Check,
  Trash2,
  EyeOff,
} from 'lucide-react';

export interface LayeredSelection {
  itemId: string;
  textureIndex: number;
}

const SLOT_CODE_MAP: Record<string, string> = Object.fromEntries(
  SLOT_INFO.map((s) => [s.slot, s.code])
);
const SLOT_NAME_MAP: Record<string, string> = Object.fromEntries(
  SLOT_INFO.map((s) => [s.slot, s.name])
);

interface PedViewportProps {
  selectedItem: ClothItem | null;
  selectedTextureIndex?: number;
  selectedGender: PedGender;
  onGenderChange?: (gender: PedGender) => void;
  isPoppedOut: boolean;
  isNativeWindow?: boolean;
  onTogglePopOut: () => void;
  onClose?: () => void;
  /** PNG data URL painted onto the clothing mesh instead of its own texture (3D preview file). */
  clothingTextureOverride?: string | null;
  /** Hide the title bar's dock / gender controls (when embedded in another tool). */
  compact?: boolean;
  /** All drawables in the project, used for multi-slot outfit previewing. */
  allItems?: ClothItem[];
  /** Controlled layered drawables keyed by ComponentSlot (one per slot). */
  layeredItems?: Record<string, LayeredSelection>;
  onLayeredItemsChange?: (next: Record<string, LayeredSelection>) => void;
  /** Set (or with null, stop) a drawable's 3D preview file, e.g. for a layered drawable. */
  onSetPreviewSource?: (itemId: string, path: string | null) => void;
}

interface MeshPart {
  name: string;
  partType: string;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  texturePath?: string | null;
  textureDataUrl?: string | null;
  normalDataUrl?: string | null;
  specularDataUrl?: string | null;
}

interface PedMeshResponse {
  status: string;
  error?: string | null;
  parts: MeshPart[];
}

function disposeMesh(mesh: THREE.Mesh) {
  mesh.geometry?.dispose();
  if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
  else mesh.material?.dispose();
}

type AlphaMode = 'opaque' | 'cutout' | 'blend-translucent' | 'blend-mostly-opaque';

/** Inspect a loaded texture's alpha channel on a small offscreen canvas (<1ms) to pick the right Three.js alpha mode. */
function detectTextureAlphaMode(tex: THREE.Texture): AlphaMode {
  if (tex.userData?.alphaMode) return tex.userData.alphaMode as AlphaMode;
  const img = tex.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img) return 'opaque';
  const w = Math.min(128, ('naturalWidth' in img ? img.naturalWidth : img.width) || 0);
  const h = Math.min(128, ('naturalHeight' in img ? img.naturalHeight : img.height) || 0);
  if (w === 0 || h === 0) return 'opaque';

  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 'opaque';
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const total = w * h;
    let transparentPx = 0;
    let semiPx = 0;
    let opaquePx = 0;
    for (let i = 3; i < data.length; i += 4) {
      const a = data[i];
      if (a < 15) transparentPx++;
      else if (a <= 240) semiPx++;
      else opaquePx++;
    }
    let mode: AlphaMode = 'opaque';
    if (transparentPx > 0 || semiPx > 0) {
      if (semiPx / total > 0.02) {
        mode = opaquePx / total < 0.5 ? 'blend-translucent' : 'blend-mostly-opaque';
      } else {
        mode = 'cutout';
      }
    }
    tex.userData = { ...tex.userData, alphaMode: mode };
    return mode;
  } catch {
    return 'opaque';
  }
}

function applyMaterialAlpha(
  mat: THREE.MeshStandardMaterial,
  mesh: THREE.Mesh,
  tex: THREE.Texture | null,
  showTextures: boolean,
  isDecal: boolean
) {
  if (isDecal) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
  }
  if (!showTextures || !tex) {
    mat.transparent = false;
    mat.alphaTest = 0;
    mat.depthWrite = true;
    mesh.renderOrder = isDecal ? 2 : 0;
    mat.needsUpdate = true;
    return;
  }
  const mode = detectTextureAlphaMode(tex);
  if (mode === 'opaque') {
    mat.transparent = false;
    mat.alphaTest = 0;
    mat.depthWrite = true;
    mesh.renderOrder = isDecal ? 2 : 0;
  } else if (mode === 'cutout') {
    mat.transparent = false;
    mat.alphaTest = 0.45;
    mat.depthWrite = true;
    mesh.renderOrder = isDecal ? 2 : 0;
  } else if (mode === 'blend-translucent') {
    mat.transparent = true;
    mat.alphaTest = 0.01;
    mat.depthWrite = false;
    mesh.renderOrder = isDecal ? 2 : 1;
  } else {
    mat.transparent = true;
    mat.alphaTest = 0.05;
    mat.depthWrite = !isDecal;
    mesh.renderOrder = isDecal ? 2 : 1;
  }
  mat.needsUpdate = true;
}

type PreviewState = { url: string | null; error: string | null };

/**
 * Preview images (PNG data URLs) of .psd / .pdn / image files, reloaded whenever a file is
 * saved. A file that fails to decode keeps its last image and is retried on its next save.
 */
function usePreviewFiles(paths: string[]): Record<string, PreviewState> {
  const key = [...new Set(paths)].sort().join('\n');
  const [state, setState] = useState<Record<string, PreviewState>>({});
  useEffect(() => {
    const list = key ? key.split('\n') : [];
    setState((prev) => Object.fromEntries(list.filter((p) => prev[p]).map((p) => [p, prev[p]])));
    if (list.length === 0) return;
    let alive = true;
    let loading = false;
    const last = new Map<string, number>();
    const tick = async () => {
      if (loading) return;
      loading = true;
      try {
        for (const path of list) {
          try {
            const stamp = await tauriInvoke<number>('source_file_stamp', { path });
            if (last.get(path) === stamp) continue;
            last.set(path, stamp);
            const url = await tauriInvoke<string>('source_file_preview', { path, maxDim: 2048 });
            if (alive) setState((prev) => ({ ...prev, [path]: { url, error: null } }));
          } catch (err) {
            if (alive) setState((prev) => ({ ...prev, [path]: { url: prev[path]?.url ?? null, error: String(err) } }));
          }
          if (!alive) return;
        }
      } finally {
        loading = false;
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key]);
  return state;
}

export const PedViewport: React.FC<PedViewportProps> = ({
  selectedItem,
  selectedTextureIndex = 0,
  selectedGender,
  onGenderChange,
  isPoppedOut,
  isNativeWindow = false,
  onTogglePopOut,
  onClose,
  clothingTextureOverride: explicitOverride = null,
  compact = false,
  allItems = [],
  layeredItems: controlledLayers,
  onLayeredItemsChange,
  onSetPreviewSource,
}) => {
  // Canvas container ref (DOM element specifically for Three.js canvas, has NO React children)
  const canvasMountRef = useRef<HTMLDivElement>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const pedGroupRef = useRef<THREE.Group | null>(null);
  const isMountedRef = useRef<boolean>(true);
  
  // Track base ped meshes by partType ('head', 'uppr', 'lowr', 'feet')
  const baseMeshesRef = useRef<Map<string, THREE.Mesh>>(new Map());
  // Store textures for toggle (diffuse + normal maps)
  const baseTexturesRef = useRef<Map<string, THREE.Texture>>(new Map());
  const baseNormalsRef = useRef<Map<string, THREE.Texture>>(new Map());
  // Live-preview texture (painted over the clothing mesh when set).
  const overrideTexRef = useRef<THREE.Texture | null>(null);
  // Preview-file textures of layered drawables, by item id.
  const layerPreviewTexRef = useRef<Map<string, { url: string; tex: THREE.Texture }>>(new Map());

  // Group holding active clothing meshes
  const clothingGroupRef = useRef<THREE.Group>(new THREE.Group());
  const clothingTexturesRef = useRef<Map<number, THREE.Texture>>(new Map());
  const clothingNormalsRef = useRef<Map<number, THREE.Texture>>(new Map());
  // Group holding additional multi-slot layered clothing meshes
  const extraGroupRef = useRef<THREE.Group>(new THREE.Group());
  const extraTexturesRef = useRef<Map<number, THREE.Texture>>(new Map());
  const extraNormalsRef = useRef<Map<number, THREE.Texture>>(new Map());
  /** Paint each layered mesh with its drawable's preview file, or its own texture. */
  const applyLayerMaps = (showTextures = displayRef.current.showTextures) => {
    extraGroupRef.current.children.forEach((child, idx) => {
      const mesh = child as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat) return;
      const clothTex = layerPreviewTexRef.current.get(mesh.userData.layerItemId)?.tex ?? extraTexturesRef.current.get(idx) ?? null;
      if (showTextures && clothTex) {
        mat.map = clothTex;
        mat.color.set(0xffffff);
      } else {
        mat.map = null;
        mat.color.set(0x6366f1);
      }
      applyMaterialAlpha(mat, mesh, clothTex, showTextures, Boolean(mesh.userData.isDecal));
    });
  };

  // Multi-drawable outfit layer state (falls back to internal state if uncontrolled)
  const [internalLayers, setInternalLayers] = useState<Record<string, LayeredSelection>>({});
  const layeredMap = controlledLayers ?? internalLayers;
  const setLayeredMap = useCallback(
    (next: Record<string, LayeredSelection>) => {
      if (onLayeredItemsChange) onLayeredItemsChange(next);
      else setInternalLayers(next);
    },
    [onLayeredItemsChange]
  );
  const [isLayerPickerOpen, setIsLayerPickerOpen] = useState(false);
  const [layerSearch, setLayerSearch] = useState('');

  // Resolve effective layered drawables (strictly different slot from active, matching gender)
  const effectiveLayers = useMemo(() => {
    const out: { slot: ComponentSlot; item: ClothItem; textureIndex: number }[] = [];
    for (const [slotKey, sel] of Object.entries(layeredMap)) {
      if (selectedItem && slotKey === selectedItem.slot) continue;
      const item = allItems.find((i) => i.id === sel.itemId);
      if (!item || item.reserved) continue;
      if (item.slot !== slotKey) continue;
      if (item.gender !== 'unknown' && item.gender !== selectedGender) continue;
      const texIdx = Math.min(sel.textureIndex, Math.max(0, item.textures.length - 1));
      out.push({ slot: item.slot, item, textureIndex: texIdx });
    }
    return out;
  }, [layeredMap, allItems, selectedItem, selectedGender]);

  const activeSlots = useMemo(() => {
    const slots: string[] = [];
    if (selectedItem?.slot) slots.push(selectedItem.slot);
    effectiveLayers.forEach((l) => slots.push(l.slot));
    return slots;
  }, [selectedItem?.slot, effectiveLayers]);

  const layersKey = useMemo(
    () =>
      effectiveLayers
        .map((l) => `${l.slot}:${l.item.drawable_file.path}:${l.item.textures[l.textureIndex]?.file.path ?? ''}`)
        .sort()
        .join('|'),
    [effectiveLayers]
  );

  // 3D preview files: the active drawable's, and each layered drawable's own.
  const liveSource = selectedItem?.reserved ? null : selectedItem?.preview_source ?? null;
  const previews = usePreviewFiles(
    [liveSource, ...effectiveLayers.map((l) => l.item.preview_source)].filter((p): p is string => Boolean(p))
  );
  const liveOverride = liveSource ? previews[liveSource]?.url ?? null : null;
  const liveError = liveSource ? previews[liveSource]?.error ?? null : null;
  const clothingTextureOverride = explicitOverride ?? liveOverride;
  /** Preview image per layered drawable id. */
  const layerPreviewUrls = useMemo(() => {
    const out: Record<string, string> = {};
    for (const l of effectiveLayers) {
      const url = l.item.preview_source ? previews[l.item.preview_source]?.url : null;
      if (url) out[l.item.id] = url;
    }
    return out;
  }, [effectiveLayers, previews]);

  // Interaction State
  const [isRotating, setIsRotating] = useState(false);
  const [isWireframe, setIsWireframe] = useState(false);
  const [showTextures, setShowTextures] = useState(true);
  const [isLoadingMesh, setIsLoadingMesh] = useState(false);
  const [meshError, setMeshError] = useState<string | null>(null);

  // Mesh stats
  const [meshStats, setMeshStats] = useState({
    verts: 0,
    tris: 0,
    clothingVerts: 0,
    clothingTris: 0,
    clothingLoaded: false,
  });

  // Pop-out dragging state
  const [popPosition, setPopPosition] = useState({ x: 120, y: 80 });
  const popSize = { width: 580, height: 720 };
  const [isDraggingWindow, setIsDraggingWindow] = useState(false);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, startX: 0, startY: 0 });

  // Camera Spherical & LookAt refs for animation loop
  const controlsRef = useRef({
    spherical: new THREE.Spherical(2.5, Math.PI / 2, 0),
    targetLookAt: new THREE.Vector3(0, -0.1, 0),
    currentLookAt: new THREE.Vector3(0, -0.1, 0),
    isRotating: false,
  });

  // Latest display settings, read by the mesh loaders without re-triggering them.
  const displayRef = useRef({ showTextures, isWireframe, slots: activeSlots });
  displayRef.current = { showTextures, isWireframe, slots: activeSlots };
  const baseRequestRef = useRef(0);

  // Keep isRotating ref in sync for animation loop
  useEffect(() => {
    controlsRef.current.isRotating = isRotating;
  }, [isRotating]);

  // Track mounted status
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Setup Three.js Scene once on mount
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const width = mount.clientWidth || 320;
    const height = mount.clientHeight || 480;

    // 1. Scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x131316);
    sceneRef.current = scene;

    // 2. Camera
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, -0.1, 2.5);
    cameraRef.current = camera;

    // 3. Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    mount.replaceChildren(renderer.domElement);
    rendererRef.current = renderer;

    // 4. Ground Grid & Shadow Plane
    const grid = new THREE.GridHelper(5, 20, 0x2a2a32, 0x1c1c22);
    grid.position.y = -1.0;
    scene.add(grid);

    const shadowGeo = new THREE.PlaneGeometry(3, 3);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.35 });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -0.99;
    shadowMesh.receiveShadow = true;
    scene.add(shadowMesh);

    // 5. Balanced Studio PBR Lighting Rig (matte fabric/skin shading with crisp normal detail)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.55);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x3b3b48, 0.65);
    scene.add(hemiLight);

    // Front-Right Key Light
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(2.2, 2.6, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.bias = -0.0001;
    scene.add(keyLight);

    // Front-Left Fill Light
    const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.65);
    fillLight.position.set(-2.2, 1.6, 2.6);
    scene.add(fillLight);

    // Back-Top Rim Light (subtle silhouette separation)
    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    rimLight.position.set(0, 2.4, -3.5);
    scene.add(rimLight);

    // Subtle Lower Bounce Light (feet, boots, and pants)
    const groundBounce = new THREE.DirectionalLight(0xffffff, 0.22);
    groundBounce.position.set(0, -2.0, 2.5);
    scene.add(groundBounce);

    // 6. Ped Group Root (default orientation facing camera)
    const pedGroup = new THREE.Group();
    pedGroup.position.set(0, 0, 0);
    pedGroup.rotation.y = 0;
    pedGroup.add(clothingGroupRef.current);
    pedGroup.add(extraGroupRef.current);
    scene.add(pedGroup);
    pedGroupRef.current = pedGroup;

    // 7. Interactive Controls: Orbit, Pan, Zoom
    let isMouseDown = false;
    let isRightMouseDown = false;
    let prevMousePos = { x: 0, y: 0 };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) isMouseDown = true;
      else if (e.button === 2) isRightMouseDown = true;
      prevMousePos = { x: e.clientX, y: e.clientY };
    };

    const onMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - prevMousePos.x;
      const deltaY = e.clientY - prevMousePos.y;
      prevMousePos = { x: e.clientX, y: e.clientY };

      const ctrl = controlsRef.current;
      if (isMouseDown) {
        ctrl.spherical.theta -= deltaX * 0.007;
        ctrl.spherical.phi = Math.max(0.1, Math.min(Math.PI - 0.1, ctrl.spherical.phi - deltaY * 0.007));
        ctrl.spherical.makeSafe();
      } else if (isRightMouseDown) {
        const panSpeed = 0.0025;
        ctrl.targetLookAt.x -= deltaX * panSpeed;
        ctrl.targetLookAt.y += deltaY * panSpeed;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) isMouseDown = false;
      if (e.button === 2) isRightMouseDown = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctrl = controlsRef.current;
      ctrl.spherical.radius = Math.max(0.6, Math.min(6.0, ctrl.spherical.radius + e.deltaY * 0.0025));
    };

    const preventContext = (e: MouseEvent) => e.preventDefault();

    mount.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    mount.addEventListener('wheel', onWheel, { passive: false });
    mount.addEventListener('contextmenu', preventContext);

    // 8. Render Animation Loop
    let animId: number;
    const targetPos = new THREE.Vector3();

    const animate = () => {
      animId = requestAnimationFrame(animate);

      const ctrl = controlsRef.current;
      if (ctrl.isRotating && pedGroupRef.current) {
        pedGroupRef.current.rotation.y += 0.008;
      }

      if (cameraRef.current) {
        targetPos.setFromSpherical(ctrl.spherical).add(ctrl.targetLookAt);
        cameraRef.current.position.lerp(targetPos, 0.1);
        ctrl.currentLookAt.lerp(ctrl.targetLookAt, 0.1);
        cameraRef.current.lookAt(ctrl.currentLookAt);
      }

      renderer.render(scene, camera);
    };
    animate();

    // 9. Resize Observer
    const resizeObserver = new ResizeObserver(() => {
      if (!canvasMountRef.current || !rendererRef.current || !cameraRef.current) return;
      const newW = canvasMountRef.current.clientWidth;
      const newH = canvasMountRef.current.clientHeight;
      if (newW === 0 || newH === 0) return;
      cameraRef.current.aspect = newW / newH;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(newW, newH);
    });
    resizeObserver.observe(mount);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      mount.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      mount.removeEventListener('wheel', onWheel);
      mount.removeEventListener('contextmenu', preventContext);
      baseMeshesRef.current.forEach(disposeMesh);
      baseMeshesRef.current.clear();
      baseTexturesRef.current.forEach((t) => t.dispose());
      baseTexturesRef.current.clear();
      baseNormalsRef.current.forEach((t) => t.dispose());
      baseNormalsRef.current.clear();
      clothingGroupRef.current.children.forEach((c) => disposeMesh(c as THREE.Mesh));
      clothingGroupRef.current.clear();
      clothingTexturesRef.current.forEach((t) => t.dispose());
      clothingTexturesRef.current.clear();
      clothingNormalsRef.current.forEach((t) => t.dispose());
      clothingNormalsRef.current.clear();
      extraGroupRef.current.children.forEach((c) => disposeMesh(c as THREE.Mesh));
      extraGroupRef.current.clear();
      extraTexturesRef.current.forEach((t) => t.dispose());
      extraTexturesRef.current.clear();
      extraNormalsRef.current.forEach((t) => t.dispose());
      extraNormalsRef.current.clear();
      renderer.dispose();
      mount.replaceChildren();
    };
  }, []);

  // Update base mesh part visibility based on all active & layered component slots
  const updateBaseMeshVisibility = useCallback((slots?: string[]) => {
    baseMeshesRef.current.forEach((mesh) => {
      mesh.visible = true;
    });
    if (!slots || slots.length === 0) return;
    for (const slot of slots) {
      if (slot === 'tops' || slot === 'upper' || slot === 'undershirt' || slot === 'body_armor') {
        const uppr = baseMeshesRef.current.get('uppr');
        if (uppr) uppr.visible = false;
      } else if (slot === 'lower') {
        const lowr = baseMeshesRef.current.get('lowr');
        if (lowr) lowr.visible = false;
      } else if (slot === 'feet') {
        const feet = baseMeshesRef.current.get('feet');
        if (feet) feet.visible = false;
      } else if (slot === 'head') {
        const head = baseMeshesRef.current.get('head');
        if (head) head.visible = false;
      }
    }
  }, []);

  // Load Real Base Ped Mesh via CodeWalker RAGE Emulation Bridge
  const loadBasePed = useCallback(async (gender: PedGender) => {
    const pedGroup = pedGroupRef.current;
    if (!pedGroup) return;

    const requestId = ++baseRequestRef.current;
    setIsLoadingMesh(true);
    setMeshError(null);

    try {
      const genderStr = gender === 'female' ? 'mp_f_freemode_01' : 'mp_m_freemode_01';
      const response = await tauriInvoke<PedMeshResponse>('get_base_ped_mesh', { gender: genderStr });

      // A newer request (e.g. a quick gender switch) supersedes this one.
      if (!isMountedRef.current || requestId !== baseRequestRef.current) return;
      const { showTextures, isWireframe } = displayRef.current;

      if (response.status !== 'ok' || !response.parts || response.parts.length === 0) {
        throw new Error(response.error || 'Failed to extract base ped mesh from GTA V cache');
      }

      // Clear previous base parts
      baseMeshesRef.current.forEach((mesh) => {
        pedGroup.remove(mesh);
        disposeMesh(mesh);
      });
      baseMeshesRef.current.clear();
      baseTexturesRef.current.forEach((t) => t.dispose());
      baseTexturesRef.current.clear();
      baseNormalsRef.current.forEach((t) => t.dispose());
      baseNormalsRef.current.clear();

      let totalVerts = 0;
      let totalTris = 0;

      const textureLoader = new THREE.TextureLoader();

      response.parts.forEach((part) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
        if (part.normals && part.normals.length === part.positions.length) {
          geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.normals, 3));
        }
        if (part.uvs && part.uvs.length > 0) {
          geo.setAttribute('uv', new THREE.Float32BufferAttribute(part.uvs, 2));
        }
        geo.setIndex(part.indices);
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();

        let tex: THREE.Texture | null = null;
        if (part.textureDataUrl) {
          try {
            tex = textureLoader.load(part.textureDataUrl);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            baseTexturesRef.current.set(part.partType, tex);
          } catch { }
        }

        let normTex: THREE.Texture | null = null;
        if (part.normalDataUrl) {
          try {
            normTex = textureLoader.load(part.normalDataUrl);
            normTex.colorSpace = THREE.NoColorSpace;
            normTex.wrapS = THREE.RepeatWrapping;
            normTex.wrapT = THREE.RepeatWrapping;
            baseNormalsRef.current.set(part.partType, normTex);
          } catch { }
        }

        const mat = new THREE.MeshStandardMaterial({
          map: showTextures ? tex : null,
          normalMap: normTex,
          normalScale: new THREE.Vector2(0.85, -0.85),
          color: showTextures && tex ? 0xffffff : (gender === 'female' ? 0xd1b49e : 0xbfa089),
          roughness: 0.95,
          metalness: 0.0,
          wireframe: isWireframe,
          side: THREE.DoubleSide,
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        pedGroup.add(mesh);
        baseMeshesRef.current.set(part.partType, mesh);

        totalVerts += part.positions.length / 3;
        totalTris += part.indices.length / 3;
      });

      // Hide conflicting base parts if an item or layer is currently active
      updateBaseMeshVisibility(displayRef.current.slots);

      if (isMountedRef.current) {
        setMeshStats((prev) => ({
          ...prev,
          verts: totalVerts,
          tris: totalTris,
        }));
      }
    } catch (err) {
      if (isMountedRef.current && requestId === baseRequestRef.current) {
        console.error('Failed to load base ped mesh:', err);
        setMeshError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (isMountedRef.current && requestId === baseRequestRef.current) {
        setIsLoadingMesh(false);
      }
    }
  }, [updateBaseMeshVisibility]);

  // Load base ped when selectedGender changes
  useEffect(() => {
    loadBasePed(selectedGender);
  }, [selectedGender, loadBasePed]);

  // Reload once GTA V Setup has (re-)extracted the base peds (also reaches the pop-out window).
  const genderRef = useRef(selectedGender);
  genderRef.current = selectedGender;
  useEffect(() => {
    const channel = new BroadcastChannel('opencloth_viewport_sync');
    channel.onmessage = (event) => {
      if (event.data?.type === 'BASE_PED_EXTRACTED') loadBasePed(genderRef.current);
    };
    return () => channel.close();
  }, [loadBasePed]);

  // Load the clothing mesh only when the selected drawable / texture file changes.
  const selectedSlot = selectedItem?.slot;
  // A dummy drawable is an invisible placeholder: nothing to show.
  const yddPath = selectedItem && !selectedItem.reserved ? selectedItem.drawable_file.path : null;
  const activeTexture = selectedItem?.textures[selectedTextureIndex] ?? selectedItem?.textures[0] ?? null;
  const ytdPath = activeTexture?.file?.path ?? null;

  useEffect(() => {
    const clothingGroup = clothingGroupRef.current;
    if (!clothingGroup) return;

    while (clothingGroup.children.length > 0) {
      const child = clothingGroup.children[0] as THREE.Mesh;
      clothingGroup.remove(child);
      disposeMesh(child);
    }
    clothingTexturesRef.current.forEach((t) => t.dispose());
    clothingTexturesRef.current.clear();
    clothingNormalsRef.current.forEach((t) => t.dispose());
    clothingNormalsRef.current.clear();

    updateBaseMeshVisibility(displayRef.current.slots);

    setMeshStats((prev) => ({
      ...prev,
      clothingVerts: 0,
      clothingTris: 0,
      clothingLoaded: false,
    }));

    if (!yddPath) return;

    let isCancelled = false;

    (async () => {
      try {
        const response = await tauriInvoke<PedMeshResponse>('get_drawable_mesh', {
          yddPath,
          ytdPath,
        });

        if (isCancelled || !isMountedRef.current) return;
        const { showTextures, isWireframe } = displayRef.current;

        if (response.status === 'ok' && response.parts && response.parts.length > 0) {
          let clothVerts = 0;
          let clothTris = 0;

          const textureLoader = new THREE.TextureLoader();

          response.parts.forEach((part, partIdx) => {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
            if (part.normals && part.normals.length === part.positions.length) {
              geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.normals, 3));
            }
            if (part.uvs && part.uvs.length > 0) {
              geo.setAttribute('uv', new THREE.Float32BufferAttribute(part.uvs, 2));
            }
            geo.setIndex(part.indices);
            if (!geo.getAttribute('normal')) geo.computeVertexNormals();

            const isDecal = selectedSlot === 'decals';
            let clothTex: THREE.Texture | null = null;
            let clothNorm: THREE.Texture | null = null;

            const mat = new THREE.MeshStandardMaterial({
              map: null,
              normalMap: null,
              normalScale: new THREE.Vector2(0.85, -0.85),
              color: 0x3b82f6,
              roughness: 0.92,
              metalness: 0.0,
              wireframe: isWireframe,
              side: THREE.DoubleSide,
            });

            const clothMesh = new THREE.Mesh(geo, mat);
            clothMesh.userData.isDecal = isDecal;
            clothMesh.castShadow = !isDecal;
            clothMesh.receiveShadow = true;

            if (part.textureDataUrl) {
              try {
                clothTex = textureLoader.load(part.textureDataUrl, (loaded) => {
                  if (isCancelled || !isMountedRef.current) return;
                  applyMaterialAlpha(mat, clothMesh, loaded, displayRef.current.showTextures, isDecal);
                });
                clothTex.colorSpace = THREE.SRGBColorSpace;
                clothTex.wrapS = THREE.RepeatWrapping;
                clothTex.wrapT = THREE.RepeatWrapping;
                clothingTexturesRef.current.set(partIdx, clothTex);
                if (showTextures) {
                  mat.map = clothTex;
                  mat.color.set(0xffffff);
                }
              } catch { }
            }

            if (part.normalDataUrl) {
              try {
                clothNorm = textureLoader.load(part.normalDataUrl);
                clothNorm.colorSpace = THREE.NoColorSpace;
                clothNorm.wrapS = THREE.RepeatWrapping;
                clothNorm.wrapT = THREE.RepeatWrapping;
                clothingNormalsRef.current.set(partIdx, clothNorm);
                mat.normalMap = clothNorm;
              } catch { }
            }

            if (isDecal) {
              applyMaterialAlpha(mat, clothMesh, clothTex, showTextures, true);
            }

            clothingGroup.add(clothMesh);

            clothVerts += part.positions.length / 3;
            clothTris += part.indices.length / 3;
          });

          // Re-assert hiding conflicting base parts
          updateBaseMeshVisibility(displayRef.current.slots);

          setMeshStats((prev) => ({
            ...prev,
            clothingVerts: clothVerts,
            clothingTris: clothTris,
            clothingLoaded: true,
          }));
        } else if (response.error) {
          console.warn('[PedViewport] get_drawable_mesh returned error:', response.error);
        }
      } catch (err) {
        console.warn('[PedViewport] Failed to load clothing mesh preview:', err);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [yddPath, ytdPath, selectedSlot, updateBaseMeshVisibility]);

  // Load additional layered drawables (strictly one per distinct slot, never duplicating active slot)
  useEffect(() => {
    const extraGroup = extraGroupRef.current;
    if (!extraGroup) return;

    while (extraGroup.children.length > 0) {
      const child = extraGroup.children[0] as THREE.Mesh;
      extraGroup.remove(child);
      disposeMesh(child);
    }
    extraTexturesRef.current.forEach((t) => t.dispose());
    extraTexturesRef.current.clear();
    extraNormalsRef.current.forEach((t) => t.dispose());
    extraNormalsRef.current.clear();

    updateBaseMeshVisibility(activeSlots);

    if (effectiveLayers.length === 0) return;

    let isCancelled = false;

    (async () => {
      const results = await Promise.all(
        effectiveLayers.map(async (layer) => {
          const lydd = layer.item.drawable_file.path;
          const lytd = layer.item.textures[layer.textureIndex]?.file.path ?? null;
          try {
            const response = await tauriInvoke<PedMeshResponse>('get_drawable_mesh', {
              yddPath: lydd,
              ytdPath: lytd,
            });
            return { slot: layer.slot, itemId: layer.item.id, response };
          } catch (err) {
            console.warn('[PedViewport] Failed to load layered mesh:', lydd, err);
            return null;
          }
        })
      );

      if (isCancelled || !isMountedRef.current) return;
      const { showTextures, isWireframe } = displayRef.current;
      const textureLoader = new THREE.TextureLoader();
      let meshIdx = 0;

      for (const entry of results) {
        if (!entry) continue;
        const { slot: layerSlot, itemId: layerItemId, response } = entry;
        if (!response || response.status !== 'ok' || !response.parts) continue;
        const isDecal = layerSlot === 'decals';
        for (const part of response.parts) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
          if (part.normals && part.normals.length === part.positions.length) {
            geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.normals, 3));
          }
          if (part.uvs && part.uvs.length > 0) {
            geo.setAttribute('uv', new THREE.Float32BufferAttribute(part.uvs, 2));
          }
          geo.setIndex(part.indices);
          if (!geo.getAttribute('normal')) geo.computeVertexNormals();

          let clothTex: THREE.Texture | null = null;
          let clothNorm: THREE.Texture | null = null;

          const mat = new THREE.MeshStandardMaterial({
            map: null,
            normalMap: null,
            normalScale: new THREE.Vector2(0.85, -0.85),
            color: 0x6366f1,
            roughness: 0.92,
            metalness: 0.0,
            wireframe: isWireframe,
            side: THREE.DoubleSide,
          });

          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.isDecal = isDecal;
          mesh.userData.layerItemId = layerItemId;
          mesh.castShadow = !isDecal;
          mesh.receiveShadow = true;

          if (part.textureDataUrl) {
            try {
              clothTex = textureLoader.load(part.textureDataUrl, (loaded) => {
                if (isCancelled || !isMountedRef.current) return;
                applyMaterialAlpha(mat, mesh, loaded, displayRef.current.showTextures, isDecal);
              });
              clothTex.colorSpace = THREE.SRGBColorSpace;
              clothTex.wrapS = THREE.RepeatWrapping;
              clothTex.wrapT = THREE.RepeatWrapping;
              extraTexturesRef.current.set(meshIdx, clothTex);
              if (showTextures) {
                mat.map = clothTex;
                mat.color.set(0xffffff);
              }
            } catch { }
          }

          if (part.normalDataUrl) {
            try {
              clothNorm = textureLoader.load(part.normalDataUrl);
              clothNorm.colorSpace = THREE.NoColorSpace;
              clothNorm.wrapS = THREE.RepeatWrapping;
              clothNorm.wrapT = THREE.RepeatWrapping;
              extraNormalsRef.current.set(meshIdx, clothNorm);
              mat.normalMap = clothNorm;
            } catch { }
          }

          if (isDecal) {
            applyMaterialAlpha(mat, mesh, clothTex, showTextures, true);
          }

          extraGroup.add(mesh);
          meshIdx++;
        }
      }

      applyLayerMaps();
      updateBaseMeshVisibility(displayRef.current.slots);
    })();

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layersKey, updateBaseMeshVisibility]);

  // Update wireframe property on materials in-place without re-fetching
  useEffect(() => {
    baseMeshesRef.current.forEach((mesh) => {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) mat.wireframe = isWireframe;
    });
    clothingGroupRef.current.children.forEach((child) => {
      const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (mat) mat.wireframe = isWireframe;
    });
    extraGroupRef.current.children.forEach((child) => {
      const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (mat) mat.wireframe = isWireframe;
    });
  }, [isWireframe]);

  // Update texture visibility in-place without re-fetching
  useEffect(() => {
    baseMeshesRef.current.forEach((mesh, partType) => {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) {
        const tex = baseTexturesRef.current.get(partType);
        if (showTextures && tex) {
          mat.map = tex;
          mat.color.set(0xffffff);
        } else {
          mat.map = null;
          mat.color.set(selectedGender === 'female' ? 0xd1b49e : 0xbfa089);
        }
        mat.needsUpdate = true;
      }
    });

    clothingGroupRef.current.children.forEach((child, idx) => {
      const mesh = child as THREE.Mesh;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) {
        // The preview file wins over the file's own texture.
        const clothTex = overrideTexRef.current ?? clothingTexturesRef.current.get(idx) ?? null;
        if (showTextures && clothTex) {
          mat.map = clothTex;
          mat.color.set(0xffffff);
        } else {
          mat.map = null;
          mat.color.set(0x3b82f6);
        }
        applyMaterialAlpha(mat, mesh, clothTex, showTextures, Boolean(mesh.userData.isDecal));
      }
    });

    applyLayerMaps(showTextures);
  }, [showTextures, selectedGender]);

  // Layered drawables' preview files, painted over their own textures.
  useEffect(() => {
    const cache = layerPreviewTexRef.current;
    let cancelled = false;
    for (const [id, entry] of [...cache]) {
      if (layerPreviewUrls[id] !== entry.url) {
        entry.tex.dispose();
        cache.delete(id);
      }
    }
    applyLayerMaps();
    const loader = new THREE.TextureLoader();
    for (const [id, url] of Object.entries(layerPreviewUrls)) {
      if (cache.has(id)) continue;
      loader.load(url, (tex) => {
        if (cancelled || layerPreviewUrls[id] !== url) return tex.dispose();
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        cache.get(id)?.tex.dispose();
        cache.set(id, { url, tex });
        applyLayerMaps();
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerPreviewUrls]);
  useEffect(
    () => () => {
      layerPreviewTexRef.current.forEach((e) => e.tex.dispose());
      layerPreviewTexRef.current.clear();
    },
    []
  );

  // Preview file: swap the clothing texture without reloading the mesh.
  useEffect(() => {
    const applyMap = (tex: THREE.Texture | null) => {
      clothingGroupRef.current.children.forEach((child, idx) => {
        const mesh = child as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (!mat) return;
        const map = displayRef.current.showTextures ? tex ?? clothingTexturesRef.current.get(idx) ?? null : null;
        mat.map = map;
        mat.color.set(map ? 0xffffff : 0x3b82f6);
        applyMaterialAlpha(mat, mesh, map, Boolean(map), Boolean(mesh.userData.isDecal));
      });
    };
    if (!clothingTextureOverride) {
      overrideTexRef.current?.dispose();
      overrideTexRef.current = null;
      applyMap(null);
      return;
    }
    let cancelled = false;
    new THREE.TextureLoader().load(clothingTextureOverride, (tex) => {
      if (cancelled) return tex.dispose();
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      overrideTexRef.current?.dispose();
      overrideTexRef.current = tex;
      applyMap(tex);
    });
    return () => {
      cancelled = true;
    };
  }, [clothingTextureOverride, meshStats.clothingLoaded]);

  useEffect(() => () => overrideTexRef.current?.dispose(), []);

  // Focus Camera on Selected Component Slot
  const focusOnSlot = (slot: ComponentSlot) => {
    const ctrl = controlsRef.current;
    switch (slot) {
      case 'head':
      case 'mask':
      case 'hair':
      case 'prop_head':
      case 'prop_eyes':
        ctrl.targetLookAt.set(0, 0.65, 0);
        ctrl.spherical.radius = 1.1;
        break;
      case 'tops':
      case 'upper':
      case 'undershirt':
      case 'body_armor':
      case 'decals':
        ctrl.targetLookAt.set(0, 0.22, 0);
        ctrl.spherical.radius = 1.6;
        break;
      case 'lower':
        ctrl.targetLookAt.set(0, -0.40, 0);
        ctrl.spherical.radius = 1.8;
        break;
      case 'feet':
        ctrl.targetLookAt.set(0, -0.92, 0);
        ctrl.spherical.radius = 1.3;
        break;
      default:
        ctrl.targetLookAt.set(0, -0.1, 0);
        ctrl.spherical.radius = 2.5;
    }
  };

  // Quick Camera Presets
  const setCameraView = (view: 'front' | 'back' | 'side' | 'reset') => {
    const ctrl = controlsRef.current;
    if (pedGroupRef.current) {
      pedGroupRef.current.rotation.set(0, 0, 0);
    }
    if (view === 'front') {
      ctrl.spherical.theta = 0;
      ctrl.spherical.phi = Math.PI / 2;
    } else if (view === 'back') {
      ctrl.spherical.theta = Math.PI;
      ctrl.spherical.phi = Math.PI / 2;
    } else if (view === 'side') {
      ctrl.spherical.theta = Math.PI / 2;
      ctrl.spherical.phi = Math.PI / 2;
    } else if (view === 'reset') {
      ctrl.spherical.theta = 0;
      ctrl.spherical.phi = Math.PI / 2;
      ctrl.spherical.radius = 2.5;
      ctrl.targetLookAt.set(0, -0.1, 0);
    }
  };

  // Dragging the pop-out floating window
  const handleStartDrag = (e: React.MouseEvent) => {
    if (!isPoppedOut) return;
    setIsDraggingWindow(true);
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startX: popPosition.x,
      startY: popPosition.y,
    };
  };

  useEffect(() => {
    if (!isDraggingWindow) return;

    const onMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - dragStartRef.current.mouseX;
      const deltaY = e.clientY - dragStartRef.current.mouseY;
      setPopPosition({
        x: Math.max(10, dragStartRef.current.startX + deltaX),
        y: Math.max(10, dragStartRef.current.startY + deltaY),
      });
    };

    const onMouseUp = () => setIsDraggingWindow(false);

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDraggingWindow]);

  // Window Style for Pop-out vs Embedded
  // Window Style for Pop-out vs Embedded vs Native Multi-Monitor Window
  const containerClasses = isNativeWindow
    ? 'w-full h-full bg-[#161619] flex flex-col overflow-hidden text-[12px] select-none'
    : isPoppedOut
    ? 'fixed z-50 bg-[#161619] border border-[#3f3f46] rounded-lg shadow-2xl flex flex-col overflow-hidden text-[12px]'
    : 'w-full h-full bg-[#18181b] flex flex-col select-none text-[12px] min-w-0';

  const containerStyle: React.CSSProperties = isNativeWindow
    ? {}
    : isPoppedOut
    ? {
        left: `${popPosition.x}px`,
        top: `${popPosition.y}px`,
        width: `${popSize.width}px`,
        height: `${popSize.height}px`,
      }
    : {};

  return (
    <div className={containerClasses} style={containerStyle}>
      {/* Viewport Titlebar */}
      <div
        onMouseDown={isNativeWindow ? undefined : handleStartDrag}
        className={`px-3 py-2 border-b border-[#2d2d32] bg-[#1e1e21] flex items-center justify-between select-none ${
          isPoppedOut && !isNativeWindow ? 'cursor-move' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-3.5 h-3.5 text-[#3b82f6] shrink-0" />
          <span className="font-semibold text-white text-[12px] whitespace-nowrap truncate">
            {isNativeWindow && !compact ? '3D Ped Viewport (Pop-out)' : '3D Ped Viewport'}
          </span>
        </div>

        {/* Viewport Top Actions */}
        <div className={`flex items-center gap-1 ${compact ? 'hidden' : ''}`}>
          {/* Gender Switcher */}
          <div className="flex items-center bg-[#18181b] border border-[#333338] rounded p-0.5 text-[11px] mr-1">
            <button
              onClick={() => onGenderChange?.('male')}
              className={`px-1.5 py-0.5 rounded font-mono ${
                selectedGender === 'male'
                  ? 'bg-[#3b82f6] text-white font-medium'
                  : 'text-[#a1a1aa] hover:text-white'
              }`}
              title="Switch to Male Freemode Ped (mp_m_freemode_01)"
            >
              ♂ Male
            </button>
            <button
              onClick={() => onGenderChange?.('female')}
              className={`px-1.5 py-0.5 rounded font-mono ${
                selectedGender === 'female'
                  ? 'bg-[#ec4899] text-white font-medium'
                  : 'text-[#a1a1aa] hover:text-white'
              }`}
              title="Switch to Female Freemode Ped (mp_f_freemode_01)"
            >
              ♀ Female
            </button>
          </div>

          {/* Pop-Out / Dock Toggle */}
          <button
            onClick={onTogglePopOut}
            className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2b2b30] transition-colors"
            title={
              isNativeWindow
                ? 'Dock back into main application window'
                : isPoppedOut
                ? 'Dock back into workspace'
                : 'Pop out into multi-monitor window (F11)'
            }
          >
            {isNativeWindow || isPoppedOut ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <ExternalLink className="w-3.5 h-3.5" />
            )}
          </button>

          {isPoppedOut && onClose && (
            <button
              onClick={onClose}
              className="p-1 rounded text-[#a1a1aa] hover:text-white hover:bg-red-900/40 transition-colors"
              title="Close 3D Viewport"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Control Strip */}
      <div className="px-2.5 py-1.5 bg-[#18181b] border-b border-[#2d2d32] flex items-center justify-between gap-1 text-[11px] text-[#a1a1aa]">
        {/* Quick Camera Views */}
        <div className="flex items-center gap-1 font-mono">
          <button
            onClick={() => setCameraView('front')}
            className="px-1.5 py-0.5 rounded hover:bg-[#27272a] hover:text-white transition-colors"
            title="Front View"
          >
            Front
          </button>
          <button
            onClick={() => setCameraView('side')}
            className="px-1.5 py-0.5 rounded hover:bg-[#27272a] hover:text-white transition-colors"
            title="Side Profile"
          >
            Side
          </button>
          <button
            onClick={() => setCameraView('back')}
            className="px-1.5 py-0.5 rounded hover:bg-[#27272a] hover:text-white transition-colors"
            title="Back View"
          >
            Back
          </button>
          {selectedItem && (
            <button
              onClick={() => focusOnSlot(selectedItem.slot)}
              className="px-1.5 py-0.5 rounded bg-[#3b82f6]/20 text-[#60a5fa] hover:bg-[#3b82f6]/30 flex items-center gap-1 transition-colors"
              title="Focus Camera on Selected Clothing Component"
            >
              <Target className="w-3 h-3" />
              <span>Focus</span>
            </button>
          )}
        </div>

        {/* Viewport Display Toggles */}
        <div className="flex items-center gap-1">
          {/* Multi-drawable outfit layer picker */}
          {!compact && (
            <button
              onClick={() => setIsLayerPickerOpen((v) => !v)}
              className={`px-1.5 py-0.5 rounded flex items-center gap-1 transition-colors ${
                isLayerPickerOpen || effectiveLayers.length > 0
                  ? 'bg-[#2563eb] text-white'
                  : 'hover:bg-[#27272a] hover:text-white'
              }`}
              title="Layer additional drawables of different types (e.g. jbib + decl + lowr)"
            >
              <Shirt className="w-3 h-3" />
              <span className="font-mono text-[10px]">
                {effectiveLayers.length > 0 ? `+${effectiveLayers.length}` : 'Layer'}
              </span>
            </button>
          )}

          {/* Textures toggle */}
          <button
            onClick={() => setShowTextures(!showTextures)}
            className={`p-1 rounded transition-colors ${
              showTextures ? 'bg-indigo-600 text-white' : 'hover:bg-[#27272a] hover:text-white'
            }`}
            title={showTextures ? 'Textures Enabled (Click for Clay Shader)' : 'Textures Disabled (Click to Enable Textures)'}
          >
            <Palette className="w-3 h-3" />
          </button>

          {/* Wireframe toggle */}
          <button
            onClick={() => setIsWireframe(!isWireframe)}
            className={`p-1 rounded transition-colors ${
              isWireframe ? 'bg-emerald-600 text-white' : 'hover:bg-[#27272a] hover:text-white'
            }`}
            title="Toggle Wireframe Shading"
          >
            <Layers className="w-3 h-3" />
          </button>

          {/* Auto-rotate */}
          <button
            onClick={() => setIsRotating(!isRotating)}
            className={`p-1 rounded transition-colors ${
              isRotating ? 'bg-[#3b82f6] text-white' : 'hover:bg-[#27272a] hover:text-white'
            }`}
            title="Toggle Turntable Rotation"
          >
            <RotateCcw className="w-3 h-3" />
          </button>

          {/* Reset camera */}
          <button
            onClick={() => setCameraView('reset')}
            className="p-1 rounded hover:bg-[#27272a] hover:text-white transition-colors"
            title="Reset Camera Position"
          >
            <Compass className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Geometry Stats HUD Bar */}
      <div className="px-2.5 py-1 bg-[#141416] border-b border-[#242428] flex items-center justify-between text-[10px] font-mono text-[#71717a]">
        <div className="flex items-center gap-2">
          <span>
            Base: <strong className="text-[#a1a1aa]">{meshStats.verts.toLocaleString()}</strong> v /{' '}
            <strong className="text-[#a1a1aa]">{meshStats.tris.toLocaleString()}</strong> t
          </span>
          {meshStats.clothingLoaded && (
            <span className="text-[#60a5fa]">
              • Clothing: <strong>{meshStats.clothingVerts.toLocaleString()}</strong> v /{' '}
              <strong>{meshStats.clothingTris.toLocaleString()}</strong> t
            </span>
          )}
          {effectiveLayers.length > 0 && (
            <span className="text-indigo-400">
              • +{effectiveLayers.length} {effectiveLayers.length === 1 ? 'layer' : 'layers'}
            </span>
          )}
        </div>
      </div>

      {/* Three.js Canvas Container */}
      <div className="flex-1 w-full relative cursor-grab active:cursor-grabbing overflow-hidden min-h-[280px]">
        {/* Dedicated mount point for Three.js canvas (ZERO React children) */}
        <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

        {/* Multi-Drawable Outfit Layer Picker Overlay */}
        {isLayerPickerOpen && !compact && (() => {
          const activeSlot = selectedItem?.slot ?? null;
          const q = layerSearch.trim().toLowerCase();
          const eligibleItems = allItems.filter((item) => {
            if (item.reserved) return false;
            if (item.gender !== 'unknown' && item.gender !== selectedGender) return false;
            if (selectedItem && item.id === selectedItem.id) return false;
            if (!q) return true;
            const code = SLOT_CODE_MAP[item.slot] ?? item.slot;
            const slotName = SLOT_NAME_MAP[item.slot] ?? item.slot;
            return (
              item.label.toLowerCase().includes(q) ||
              item.drawable_file.filename.toLowerCase().includes(q) ||
              code.toLowerCase().includes(q) ||
              slotName.toLowerCase().includes(q)
            );
          });

          const toggleLayer = (item: ClothItem) => {
            if (activeSlot && item.slot === activeSlot) return; // Strictly disallow same slot as active
            const next = { ...layeredMap };
            if (next[item.slot]?.itemId === item.id) {
              delete next[item.slot];
            } else {
              next[item.slot] = { itemId: item.id, textureIndex: 0 };
            }
            setLayeredMap(next);
          };

          const setLayerTex = (slot: string, textureIndex: number) => {
            const cur = layeredMap[slot];
            if (!cur) return;
            setLayeredMap({ ...layeredMap, [slot]: { ...cur, textureIndex } });
          };

          const pickLayerPreview = async (item: ClothItem) => {
            const [path] = await tauriInvoke<string[]>('pick_files', { kind: 'source' });
            if (path) onSetPreviewSource?.(item.id, path);
          };

          const removeSlot = (slot: string) => {
            const next = { ...layeredMap };
            delete next[slot];
            setLayeredMap(next);
          };

          return (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className="absolute top-2 right-2 left-2 sm:left-auto sm:w-72 max-h-[82%] bg-[#1b1b1f]/95 backdrop-blur-md border border-[#3f3f46] rounded-lg shadow-2xl z-20 flex flex-col overflow-hidden cursor-default select-none text-[11px]"
            >
              <div className="px-2.5 py-2 border-b border-[#2d2d32] flex items-center justify-between bg-[#202024]">
                <div className="flex items-center gap-1.5 font-semibold text-white">
                  <Shirt className="w-3.5 h-3.5 text-[#3b82f6]" />
                  <span>Multi-Drawable Preview</span>
                </div>
                <div className="flex items-center gap-1">
                  {effectiveLayers.length > 0 && (
                    <button
                      onClick={() => setLayeredMap({})}
                      className="px-1.5 py-0.5 rounded text-[10px] text-red-300 hover:text-white hover:bg-red-900/50 flex items-center gap-1"
                      title="Clear all layered drawables"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear
                    </button>
                  )}
                  <button
                    onClick={() => setIsLayerPickerOpen(false)}
                    className="p-0.5 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2d2d33]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Active & Currently Layered Summary */}
              <div className="px-2.5 py-2 border-b border-[#2d2d32] space-y-1.5 bg-[#161619]">
                {selectedItem ? (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-[#2563eb]/25 border border-[#3b82f6]/40 text-[#93c5fd] font-mono shrink-0">
                        {SLOT_CODE_MAP[selectedItem.slot] ?? selectedItem.slot}
                      </span>
                      <span className="text-white truncate font-medium" title={selectedItem.drawable_file.filename}>
                        {selectedItem.label || selectedItem.drawable_file.filename}
                      </span>
                    </div>
                    <span className="text-[9px] uppercase tracking-wider text-[#60a5fa] shrink-0">Active</span>
                  </div>
                ) : (
                  <div className="text-[10px] text-[#71717a]">No active drawable selected.</div>
                )}

                {effectiveLayers.map(({ slot, item, textureIndex }) => {
                  const preview = item.preview_source ? previews[item.preview_source] : null;
                  return (
                  <div key={slot} className="text-[10px] bg-[#222227] rounded px-1.5 py-1 border border-[#32323a]">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 font-mono shrink-0">
                        {SLOT_CODE_MAP[slot] ?? slot}
                      </span>
                      <span className="text-[#e4e4e7] truncate" title={item.drawable_file.filename}>
                        {item.label || item.drawable_file.filename}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.textures.length > 1 && (
                        <select
                          value={textureIndex}
                          onChange={(e) => setLayerTex(slot, Number(e.target.value))}
                          className="bg-[#18181b] border border-[#3f3f46] rounded px-1 py-0.5 text-[9px] text-[#d4d4d8] font-mono"
                          title="Texture variation"
                        >
                          {item.textures.map((t, idx) => (
                            <option key={t.file.path || idx} value={idx}>
                              #{idx}
                            </option>
                          ))}
                        </select>
                      )}
                      {onSetPreviewSource && (
                        <button
                          onClick={() => pickLayerPreview(item)}
                          className={`p-0.5 rounded hover:bg-[#2d2d33] ${item.preview_source ? 'text-sky-400 hover:text-sky-300' : 'text-[#a1a1aa] hover:text-white'}`}
                          title={item.preview_source ? 'Preview a different PSD / PDN / image on this layer' : 'Preview a PSD / PDN / image on this layer (updates on every save)'}
                        >
                          <Eye className="w-3 h-3" />
                        </button>
                      )}
                      {onSetPreviewSource && item.preview_source && (
                        <button
                          onClick={() => onSetPreviewSource(item.id, null)}
                          className="p-0.5 rounded text-[#a1a1aa] hover:text-white hover:bg-[#2d2d33]"
                          title="Stop the preview on this layer"
                        >
                          <EyeOff className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        onClick={() => removeSlot(slot)}
                        className="p-0.5 rounded text-[#a1a1aa] hover:text-red-300 hover:bg-red-900/40"
                        title="Remove layer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {item.preview_source && (
                    <div
                      className={`mt-0.5 truncate ${preview?.error ? 'text-red-400' : 'text-sky-400'}`}
                      title={preview?.error ?? item.preview_source}
                    >
                      {preview?.error ? 'Preview file error' : `Preview: ${item.preview_source.split(/[\\/]/).pop()}`}
                    </div>
                  )}
                  </div>
                  );
                })}
              </div>

              {/* Search Input */}
              <div className="px-2.5 py-1.5 border-b border-[#2d2d32] flex items-center gap-1.5 bg-[#18181b]">
                <Search className="w-3 h-3 text-[#71717a] shrink-0" />
                <input
                  type="text"
                  value={layerSearch}
                  onChange={(e) => setLayerSearch(e.target.value)}
                  placeholder="Filter by name or type (decl, lowr, task...)"
                  className="w-full bg-transparent text-[11px] text-white placeholder-[#71717a] focus:outline-none"
                />
              </div>

              {/* Eligible Drawables List */}
              <div className="overflow-y-auto flex-1 divide-y divide-[#25252a]">
                {eligibleItems.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-[#71717a]">
                    {allItems.length === 0
                      ? 'Import drawables into your project to layer them together.'
                      : 'No matching drawables for this ped gender.'}
                  </div>
                ) : (
                  eligibleItems.map((item) => {
                    const isSameAsActiveSlot = activeSlot !== null && item.slot === activeSlot;
                    const isSelectedLayer = layeredMap[item.slot]?.itemId === item.id && !isSameAsActiveSlot;
                    const code = SLOT_CODE_MAP[item.slot] ?? item.slot;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={isSameAsActiveSlot}
                        onClick={() => toggleLayer(item)}
                        className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors ${
                          isSameAsActiveSlot
                            ? 'opacity-40 cursor-not-allowed bg-[#18181b]'
                            : isSelectedLayer
                            ? 'bg-indigo-600/20 hover:bg-indigo-600/30 text-white'
                            : 'hover:bg-[#27272d] text-[#d4d4d8]'
                        }`}
                        title={
                          isSameAsActiveSlot
                            ? `Cannot layer another ${code} while a ${code} drawable is active`
                            : isSelectedLayer
                            ? 'Click to remove from preview'
                            : `Preview this ${code} alongside the active drawable`
                        }
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-[#27272a] border border-[#383840] text-[#a1a1aa] font-mono text-[9px] shrink-0">
                            {code}
                          </span>
                          <span className="truncate">{item.label || item.drawable_file.filename}</span>
                        </div>
                        <span className="shrink-0 text-[9px] font-mono">
                          {isSameAsActiveSlot ? (
                            <span className="text-[#71717a]">same type</span>
                          ) : isSelectedLayer ? (
                            <Check className="w-3.5 h-3.5 text-indigo-400" />
                          ) : layeredMap[item.slot] ? (
                            <span className="text-[#71717a]">swap</span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })()}

        {/* Loading Spinner */}
        {isLoadingMesh && (
          <div className="absolute inset-0 bg-[#131316]/75 backdrop-blur-sm flex flex-col items-center justify-center gap-2 z-10 text-[11px] text-[#a1a1aa] pointer-events-none">
            <Loader2 className="w-5 h-5 animate-spin text-[#3b82f6]" />
            <span>Loading GTA V drawables...</span>
          </div>
        )}

        {/* Error banner if GTA V base ped not found */}
        {meshError && (
          <div className="absolute top-3 inset-x-3 bg-red-950/80 border border-red-800/80 rounded p-2.5 text-[11px] text-red-200 z-10 flex items-start gap-2 shadow-lg">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-red-100">Base Ped Geometry Unavailable</p>
              <p className="text-[10px] text-red-300/90 mt-0.5">{meshError}</p>
              <p className="text-[10px] text-red-400 mt-1 font-mono">Use Tools &gt; GTA V Setup to extract base ped meshes.</p>
            </div>
          </div>
        )}

        {/* Navigation HUD Hint */}
        <div className="absolute bottom-2 left-2 pointer-events-none text-[10px] font-mono text-[#71717a] bg-[#18181b]/80 px-2 py-0.5 rounded border border-[#2d2d32]">
          Orbit: Left Drag | Pan: Right Drag | Zoom: Wheel
        </div>

        {/* Active Highlight Indicator Badge */}
        {selectedItem && (
          <div className="absolute top-2 right-2 pointer-events-none bg-[#1e1e21]/90 border border-[#3b82f6]/40 rounded px-2.5 py-1 text-[11px] shadow-lg flex items-center gap-1.5 font-mono">
            <span className="w-2 h-2 rounded-full bg-[#3b82f6] animate-pulse" />
            <span className="text-white font-medium">{selectedItem.slot}</span>
            <span className="text-[#a1a1aa]">#{selectedItem.drawable_index}</span>
          </div>
        )}
      </div>

      {/* Selected Item Detail Banner (only shown when an item is selected) */}
      {selectedItem && (
        <div className="p-2.5 border-t border-[#2d2d32] bg-[#18181b] text-[11px]">
          <div className="flex items-center justify-between">
            <div className="truncate mr-2">
              <span className="text-[#71717a] block text-[10px]">Active Component:</span>
              <span className="text-white font-mono font-medium truncate block">
                {selectedItem.drawable_file.filename}
              </span>
            </div>
            <div className="text-right shrink-0">
              <span className="text-[#71717a] block text-[10px]">Textures:</span>
              <span className="text-emerald-400 font-mono font-medium">
                {activeTexture ? `[${activeTexture.texture_letter}${activeTexture.label ? ` ${activeTexture.label}` : ''}] ` : ''}
                {selectedItem.textures.length} total ({activeTexture?.texture_type || 'diff'})
              </span>
              {liveSource && (
                <span
                  className={`block text-[10px] truncate max-w-[180px] ${liveError ? 'text-red-400' : 'text-sky-400'}`}
                  title={liveError ?? liveSource}
                >
                  {liveError ? 'Preview file error' : `Preview: ${liveSource.split(/[\\/]/).pop()}`}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
