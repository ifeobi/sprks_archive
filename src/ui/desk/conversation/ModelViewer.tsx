"use client";

/* ═══ ModelViewer — live in-app 3D viewer ═══
   Opens a model attachment as a rotatable WebGL canvas inside the full-screen
   AttachmentViewer: drag to orbit, scroll to zoom, right-drag / two-finger to
   pan. The atelier (Dima) reviews a client's or bench's CAD/print file without
   leaving SPRKS. Handles mesh formats (STL · glTF/GLB · OBJ · PLY · 3MF · FBX ·
   Collada), Rhino (3DM), and true engineering CAD (STEP · IGES).

   COST DISCIPLINE — everything heavy is loaded with dynamic import() the first
   time a model is OPENED, never on the conversation feed:
     • three.js + OrbitControls + the one loader the file needs → dynamic import
     • rhino3dm (≈2.6 MB wasm)  → fetched by 3DMLoader from the VENDORED
       /public/rhino3dm/ (setLibraryPath), never a CDN.
     • occt-import-js (≈7.6 MB wasm, OpenCascade) → tessellates STEP/IGES B-rep
       to a mesh in-browser, from the VENDORED /public/occt-import-js/ (locateFile).
   A model in the feed shows only a cube chip — none of this loads until open.

   Honest ceiling: if a file fails to fetch/parse (corrupt, unsupported Rhino
   revision, network), it falls back to the same Download / Open-in-tab card the
   rest of the viewer uses — never a blank canvas. */

import { useEffect, useRef, useState } from "react";
import type * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Rhino3dmLoader } from "three/examples/jsm/loaders/3DMLoader.js";
import type { OcctModule } from "occt-import-js";
import type { Attachment } from "@/data/conversations";
import { attDownloadHref, attName, formatBytes } from "@/ui/desk/conversation/AttachmentCard";

type Phase = "loading" | "ready" | "error";

/* A model to render, decoupled from the inbox Attachment shape so non-inbox hosts
   (the Google Drive picker's "Open in SPRKS") can feed a file whose bytes come from
   a same-origin route. `url` is where the bytes are fetched (a signed URL or the
   Drive byte route); name/mimeType drive the loader pick + the fallback card. */
export interface ModelSource {
  url: string | null;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}

/** Normalise an inbox Attachment into a ModelSource (back-compat for the viewer's
    original `att` prop). */
function sourceFromAtt(att: Attachment): ModelSource {
  return {
    url: attDownloadHref(att),
    name: attName(att),
    mimeType: (att as Attachment & { mimeType?: string }).mimeType,
    sizeBytes: att.sizeBytes ?? undefined,
  };
}

function extOf(name: string): string {
  const n = name.toLowerCase();
  return n.includes(".") ? n.slice(n.lastIndexOf(".") + 1) : "";
}

/* Which loader a model needs — by EXTENSION first, then MIME (a worker file may
   arrive mime-classified without the matching extension). Anything not recognised
   as a known mesh/CAD format defaults to STL. three.js ships every one of these
   loaders, so no new dependency. */
type ModelFormat = "gltf" | "3dm" | "obj" | "ply" | "3mf" | "fbx" | "dae" | "step" | "iges" | "stl";
function modelFormat(src: { name: string; mimeType?: string }): ModelFormat {
  const ext = extOf(src.name);
  const mime = (src.mimeType ?? "").toLowerCase();
  if (ext === "glb" || ext === "gltf" || mime === "model/gltf-binary" || mime === "model/gltf+json") return "gltf";
  if (ext === "3dm" || mime === "model/3dm" || mime === "model/vnd.rhino") return "3dm";
  if (ext === "obj" || mime === "model/obj") return "obj";
  if (ext === "ply") return "ply";
  if (ext === "3mf" || mime === "model/3mf") return "3mf";
  if (ext === "fbx") return "fbx";
  if (ext === "dae" || mime === "model/vnd.collada+xml") return "dae";
  if (ext === "step" || ext === "stp" || mime === "model/step" || mime === "application/step" || mime === "application/x-step") return "step";
  if (ext === "iges" || ext === "igs" || mime === "model/iges" || mime === "application/iges") return "iges";
  return "stl";
}

/* occt-import-js (OpenCascade → wasm) loaded ONCE per session, lazily, the first
   time a STEP/IGES opens. locateFile points the loader at the VENDORED public
   wasm (never a CDN) — the local-path discipline is the security guarantee, since
   occt tessellates one self-contained byte buffer with no external resource fetch
   (so unlike the mesh loaders it needs no LoadingManager URL sandbox). */
const OCCT_MAX_BYTES = 64 * 1024 * 1024; // bail to Download on a hostile / huge CAD file
let occtPromise: Promise<OcctModule> | undefined;
function initOcct(): Promise<OcctModule> {
  if (!occtPromise) {
    occtPromise = import("occt-import-js").then((m) =>
      m.default({ locateFile: (path) => (path.endsWith(".wasm") ? "/occt-import-js/occt-import-js.wasm" : path) }),
    );
  }
  return occtPromise;
}

/* Honest fallback card — mirrors the viewer's generic undecodable panel so a
   model that can't render still offers Download + Open-in-tab. Driven by a plain
   {name, sizeBytes, href} so it serves both an inbox Attachment and a Drive file. */
function ModelFallback({
  name,
  sizeBytes,
  href,
  reason,
}: {
  name: string;
  sizeBytes?: number;
  href: string | null;
  reason: string;
}) {
  return (
    <div className="text-center px-6 py-10 bg-white rounded-lg shadow-2xl">
      <div className="w-16 h-16 rounded-xl bg-indigo-50 grid place-items-center mx-auto mb-3 text-indigo-400">
        <svg width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.2" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 2l6 3v6l-6 3-6-3V5z" />
          <path d="M2 5l6 3 6-3M8 8v7" />
        </svg>
      </div>
      <div className="text-[13px] font-medium text-gray-800 break-all max-w-[360px] mx-auto">{name}</div>
      <div className="text-[11px] text-gray-400 mt-0.5">3D model · {formatBytes(sizeBytes)} · {reason}</div>
      {href && (
        <div className="mt-3 flex items-center justify-center gap-2">
          <a href={href} download={name} className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50">
            Download
          </a>
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-block text-[11px] px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50">
            Open in new tab
          </a>
        </div>
      )}
    </div>
  );
}

/* Open a 3D model in a live WebGL canvas. Accepts EITHER an inbox `att` (its
   original caller) OR a generic `source` (the Drive picker's "Open in SPRKS",
   whose bytes come from the same-origin Drive byte route). */
export function ModelViewer({ att, source }: { att?: Attachment; source?: ModelSource }) {
  const src: ModelSource = source ?? (att ? sourceFromAtt(att) : { url: null, name: "file" });
  const href = src.url;
  const fmt = modelFormat(src);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  /* "drag to rotate" hint shown until the first interaction. */
  const [hint, setHint] = useState(true);

  useEffect(() => {
    if (!href) {
      setPhase("error");
      return;
    }
    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let scene: THREE.Scene | undefined;
    let rhinoLoader: Rhino3dmLoader | undefined;
    const cleanups: Array<() => void> = [];

    (async () => {
      try {
        const THREE_NS = await import("three");
        const { OrbitControls: OrbitControlsCtor } = await import(
          "three/examples/jsm/controls/OrbitControls.js"
        );

        /* Fetch the raw bytes from the signed/usable URL. */
        const res = await fetch(href);
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const buf = await res.arrayBuffer();
        if (disposed) return;

        /* UNTRUSTED-CONTENT SANDBOX: every loader that can resolve resource URLs
           (glTF / Collada / FBX / 3MF textures) gets a LoadingManager that allows
           ONLY embedded data: URIs and the loader's own in-memory blob: URLs, and
           rewrites every external/relative URL to an empty data: URL — so a crafted
           inbound attachment can never fetch out (beacon / probe internal hosts) on
           preview. (The glTF P1: GLTFLoader would otherwise fetch external URIs.)
           Self-contained files keep their embedded textures (blob:); external ones
           render degraded or fall back to Download, but never phone home. */
        const sandbox = new THREE_NS.LoadingManager();
        sandbox.setURLModifier((url) => (/^(?:data:|blob:)/i.test(url) ? url : "data:,"));
        const stdMaterial = () =>
          new THREE_NS.MeshStandardMaterial({ color: 0xb9bcc6, metalness: 0.25, roughness: 0.55 });
        const asText = () => new TextDecoder().decode(buf);

        /* Build the renderable object — one branch per format. three ships every
           loader (no new dep). OBJ/Collada parse text; PLY → geometry (wrap in a
           mesh); 3MF/FBX parse the binary; glTF/3DM are async. */
        let object: THREE.Object3D;
        if (fmt === "gltf") {
          const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
          const loader = new GLTFLoader(sandbox); // sniffs the magic → .glb + self-contained .gltf
          object = await new Promise<THREE.Object3D>((resolve, reject) => {
            loader.parse(buf, "", (gltf) => resolve(gltf.scene), reject);
          });
        } else if (fmt === "3dm") {
          const { Rhino3dmLoader: RhinoCtor } = await import("three/examples/jsm/loaders/3DMLoader.js");
          rhinoLoader = new RhinoCtor();
          rhinoLoader.setLibraryPath("/rhino3dm/"); // vendored js + wasm, never a CDN
          const loader = rhinoLoader;
          object = await new Promise<THREE.Object3D>((resolve, reject) => {
            loader.parse(buf, (result) => resolve(result as THREE.Object3D), reject);
          });
        } else if (fmt === "obj") {
          const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
          object = new OBJLoader(sandbox).parse(asText()); // geometry only — a sibling .mtl is never fetched
        } else if (fmt === "ply") {
          const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
          const geometry = new PLYLoader(sandbox).parse(buf);
          geometry.computeVertexNormals();
          object = new THREE_NS.Mesh(geometry, stdMaterial());
        } else if (fmt === "3mf") {
          const { ThreeMFLoader } = await import("three/examples/jsm/loaders/3MFLoader.js");
          object = new ThreeMFLoader(sandbox).parse(buf); // resources live inside the .3mf zip
        } else if (fmt === "fbx") {
          const { FBXLoader } = await import("three/examples/jsm/loaders/FBXLoader.js");
          object = new FBXLoader(sandbox).parse(buf, ""); // detects binary vs ASCII FBX itself
        } else if (fmt === "dae") {
          const { ColladaLoader } = await import("three/examples/jsm/loaders/ColladaLoader.js");
          const collada = new ColladaLoader(sandbox).parse(asText(), "");
          if (!collada?.scene) throw new Error("collada parse failed");
          object = collada.scene;
        } else if (fmt === "step" || fmt === "iges") {
          /* True engineering CAD (STEP / IGES) — B-rep, not a mesh. occt-import-js
             tessellates the solids to triangles in-browser, then we build a THREE
             Group of meshes (one per solid / face-group) the same way PLY/STL wrap
             loader geometry. No external fetch → no sandbox; the local wasm path is
             the guarantee. A huge / hostile file bails to the Download card. */
          if (buf.byteLength > OCCT_MAX_BYTES) throw new Error("CAD file too large for in-browser tessellation");
          const occt = await initOcct();
          if (disposed) return;
          const data = new Uint8Array(buf);
          const result = fmt === "step" ? occt.ReadStepFile(data, null) : occt.ReadIgesFile(data, null);
          if (!result?.success || !result.meshes?.length) throw new Error("CAD tessellation failed");
          const group = new THREE_NS.Group();
          for (const m of result.meshes) {
            const pos = m.attributes?.position?.array;
            if (!pos?.length) continue;
            const geometry = new THREE_NS.BufferGeometry();
            geometry.setAttribute("position", new THREE_NS.Float32BufferAttribute(pos, 3));
            const norm = m.attributes?.normal?.array;
            if (norm && norm.length === pos.length) geometry.setAttribute("normal", new THREE_NS.Float32BufferAttribute(norm, 3));
            if (m.index?.array?.length) geometry.setIndex(m.index.array);
            if (!norm?.length) geometry.computeVertexNormals();
            group.add(new THREE_NS.Mesh(geometry, stdMaterial()));
          }
          if (!group.children.length) throw new Error("CAD tessellation produced no geometry");
          object = group;
        } else {
          const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
          const geometry = new STLLoader().parse(buf);
          geometry.computeVertexNormals(); // STL files seldom carry normals
          object = new THREE_NS.Mesh(geometry, stdMaterial());
        }
        if (disposed) return;

        const mount = mountRef.current;
        if (!mount) return;
        const width = mount.clientWidth || 640;
        const height = mount.clientHeight || 480;

        scene = new THREE_NS.Scene();

        /* Lighting: a hemisphere fill (sky/ground) + a key directional + a soft
           rim so silhouettes and facets both read on a plain background. */
        scene.add(new THREE_NS.HemisphereLight(0xffffff, 0x4a4a55, 1.15));
        const key = new THREE_NS.DirectionalLight(0xffffff, 1.5);
        key.position.set(1, 1.6, 1.2);
        scene.add(key);
        const rim = new THREE_NS.DirectionalLight(0xffffff, 0.55);
        rim.position.set(-1.2, -0.4, -1);
        scene.add(rim);

        /* Auto-center: shift the model so its bounding-box centre sits at the
           origin, then frame the camera to the bounding sphere. Bake the world
           matrix first so a nested glTF hierarchy measures correctly. */
        object.updateMatrixWorld(true);
        const box = new THREE_NS.Box3().setFromObject(object);
        const size = box.getSize(new THREE_NS.Vector3());
        const center = box.getCenter(new THREE_NS.Vector3());
        object.position.sub(center);
        scene.add(object);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const fov = 45;
        const camera = new THREE_NS.PerspectiveCamera(
          fov,
          width / height,
          maxDim / 100,
          maxDim * 100,
        );
        const dist = (maxDim / 2 / Math.tan((fov * Math.PI) / 360)) * 1.7;
        camera.position.set(dist * 0.65, dist * 0.5, dist);
        camera.lookAt(0, 0, 0);

        renderer = new THREE_NS.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        mount.appendChild(renderer.domElement);

        controls = new OrbitControlsCtor(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.target.set(0, 0, 0);
        controls.update();

        /* Gentle auto-spin until the first user interaction, then it stops and
           the model holds wherever the operator left it. */
        let spinning = true;
        const stopSpin = () => {
          spinning = false;
          setHint(false);
        };
        controls.addEventListener("start", stopSpin);

        const resize = () => {
          const w = mount.clientWidth;
          const h = mount.clientHeight;
          if (!w || !h || !renderer) return;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        };
        const ro = new ResizeObserver(resize);
        ro.observe(mount);
        cleanups.push(() => ro.disconnect());

        if (!disposed) setPhase("ready");

        const animate = () => {
          /* Bail the instant teardown flips `disposed` — guarantees no frame
             renders on a disposed renderer / lost GL context, and kills the
             loop even on a fast remount. */
          if (disposed) return;
          raf = requestAnimationFrame(animate);
          if (spinning) object.rotation.y += 0.005;
          controls?.update();
          renderer?.render(scene as THREE.Scene, camera);
        };
        animate();
      } catch {
        if (!disposed) setPhase("error");
      }
    })();

    /* Full WebGL teardown on unmount / paging to another file — dispose the
       geometry, materials, controls, Rhino workers and the GL context so the
       filmstrip can't leak contexts as the operator flips through a thread. */
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      cleanups.forEach((fn) => {
        try {
          fn();
        } catch {
          /* noop */
        }
      });
      try {
        controls?.dispose();
      } catch {
        /* noop */
      }
      try {
        rhinoLoader?.dispose();
      } catch {
        /* noop */
      }
      try {
        /* Dispose a material AND its textures — a textured FBX/Collada/3MF/glTF
           otherwise leaks GPU texture memory as the operator pages through a
           thread (each model's maps stay resident until the context dies). */
        const disposeMat = (m: THREE.Material | undefined) => {
          if (!m) return;
          for (const k of Object.keys(m)) {
            const v = (m as unknown as Record<string, unknown>)[k];
            if (v && (v as { isTexture?: boolean }).isTexture) {
              try { (v as THREE.Texture).dispose(); } catch { /* noop */ }
            }
          }
          try { m.dispose(); } catch { /* noop */ }
        };
        scene?.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          mesh.geometry?.dispose?.();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach(disposeMat);
          else disposeMat(mat as THREE.Material | undefined);
        });
      } catch {
        /* noop */
      }
      try {
        if (renderer) {
          renderer.dispose();
          renderer.forceContextLoss?.();
          renderer.domElement?.remove();
        }
      } catch {
        /* noop */
      }
    };
  }, [href, fmt]);

  if (!href) return <ModelFallback name={src.name} sizeBytes={src.sizeBytes} href={null} reason="still processing — preview soon" />;
  if (phase === "error") return <ModelFallback name={src.name} sizeBytes={src.sizeBytes} href={href} reason="couldn't load this 3D file" />;

  return (
    <div
      className="relative bg-white rounded-lg shadow-2xl overflow-hidden"
      style={{ width: "min(960px, 100%)", height: "100%" }}
    >
      <div ref={mountRef} className="w-full h-full" style={{ minHeight: 320, cursor: "grab" }} />
      {phase === "loading" && (
        <div className="absolute inset-0 grid place-items-center bg-white">
          <div className="flex flex-col items-center gap-2 text-gray-400">
            <svg width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.1" viewBox="0 0 16 16" className="animate-pulse" aria-hidden="true">
              <path d="M8 2l6 3v6l-6 3-6-3V5z" />
              <path d="M2 5l6 3 6-3M8 8v7" />
            </svg>
            <span className="text-[11.5px]">Loading 3D model…</span>
          </div>
        </div>
      )}
      {phase === "ready" && hint && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 text-[11px] text-gray-600 bg-white/85 border border-gray-200 rounded-full px-3 py-1 pointer-events-none shadow-sm">
          Drag to rotate · scroll to zoom
        </div>
      )}
    </div>
  );
}
