export type RGB = [number, number, number];

export type BadgeStyle = 'rounded' | 'square' | 'tilted' | 'acrylic';
export type OverlayMode = 'auto' | 'custom' | 'white' | 'black';
export type FitMode = 'cover' | 'contain';
export type PreviewBg = 'checkers' | 'white' | 'dark';
export type MarkMode = 'text' | 'logo';
export type MarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type MarkColorMode = 'white' | 'black' | 'custom';

/** Settings that belong to one artwork. Switching images never touches another item's values. */
export interface ItemSettings {
  style: BadgeStyle;
  finish: 'standard' | 'matte' | 'gloss' | 'holo';
  finishStrength: number;
  /** -30 … 30 degrees. Kept for every style but only applied to the tilted (旋转) badge. */
  rotation: number;
  /** 65 … 110 (%) size of the centre artwork panel. */
  artSize: number;
  acrylicHole: boolean;
  /** Acrylic print outline in design pixels; 0 disables it. */
  acrylicOutlineWidth: number;
  acrylicOutlineColor: string;
  /** 0 … 100 (%) */
  acrylicOutlineOpacity: number;
  /** -80 … 80 (%), darken/lighten only the artwork outside the main panel. */
  acrylicBackgroundBrightness: number;
  overlayMode: OverlayMode;
  /** #RRGGBB used when overlayMode === 'custom'. */
  overlayCustom: string;
  fit: FitMode;
  /** 75 … 180 (%): below 100 shrinks the panel, above 100 zooms within its crop. */
  zoom: number;
  /** -100 … 100, fraction of the available pan range in that axis. */
  offsetX: number;
  offsetY: number;
  /** Included in the display sheet and the zip. */
  exported: boolean;
}

/** Product-wide look settings shared by every badge (as in the v12 handoff). */
export interface GlobalSettings {
  radius: number;
  ring: number;
  outerZoom: number;
  overlayAlpha: number;
  gloss: number;
  threeDEnabled: boolean;
  bevel: number;
  depth: number;
  shadow: number;
  copyrightEnabled: boolean;
  markMode: MarkMode;
  markPosition: MarkPosition;
  markText: string;
  markSize: number;
  markColorMode: MarkColorMode;
  markColor: string;
  markLogoWidth: number;
  markOpacity: number;
  /** Inset from the selected horizontal edge; legacy key retained for saved work. */
  markRight: number;
  /** Inset from the selected vertical edge; legacy key retained for saved work. */
  markBottom: number;
  bg: PreviewBg;
  resolution: number;
  /** 展示拼图 columns: 0 = 自动 (balanced grid), otherwise 1 … 12. */
  sheetCols: number;
}

export interface ColorSamples {
  /** alpha-weighted mean of the whole image */
  sample: RGB;
  /** alpha-weighted mean of the centre */
  center: RGB;
  /** dominant chromatic hue bucket, or the centre mean when the image is mostly neutral */
  dominant: RGB;
}

/** Anything drawImage accepts, with its pixel size. */
export interface Drawable {
  source: CanvasImageSource;
  width: number;
  height: number;
}

export interface BadgeItem {
  id: string;
  name: string;
  isDemo: boolean;
  /** Original decoded size, after EXIF orientation. */
  naturalWidth: number;
  naturalHeight: number;
  /** Original file; full resolution is decoded from it only when exporting. */
  blob: Blob | null;
  /** ≤ PREVIEW_SHORT_SIDE proxy used for preview, sheet and colour sampling. */
  preview: Drawable;
  /** Small proxy for gallery tiles. */
  thumb: Drawable;
  colors: ColorSamples;
  settings: ItemSettings;
  /** Bumped on every change, used to invalidate cached tiles. */
  version: number;
}
