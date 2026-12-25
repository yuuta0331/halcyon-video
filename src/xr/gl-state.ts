// Save/restore WebGL pixel-store + texture bindings around raw compositor
// uploads so Three.js renderer state is not left corrupted.
//
// NEVER call renderer.resetState() from here (or from anywhere that can run
// inside an XR animation frame). three binds the XR projection layer's render
// target BEFORE it invokes our frame callback; resetState() forgets that
// target and binds framebuffer null, so the following render() draws the eye
// views into the page canvas and the headset shows a black / stale frame. On a
// Quest that hit every frame that streamed a poster, i.e. whenever the player
// moved. Every helper here instead leaves three's own cache truthful.

export interface GlSnapshot {
  texture2D: WebGLTexture | null;
  activeTexture: number;
  unpackFlipY: boolean;
  unpackPremultiply: boolean;
  unpackAlignment: number;
  unpackRowLength: number | null;
  unpackSkipRows: number | null;
  unpackSkipPixels: number | null;
}

type PixelStoreRenderer = {
  state?: unknown;
};

/**
 * Bind a texture for a raw upload through three's binding cache when there is
 * one, so the renderer knows about it and no blanket state reset is needed.
 */
export function bindUploadTexture(
  renderer: PixelStoreRenderer | null,
  gl: WebGLRenderingContext,
  target: number,
  texture: WebGLTexture,
): void {
  const state = renderer?.state as {
    bindTexture?: (target: number, texture: WebGLTexture) => void;
  } | undefined;
  if (state && typeof state.bindTexture === 'function') {
    state.bindTexture(target, texture);
    return;
  }
  gl.bindTexture(target, texture);
}

/** Release the binding made by bindUploadTexture on the same texture unit. */
export function unbindUploadTexture(
  renderer: PixelStoreRenderer | null,
  gl: WebGLRenderingContext,
  target: number,
): void {
  const state = renderer?.state as { unbindTexture?: () => void } | undefined;
  if (state && typeof state.unbindTexture === 'function') {
    state.unbindTexture();
    return;
  }
  gl.bindTexture(target, null);
}

export function pixelStorei(
  renderer: PixelStoreRenderer | null,
  gl: WebGLRenderingContext,
  pname: number,
  value: number,
): void {
  const state = renderer?.state as { pixelStorei?: (pname: number, value: number) => void } | undefined;
  if (state && typeof state.pixelStorei === 'function') {
    state.pixelStorei(pname, value);
    return;
  }
  gl.pixelStorei(pname, value);
}

export function snapshotGlTextureState(gl: WebGLRenderingContext): GlSnapshot {
  const gl2 = gl as WebGL2RenderingContext;
  const webgl2Unpack = typeof gl2.UNPACK_ROW_LENGTH === 'number';
  return {
    texture2D: gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null,
    activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE) as number,
    unpackFlipY: !!gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
    unpackPremultiply: !!gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
    unpackAlignment: gl.getParameter(gl.UNPACK_ALIGNMENT) as number,
    unpackRowLength: webgl2Unpack ? gl.getParameter(gl2.UNPACK_ROW_LENGTH) as number : null,
    unpackSkipRows: webgl2Unpack ? gl.getParameter(gl2.UNPACK_SKIP_ROWS) as number : null,
    unpackSkipPixels: webgl2Unpack ? gl.getParameter(gl2.UNPACK_SKIP_PIXELS) as number : null,
  };
}

// The raw call undoes whatever the upload did behind three's back; the tracked
// one brings three's cache to the same value (a no-op when it never moved).
function restorePixelStore(
  renderer: PixelStoreRenderer | null | undefined,
  gl: WebGLRenderingContext,
  pname: number,
  value: number,
): void {
  gl.pixelStorei(pname, value);
  if (renderer) pixelStorei(renderer, gl, pname, value);
}

export function restoreGlTextureState(
  gl: WebGLRenderingContext,
  snap: GlSnapshot,
  renderer?: PixelStoreRenderer | null,
): void {
  gl.activeTexture(snap.activeTexture);
  gl.bindTexture(gl.TEXTURE_2D, snap.texture2D);
  const gl2 = gl as WebGL2RenderingContext;
  restorePixelStore(renderer, gl, gl.UNPACK_FLIP_Y_WEBGL, snap.unpackFlipY ? 1 : 0);
  restorePixelStore(renderer, gl, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, snap.unpackPremultiply ? 1 : 0);
  restorePixelStore(renderer, gl, gl.UNPACK_ALIGNMENT, snap.unpackAlignment);
  if (snap.unpackRowLength != null) restorePixelStore(renderer, gl, gl2.UNPACK_ROW_LENGTH, snap.unpackRowLength);
  if (snap.unpackSkipRows != null) restorePixelStore(renderer, gl, gl2.UNPACK_SKIP_ROWS, snap.unpackSkipRows);
  if (snap.unpackSkipPixels != null) restorePixelStore(renderer, gl, gl2.UNPACK_SKIP_PIXELS, snap.unpackSkipPixels);
}

export function withRestoredGlTextureState(
  gl: WebGLRenderingContext,
  fn: () => void,
  renderer?: PixelStoreRenderer | null,
): { ok: boolean; error: string | null } {
  const snap = snapshotGlTextureState(gl);
  try {
    fn();
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    restoreGlTextureState(gl, snap, renderer);
  }
}
