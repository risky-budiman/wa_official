<script lang="ts">
  // Full-screen photo viewer: zoom (buttons, mouse wheel, double-click/tap, pinch),
  // drag to pan while zoomed, keyboard (+ − 0 Esc), open original / download.
  import { X, ZoomIn, ZoomOut, RotateCcw, Download } from "lucide-svelte";

  let { src, alt = "Foto", onclose }: { src: string; alt?: string; onclose: () => void } = $props();

  const MIN = 1;
  const MAX = 6;
  const STEP = 1.5;

  let scale = $state(1);
  let tx = $state(0);
  let ty = $state(0);
  let stage = $state<HTMLDivElement | null>(null);
  let animate = $state(true);

  // Active pointers (mouse or fingers) for drag and pinch
  const pointers = new Map<number, { x: number; y: number }>();
  let dragStart: { x: number; y: number; tx: number; ty: number } | null = null;
  let pinchStart: { dist: number; scale: number; cx: number; cy: number; tx: number; ty: number } | null = null;
  let moved = false;
  let lastTap = 0;

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const percent = $derived(Math.round(scale * 100));

  function reset() {
    animate = true;
    scale = 1;
    tx = 0;
    ty = 0;
  }

  /** Zoom to `next`, keeping the point (px, py) — relative to the stage centre — still. */
  function zoomTo(next: number, px = 0, py = 0, smooth = true) {
    const s = clamp(next, MIN, MAX);
    if (s === MIN) return reset();
    const k = s / scale;
    animate = smooth;
    tx = px - (px - tx) * k;
    ty = py - (py - ty) * k;
    scale = s;
  }

  function pointFromEvent(e: { clientX: number; clientY: number }) {
    const r = stage!.getBoundingClientRect();
    return { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
  }

  // Wheel needs a non-passive listener so the page behind does not scroll
  $effect(() => {
    const el = stage;
    if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const p = pointFromEvent(e);
    zoomTo(scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2), p.x, p.y, false);
  }

  function onDblClick(e: MouseEvent) {
    const p = pointFromEvent(e);
    if (scale > 1) reset();
    else zoomTo(2.5, p.x, p.y);
  }

  function onPointerDown(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    animate = false;
    if (pointers.size === 1) {
      dragStart = { x: e.clientX, y: e.clientY, tx, ty };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const c = pointFromEvent({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale, cx: c.x, cy: c.y, tx, ty };
      dragStart = null;
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchStart && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const s = clamp((pinchStart.scale * Math.hypot(a.x - b.x, a.y - b.y)) / pinchStart.dist, MIN, MAX);
      const k = s / pinchStart.scale;
      tx = pinchStart.cx - (pinchStart.cx - pinchStart.tx) * k;
      ty = pinchStart.cy - (pinchStart.cy - pinchStart.ty) * k;
      scale = s;
      moved = true;
    } else if (dragStart && scale > 1) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      tx = dragStart.tx + dx;
      ty = dragStart.ty + dy;
    }
  }

  function onPointerUp(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) {
      dragStart = null;
      animate = true;
      if (scale <= 1.01) reset();
      // Double-tap on touch screens
      if (e.pointerType === "touch" && !moved) {
        const now = Date.now();
        if (now - lastTap < 300) {
          onDblClick(e);
          lastTap = 0;
        } else lastTap = now;
      }
    } else if (pointers.size === 1) {
      const [p] = [...pointers.values()];
      dragStart = { x: p.x, y: p.y, tx, ty };
    }
  }

  /** Click on the dark backdrop (not after a drag) closes the viewer when not zoomed */
  function onStageClick(e: MouseEvent) {
    if (moved) return;
    if (e.target === stage && scale === 1) onclose();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") onclose();
    else if (e.key === "+" || e.key === "=") zoomTo(scale * STEP);
    else if (e.key === "-" || e.key === "_") zoomTo(scale / STEP);
    else if (e.key === "0") reset();
  }

  async function download() {
    try {
      const res = await fetch(src);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
      a.href = url;
      a.download = `foto-${Date.now()}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      window.open(src, "_blank", "noopener");
    }
  }

  const btn =
    "flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
</script>

<svelte:window onkeydown={onKey} />

<div class="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Pratinjau foto">
  <!-- Toolbar -->
  <div class="flex items-center justify-between gap-2 px-3 py-2 sm:px-4">
    <span class="text-sm text-white/70 tabular-nums">{percent}%</span>
    <div class="flex items-center gap-1">
      <button type="button" class={btn} onclick={() => zoomTo(scale / STEP)} disabled={scale <= MIN} title="Perkecil (−)" aria-label="Perkecil">
        <ZoomOut class="h-5 w-5" />
      </button>
      <button type="button" class={btn} onclick={() => zoomTo(scale * STEP)} disabled={scale >= MAX} title="Perbesar (+)" aria-label="Perbesar">
        <ZoomIn class="h-5 w-5" />
      </button>
      <button type="button" class={btn} onclick={reset} disabled={scale === 1 && tx === 0 && ty === 0} title="Ukuran awal (0)" aria-label="Ukuran awal">
        <RotateCcw class="h-5 w-5" />
      </button>
      <span class="mx-1 h-6 w-px bg-white/20"></span>
      <button type="button" class={btn} onclick={download} title="Unduh foto" aria-label="Unduh foto">
        <Download class="h-5 w-5" />
      </button>
      <button type="button" class={btn} onclick={onclose} title="Tutup (Esc)" aria-label="Tutup">
        <X class="h-6 w-6" />
      </button>
    </div>
  </div>

  <!-- Stage -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={stage}
    class="relative flex flex-1 touch-none items-center justify-center overflow-hidden select-none {scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}"
    ondblclick={onDblClick}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onclick={onStageClick}
  >
    <img
      {src}
      {alt}
      draggable="false"
      class="pointer-events-none max-h-full max-w-full object-contain shadow-2xl {animate ? 'transition-transform duration-150 ease-out' : ''}"
      style="transform: translate({tx}px, {ty}px) scale({scale});"
    />
  </div>

  <p class="pb-3 text-center text-xs text-white/50">
    Scroll atau cubit untuk zoom · klik dua kali untuk perbesar · seret untuk menggeser
  </p>
</div>
