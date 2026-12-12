import React from "react";
import { Composition } from "remotion";
import {
  REEL_DURATION_IN_FRAMES,
  REEL_FPS,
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
    { headline: "A detail worth noticing", caption: "Look closer", shot: "Hero product shot", action: "Reveal the product", edit: "Clean cut" },
    { headline: "Made for everyday moments", caption: "Thoughtfully designed", shot: "Close product detail", action: "Show the material", edit: "Push in" },
    { headline: "See what makes it different", caption: "A closer look", shot: "Product in context", action: "Show its useful detail", edit: "Match cut" },
    { headline: "Your next favorite", caption: "Discover it", shot: "Branded end card", action: "Hold on the product", edit: "End card", closing: true },
  ],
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
    />
    <Composition
      id="TikTokReel"
      component={RoamReel}
      width={1080}
      height={1920}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("tiktok")}
    />
    <Composition
      id="YouTubeShort"
      component={RoamReel}
      width={1080}
      height={1920}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("youtube")}
    />
    <Composition
      id="YouTubeLandscape"
      component={RoamReel}
      width={1280}
      height={720}
      fps={REEL_FPS}
      durationInFrames={REEL_DURATION_IN_FRAMES}
      defaultProps={defaultProps("youtube")}
    />
  </>
);
