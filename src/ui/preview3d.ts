/**
 * "3D 预览" modal. three.js is loaded only when the modal is first opened
 * (separate chunk), so the 2D editor stays light.
 */
import type { Store } from '../model/store';
import { renderBadge } from '../render/render';
import { BADGE_FACE } from '../render/geometry';
import { TIN_SIDE_DEPTH } from '../three/geometry3d';
import type { Viewer, ViewerInput } from '../three/viewer';
import { $, toast } from './dom';

const BG: Record<string, string> = { checkers: '#eeedf2', white: '#f6f6f8', dark: '#2a2833' };

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export class Preview3D {
  private viewer: Viewer | null = null;
  private loading: Promise<typeof import('../three/viewer')> | null = null;
  private lastFocus: HTMLElement | null = null;
  private readonly modal = $('modal3d');
  private readonly stage = $('m3dStage');

  constructor(private readonly store: Store) {
    store.subscribe(change => {
      if (this.viewer && change.kind === 'item' && store.selected?.id === change.id) {
        this.viewer.setFinish(store.selected.settings);
      }
    });
    $('view3d').addEventListener('click', () => void this.open());
    $('m3dClose').addEventListener('click', () => this.close());
    $('m3dReset').addEventListener('click', () => this.viewer?.resetView());
    $('m3dFlip').addEventListener('click', () => this.viewer?.flip());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.modal.hidden;
  }

  /** Print-only texture of the selected badge (public for tests). */
  input(): ViewerInput | null {
    const it = this.store.selected;
    if (!it) return null;
    const g = this.store.globals;
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    const dim = small ? 1024 : 2048;
    const bleed = it.settings.style === 'acrylic' ? 0 : Math.ceil(BADGE_FACE.w * TIN_SIDE_DEPTH) + 3;
    const c = document.createElement('canvas');
    c.width = c.height = dim;
    renderBadge(c.getContext('2d')!, { src: it.preview, settings: it.settings, colors: it.colors, globals: g, mark: this.store.mark, printOnly: true, bleed }, dim);
    let sidePrint: HTMLCanvasElement | undefined;
    if (it.settings.style !== 'acrylic' && g.copyrightEnabled) {
      sidePrint = document.createElement('canvas');
      sidePrint.width = sidePrint.height = dim;
      renderBadge(sidePrint.getContext('2d')!, {
        src: it.preview, settings: it.settings, colors: it.colors,
        globals: { ...g, copyrightEnabled: false }, mark: null, printOnly: true, bleed,
      }, dim);
    }
    let inkMask: HTMLCanvasElement | undefined;
    if (it.settings.style === 'acrylic') {
      inkMask = document.createElement('canvas');
      inkMask.width = inkMask.height = dim;
      renderBadge(inkMask.getContext('2d')!, { src: it.preview, settings: it.settings, colors: it.colors, globals: g, mark: this.store.mark, printOnly: true, inkMask: true }, dim);
    }
    return {
      print: c,
      sidePrint,
      inkMask,
      style: it.settings.style,
      finish: it.settings.style === 'acrylic' ? 'standard' : it.settings.finish,
      finishStrength: it.settings.style === 'acrylic' ? 0 : it.settings.finishStrength,
      radius: g.radius,
      hole: it.settings.acrylicHole,
      bevel: g.threeDEnabled ? g.bevel / 100 : 0,
      gloss: g.gloss / 100,
      background: BG[g.bg] ?? BG.checkers!,
    };
  }

  async open(): Promise<void> {
    const input = this.input();
    if (!input) return;
    if (!webglAvailable()) {
      toast('这个浏览器不支持 WebGL，无法打开 3D 预览');
      return;
    }
    this.lastFocus = document.activeElement as HTMLElement | null;
    this.modal.classList.toggle('is-acrylic', input.style === 'acrylic');
    this.modal.hidden = false;
    document.querySelector<HTMLElement>('main')!.inert = true;
    document.querySelector<HTMLElement>('header')!.inert = true;
    document.body.style.overflow = 'hidden';
    $('m3dTitle').textContent = `3D 预览 · ${this.store.selected?.name ?? ''}`;
    $('m3dClose').focus();
    $('m3dLoading').hidden = false;
    try {
      this.loading ??= import('../three/viewer');
      const mod = await this.loading;
      if (!this.isOpen) return;
      if (this.viewer) this.viewer.update(input);
      else this.viewer = mod.createViewer(this.stage, input);
      if (this.store.selected) this.viewer.setFinish(this.store.selected.settings);
      this.modal.dataset.ready = '1';
    } catch (err) {
      this.loading = null;
      toast('3D 预览加载失败：' + (err instanceof Error ? err.message : String(err)), 5000);
      this.close();
    } finally {
      $('m3dLoading').hidden = true;
    }
  }

  close(): void {
    if (this.modal.hidden) return;
    this.modal.hidden = true;
    document.querySelector<HTMLElement>('main')!.inert = false;
    document.querySelector<HTMLElement>('header')!.inert = false;
    delete this.modal.dataset.ready;
    document.body.style.overflow = '';
    // free the GPU while closed; reopening rebuilds in well under a second
    this.viewer?.dispose();
    this.viewer = null;
    this.lastFocus?.focus?.();
  }

  /** for tests */
  get info(): Viewer['info'] | null {
    return this.viewer?.info ?? null;
  }
}
