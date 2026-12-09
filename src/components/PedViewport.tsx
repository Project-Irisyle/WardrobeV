import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { ClothItem, ComponentSlot, PedGender } from '../types/cloth';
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
} from 'lucide-react';

interface PedViewportProps {
  selectedItem: ClothItem | null;
  selectedTextureIndex?: number;
  selectedGender: PedGender;
  onGenderChange?: (gender: PedGender) => void;
  isPoppedOut: boolean;
  isNativeWindow?: boolean;
  onTogglePopOut: () => void;
  onClose?: () => void;
  /** PNG data URL painted onto the clothing mesh instead of its own texture (Texture Studio). */
  clothingTextureOverride?: string | null;
  /** Hide the title bar's dock / gender controls (when embedded in another tool). */
  compact?: boolean;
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

export const PedViewport: React.FC<PedViewportProps> = ({
  selectedItem,
  selectedTextureIndex = 0,
  selectedGender,
  onGenderChange,
  isPoppedOut,
  isNativeWindow = false,
  onTogglePopOut,
  onClose,
  clothingTextureOverride = null,
  compact = false,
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
  // Group holding active clothing meshes
  const clothingGroupRef = useRef<THREE.Group>(new THREE.Group());
  const clothingTexturesRef = useRef<Map<number, THREE.Texture>>(new Map());
  const clothingNormalsRef = useRef<Map<number, THREE.Texture>>(new Map());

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
  const displayRef = useRef({ showTextures, isWireframe, slot: selectedItem?.slot as string | undefined });
  displayRef.current = { showTextures, isWireframe, slot: selectedItem?.slot };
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
      renderer.dispose();
      mount.replaceChildren();
    };
  }, []);

  // Update base mesh part visibility based on selected component slot
  const updateBaseMeshVisibility = useCallback((slot?: string | null) => {
    baseMeshesRef.current.forEach((mesh) => {
      mesh.visible = true;
    });
    if (!slot) return;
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

      // Hide conflicting base parts if an item is currently selected
      updateBaseMeshVisibility(displayRef.current.slot);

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

  // Load the clothing mesh only when the selected drawable / texture file changes.
  const selectedSlot = selectedItem?.slot;
  const yddPath = selectedItem?.drawable_file?.path ?? null;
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

    updateBaseMeshVisibility(selectedSlot);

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

            let clothTex: THREE.Texture | null = null;
            if (part.textureDataUrl) {
              try {
                clothTex = textureLoader.load(part.textureDataUrl);
                clothTex.colorSpace = THREE.SRGBColorSpace;
                clothTex.wrapS = THREE.RepeatWrapping;
                clothTex.wrapT = THREE.RepeatWrapping;
                clothingTexturesRef.current.set(partIdx, clothTex);
              } catch { }
            }

            let clothNorm: THREE.Texture | null = null;
            if (part.normalDataUrl) {
              try {
                clothNorm = textureLoader.load(part.normalDataUrl);
                clothNorm.colorSpace = THREE.NoColorSpace;
                clothNorm.wrapS = THREE.RepeatWrapping;
                clothNorm.wrapT = THREE.RepeatWrapping;
                clothingNormalsRef.current.set(partIdx, clothNorm);
              } catch { }
            }

            const mat = new THREE.MeshStandardMaterial({
              map: showTextures ? clothTex : null,
              normalMap: clothNorm,
              normalScale: new THREE.Vector2(0.85, -0.85),
              color: showTextures && clothTex ? 0xffffff : 0x3b82f6,
              roughness: 0.92,
              metalness: 0.0,
              wireframe: isWireframe,
              side: THREE.DoubleSide,
            });

            const clothMesh = new THREE.Mesh(geo, mat);
            clothMesh.castShadow = true;
            clothMesh.receiveShadow = true;
            clothingGroup.add(clothMesh);

            clothVerts += part.positions.length / 3;
            clothTris += part.indices.length / 3;
          });

          // Re-assert hiding conflicting base parts
          updateBaseMeshVisibility(selectedSlot);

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
      const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (mat) {
        const clothTex = clothingTexturesRef.current.get(idx);
        if (showTextures && clothTex) {
          mat.map = clothTex;
          mat.color.set(0xffffff);
        } else {
          mat.map = null;
          mat.color.set(0x3b82f6);
        }
        mat.needsUpdate = true;
      }
    });
  }, [showTextures, selectedGender]);

  // Texture Studio live preview: swap the clothing texture without reloading the mesh.
  const overrideTexRef = useRef<THREE.Texture | null>(null);
  useEffect(() => {
    const applyMap = (tex: THREE.Texture | null) => {
      clothingGroupRef.current.children.forEach((child, idx) => {
        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (!mat) return;
        const map = tex ?? (displayRef.current.showTextures ? clothingTexturesRef.current.get(idx) ?? null : null);
        mat.map = map;
        mat.color.set(map ? 0xffffff : 0x3b82f6);
        mat.needsUpdate = true;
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
        </div>
      </div>

      {/* Three.js Canvas Container */}
      <div className="flex-1 w-full relative cursor-grab active:cursor-grabbing overflow-hidden min-h-[280px]">
        {/* Dedicated mount point for Three.js canvas (ZERO React children) */}
        <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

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
                {activeTexture ? `[${activeTexture.texture_letter}] ` : ''}
                {selectedItem.textures.length} total ({activeTexture?.texture_type || 'diff'})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
