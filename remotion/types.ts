export type ReelPlatform = "instagram" | "tiktok" | "youtube";
export type ReelAssetKind = "image" | "video";
export type ReelVisualStyle = "editorial" | "swiss" | "noir" | "bold";
export type ReelCreativeFormat =
  | "direct_response"
  | "ugc"
  | "product_demo"
  | "founder_story"
  | "social_proof"
  | "trend_remix"
  | "educational";

export type SceneLayout =
  | "hero"
  | "split"
  | "stat"
  | "end"
  | "ugc-cam"
  | "editorial-frame"
  | "kinetic-type"
  | "pip-demo"
  | "proof-quote"
  | "chapter-card";
export type SceneMotion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "push-up";
export type SceneTransition = "slide" | "fade" | "wipe" | "flip";

/** Art-directed visual system chosen per concept, not just a theme swap. */
export type ArtDirection =
  | "editorial-grid"
  | "signal"
  | "kinetic"
  | "documentary"
  | "swiss-chapter"
  | "end-card";

export interface ReelScene {
  headline: string;
  caption: string;
  accent?: string;
  closing?: boolean;
  /** Optional per-scene visual media override (enables multi-asset reels). */
  mediaSrc?: string | null;
  mediaKind?: ReelAssetKind;
  /** Timestamp offset in seconds for video inputs so each scene shows a distinct segment. */
  mediaStartSec?: number;
  /** Optional short kicker / chapter label shown inside template layouts. */
  kicker?: string;
  /** How the scene is composed. Chosen from the creative's format, style, and storyboard. */
  layout?: SceneLayout;
  /** Camera move applied to the product media. */
  motion?: SceneMotion;
  /** Transition used to enter this scene from the previous one. */
  transition?: SceneTransition;
  /** Adds handheld camera shake (UGC-style cuts). */
  shake?: boolean;
  /** Full art-direction recipe for this beat. */
  artDirection?: ArtDirection;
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
  /** Visual skin matching editorial / swiss / noir / bold. */
  visualStyle?: ReelVisualStyle;
  /** Creative format guiding layout choreography and chrome visibility. */
  creativeFormat?: ReelCreativeFormat;
  /** Optional hex palette extracted from product vision analysis. */
  brandColors?: string[];
  /** Whether to show top bar and progress bar chrome (disabled for native UGC/founder cuts). */
  showChrome?: boolean;
}
