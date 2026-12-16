import React from "react";
import { Composition, type CalculateMetadataFunction } from "remotion";
import {
  REEL_DURATION_IN_FRAMES,
  REEL_FPS,
  reelDuration,
} from "./config";
import { RoamReel } from "./Reel";
import type { ReelProps } from "./types";

const defaultProps = (platform: ReelProps["platform"]): ReelProps => ({
  brandName: "Roam",
  platform,
  productName: "Your next favorite",
  productSrc: null,
  productKind: "image",
  adCardSrc: null,
  offer: null,
  cta: "Discover it",
  scenes: [
    { headline: "A detail worth noticing", caption: "Look closer" },
    { headline: "Made for everyday moments", caption: "Thoughtfully designed" },
    { headline: "See what makes it different", caption: "A closer look" },
    { headline: "Your next favorite", caption: "Discover it", closing: true },
  ],
});

/** Reel length follows the per-scene durations the renderer computed from the narration. */
const calculateReel: CalculateMetadataFunction<ReelProps> = ({ props }) => ({
  durationInFrames: reelDuration(props.sceneDurations),
});

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="InstagramReel"
      component={RoamReel}
      width={1080}
      height={1920}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("instagram")}
      calculateMetadata={calculateReel}
    />
    <Composition
      id="TikTokReel"
      component={RoamReel}
      width={1080}
      height={1920}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("tiktok")}
      calculateMetadata={calculateReel}
    />
    <Composition
      id="YouTubeShort"
      component={RoamReel}
      width={1080}
      height={1920}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("youtube")}
      calculateMetadata={calculateReel}
    />
    <Composition
      id="YouTubeLandscape"
      component={RoamReel}
      width={1280}
      height={720}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("youtube")}
      calculateMetadata={calculateReel}
    />
  </>
);
