export type ReelPlatform = "instagram" | "tiktok" | "youtube";
export type ReelAssetKind = "image" | "video";

export interface ReelScene {
  headline: string;
  caption: string;
  shot: string;
  action: string;
  edit: string;
  accent?: string;
  closing?: boolean;
}

export interface ReelProps extends Record<string, unknown> {
  brandName: string;
  platform: ReelPlatform;
  productName: string;
  productSrc: string | null;
  productKind: ReelAssetKind;
  adCardSrc: string | null;
  offer: string | null;
  cta: string;
  scenes: ReelScene[];
  /** Per-scene length in frames, sized to the narration. Defaults to a fixed layout. */
  sceneDurations?: number[];
}
