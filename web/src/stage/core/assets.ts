import * as THREE from 'three'

export const STAGE_BASE = '/stage'

/** 贴图加载与缓存。同一张图只下载一次；加载失败时返回纯色占位，演出不中断。 */
export class Assets {
  private textures = new Map<string, Promise<THREE.Texture>>()
  private loader = new THREE.TextureLoader()
  anisotropy = 4
  /** 已完成 / 总数，用于载入进度。 */
  progress = { done: 0, total: 0 }
  onProgress?: (done: number, total: number) => void

  texture(path: string, options: { srgb?: boolean; repeat?: boolean; mipmaps?: boolean } = {}): Promise<THREE.Texture> {
    const url = path.startsWith('/') ? path : `${STAGE_BASE}/${path}`
    const cached = this.textures.get(url)
    if (cached) return cached
    this.progress.total++
    const pending = this.loader.loadAsync(url).then(texture => {
      texture.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace
      texture.anisotropy = this.anisotropy
      texture.generateMipmaps = options.mipmaps !== false
      texture.minFilter = texture.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
      if (options.repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.needsUpdate = true
      return texture
    }).catch(() => {
      this.textures.delete(url)
      return placeholder(options.srgb === false)
    }).finally(() => {
      this.progress.done++
      this.onProgress?.(this.progress.done, this.progress.total)
    })
    this.textures.set(url, pending)
    return pending
  }

  async json<T>(path: string): Promise<T | null> {
    try {
      const res = await fetch(`${STAGE_BASE}/${path}`)
      return res.ok ? await res.json() as T : null
    } catch {
      return null
    }
  }

  release(paths: string[]) {
    for (const path of paths) {
      const url = path.startsWith('/') ? path : `${STAGE_BASE}/${path}`
      const pending = this.textures.get(url)
      if (!pending) continue
      this.textures.delete(url)
      void pending.then(texture => texture.dispose())
    }
  }

  dispose() {
    for (const pending of this.textures.values()) void pending.then(texture => texture.dispose())
    this.textures.clear()
  }
}

/** 1×1 占位图：颜色贴图为透明，法线贴图为正面朝向。 */
export function placeholder(normal = false): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(normal ? [128, 128, 255, 255] : [0, 0, 0, 0]), 1, 1)
  texture.needsUpdate = true
  return texture
}

export function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx, width, height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.anisotropy = 4
  return texture
}
