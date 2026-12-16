export type ReelPlatform = "instagram" | "tiktok" | "youtube";
export type ReelAssetKind = "image" | "video";

export type SceneLayout = "hero" | "split" | "stat" | "end";
export type SceneMotion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "push-up";
export type SceneTransition = "slide" | "fade" | "wipe" | "flip";

export interface ReelScene {
  headline: string;
  caption: string;
  accent?: string;
  closing?: boolean;
  /** How the scene is composed. Chosen from the creative's storyboard. */
  layout?: SceneLayout;
  /** Camera move applied to the product media. */
  motion?: SceneMotion;
  /** Transition used to enter this scene from the previous one. */
  transition?: SceneTransition;
  /** Adds handheld camera shake (UGC-style cuts). */
  shake?: boolean;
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
