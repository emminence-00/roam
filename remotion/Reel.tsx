import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { wipe } from "@remotion/transitions/wipe";
import {
  REEL_SCENE_DURATION_IN_FRAMES,
  REEL_TRANSITION_DURATION_IN_FRAMES,
} from "./config";
import type { ReelProps, ReelScene as ReelSceneData } from "./types";

const PALETTE = {
  instagram: { accent: "#D8B4FE", secondary: "#FB7185" },
  tiktok: { accent: "#67E8F9", secondary: "#F472B6" },
  youtube: { accent: "#FCA5A5", secondary: "#F87171" },
} as const;
const WIPE_DIRECTIONS = ["from-right", "from-bottom", "from-left"] as const;

const ReelScene: React.FC<{
  data: ReelSceneData;
  index: number;
  props: ReelProps;
}> = ({ data, index, props }) => {
  const frame = useCurrentFrame();
  const { fps, height, width } = useVideoConfig();
  const vertical = height > width;
  const palette = PALETTE[props.platform];
  const shotDirection = `${data.shot} ${data.action}`.toLowerCase();
  const detailShot = /\b(macro|close[- ]?up|detail|texture|label|material|ingredient|button)\b/.test(shotDirection);
  const contextShot = /\b(wide|context|lifestyle|environment|in use|scale|room)\b/.test(shotDirection);
  const enter = spring({
    frame: Math.max(0, frame - 5),
    fps,
    config: { damping: 20, stiffness: 95, mass: 0.8 },
  });
  const exit = interpolate(
    frame,
    [REEL_SCENE_DURATION_IN_FRAMES - 16, REEL_SCENE_DURATION_IN_FRAMES],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );
  const titleReveal = interpolate(frame, [3, 21], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale = interpolate(
    frame,
    [0, REEL_SCENE_DURATION_IN_FRAMES],
    [
      detailShot ? 1.18 : contextShot ? 1.01 : 1.04,
      detailShot ? 1.4 : contextShot ? 1.07 : index % 2 === 0 ? 1.14 : 1.09,
    ],
    { extrapolateRight: "clamp" }
  );
  const imagePosition = detailShot
    ? index % 2 === 0 ? "62% 38%" : "38% 62%"
    : contextShot ? "50% 50%" : "50% 44%";
  const headlineTop = [0.25, 0.38, 0.21, 0.31][index] ?? 0.25;
  const captionBottom = [440, 390, 470, 420][index] ?? 440;
  const rotation = interpolate(
    frame,
    [0, REEL_SCENE_DURATION_IN_FRAMES],
    [-18, 24],
    { extrapolateRight: "clamp" }
  );
  const captionWords = (data.caption || data.headline)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 18);
  const activeWord = Math.min(
    captionWords.length - 1,
    Math.floor((frame / REEL_SCENE_DURATION_IN_FRAMES) * captionWords.length)
  );
  const source = data.closing ? props.adCardSrc || props.productSrc : props.productSrc;
  const sourceKind = data.closing ? "image" : props.productKind;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      {source && sourceKind === "video" ? (
        <OffthreadVideo
          src={source}
          muted
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${scale})`,
            objectPosition: imagePosition,
            filter: "saturate(0.82) contrast(1.08)",
          }}
        />
      ) : source ? (
        <Img
          src={source}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${scale})`,
            objectPosition: imagePosition,
            filter: data.closing ? "saturate(0.95)" : "saturate(0.86) contrast(1.04)",
          }}
        />
      ) : (
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(circle at 68% 32%, #3b2b5b 0, #171327 34%, #0b0b12 78%)",
          }}
        />
      )}

      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(5,5,12,.78) 0%, rgba(5,5,12,.08) 32%, rgba(5,5,12,.22) 56%, rgba(5,5,12,.93) 100%)",
        }}
      />
      <AbsoluteFill
        style={{
          opacity: 0.22,
          background: `radial-gradient(ellipse at ${62 + Math.sin(frame / 22) * 8}% ${34 + Math.cos(frame / 27) * 8}%, ${palette.accent}55, transparent 48%)`,
          mixBlendMode: "screen",
        }}
      />

      <div
        style={{
          position: "absolute",
          top: vertical ? 130 : 70,
          left: vertical ? 76 : 72,
          right: vertical ? 76 : 72,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          color: "white",
          fontFamily: "Arial, Helvetica, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: 99,
              background: palette.accent,
              boxShadow: `0 0 24px ${palette.accent}`,
            }}
          />
          <span
            style={{
              fontSize: vertical ? 30 : 24,
              fontWeight: 900,
              letterSpacing: 4,
            }}
          >
            {props.brandName.toUpperCase()}
          </span>
        </div>
        <span
          style={{
            fontSize: vertical ? 20 : 16,
            fontWeight: 700,
            letterSpacing: 2,
            opacity: 0.82,
          }}
        >
          {props.platform === "instagram"
            ? "INSTAGRAM REEL"
            : props.platform === "tiktok"
              ? "TIKTOK"
              : "VIDEO"}
        </span>
      </div>

      <div
        style={{
          position: "absolute",
          top: height * headlineTop,
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
          opacity: Math.max(0, 1 - exit * 0.35),
          transform: `translateY(${interpolate(enter, [0, 1], [66, 0])}px)`,
          color: "white",
          fontFamily: "Arial, Helvetica, sans-serif",
        }}
      >
        {data.accent ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 12,
              marginBottom: vertical ? 34 : 24,
              padding: vertical ? "14px 22px" : "10px 18px",
              border: `1px solid ${palette.accent}88`,
              borderRadius: 999,
              background: "rgba(12, 12, 18, .66)",
              color: palette.accent,
              fontSize: vertical ? 22 : 17,
              fontWeight: 800,
              letterSpacing: 2,
              textTransform: "uppercase",
            }}
          >
            <span style={{ fontSize: "1.25em" }}>✦</span>
            {data.accent}
          </div>
        ) : null}
        <div
          style={{
            maxWidth: vertical ? 850 : 1060,
            fontSize: vertical ? 92 : 72,
            lineHeight: 0.99,
            fontWeight: 900,
            letterSpacing: vertical ? -3.2 : -2.4,
            textWrap: "balance",
            textShadow: "0 8px 34px rgba(0,0,0,.4)",
            clipPath: `inset(0 ${(1 - titleReveal) * 100}% 0 0)`,
          }}
        >
          {data.headline}
        </div>
        <div
          style={{
            width: vertical ? 168 : 132,
            height: 8,
            marginTop: vertical ? 34 : 26,
            borderRadius: 99,
            background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})`,
            transform: `scaleX(${interpolate(enter, [0, 1], [0.2, 1])})`,
            transformOrigin: "left",
          }}
        />
      </div>

      <div
        style={{
          position: "absolute",
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
          bottom: vertical ? captionBottom : 118,
          color: "white",
          fontFamily: "Arial, Helvetica, sans-serif",
          transform: `translateY(${interpolate(enter, [0, 1], [30, 0])}px)`,
        }}
      >
        {props.offer && index === 2 ? (
          <div
            style={{
              marginBottom: 20,
              color: palette.accent,
              fontSize: vertical ? 24 : 18,
              fontWeight: 800,
              letterSpacing: 2,
              textTransform: "uppercase",
            }}
          >
            {props.offer}
          </div>
        ) : null}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: vertical ? "8px 13px" : "6px 10px",
            maxWidth: vertical ? 840 : 1050,
            fontSize: vertical ? 35 : 25,
            lineHeight: 1.2,
            fontWeight: 750,
            textShadow: "0 3px 20px rgba(0,0,0,.75)",
          }}
        >
          {captionWords.map((word, wordIndex) => {
            const visible = wordIndex <= activeWord;
            return (
              <span
                key={`${wordIndex}-${word}`}
                style={{
                  opacity: visible ? 1 : 0.2,
                  color: wordIndex === activeWord ? palette.accent : "white",
                  transform: `translateY(${visible ? 0 : 7}px)`,
                }}
              >
                {word}
              </span>
            );
          })}
        </div>

        {data.closing ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 14,
              marginTop: vertical ? 36 : 24,
              padding: vertical ? "20px 30px" : "14px 22px",
              borderRadius: 16,
              background: palette.accent,
              color: "#111018",
              fontSize: vertical ? 28 : 21,
              fontWeight: 900,
              letterSpacing: 1.5,
              textTransform: "uppercase",
              boxShadow: `0 14px 50px ${palette.accent}55`,
            }}
          >
            {props.cta}
            <span style={{ fontSize: "1.2em" }}>↗</span>
          </div>
        ) : null}
      </div>

      <div
        style={{
          position: "absolute",
          right: vertical ? 80 : 78,
          top: vertical ? height * 0.48 : height * 0.48,
          width: vertical ? 112 : 80,
          height: vertical ? 112 : 80,
          border: `1px solid ${palette.accent}99`,
          borderRadius: "50%",
          transform: `rotate(${rotation}deg) scale(${0.82 + enter * 0.18})`,
          opacity: 0.72,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -5,
            left: "50%",
            width: 10,
            height: 10,
            borderRadius: "50%",
            background: palette.accent,
            boxShadow: `0 0 24px ${palette.accent}`,
          }}
        />
      </div>

      <div
        style={{
          position: "absolute",
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
          bottom: vertical ? 350 : 62,
          display: "flex",
          alignItems: "center",
          gap: 16,
          color: "rgba(255,255,255,.78)",
          fontFamily: "Arial, Helvetica, sans-serif",
          fontSize: vertical ? 20 : 16,
          fontWeight: 700,
          letterSpacing: 2,
        }}
      >
        <span>{String(index + 1).padStart(2, "0")}</span>
        <div
          style={{
            position: "relative",
            flex: 1,
            height: 3,
            overflow: "hidden",
            background: "rgba(255,255,255,.3)",
          }}
        >
          <div
            style={{
              width: `${Math.min(100, (frame / REEL_SCENE_DURATION_IN_FRAMES) * 100)}%`,
              height: "100%",
              background: palette.accent,
            }}
          />
        </div>
        <span>04</span>
      </div>
    </AbsoluteFill>
  );
};

export const RoamReel: React.FC<ReelProps> = (props) => {
  const safeScenes = props.scenes.slice(0, 4);
  while (safeScenes.length < 4) {
    safeScenes.push({
      headline: props.productName,
      caption: props.productName,
      shot: "Product shot",
      action: "Hold on the product",
      edit: "Clean cut",
      closing: safeScenes.length === 3,
    });
  }

  const children: React.ReactNode[] = [];
  safeScenes.forEach((scene, index) => {
    children.push(
      <TransitionSeries.Sequence
        key={`scene-${index}`}
        durationInFrames={REEL_SCENE_DURATION_IN_FRAMES}
      >
        <ReelScene data={scene} index={index} props={props} />
      </TransitionSeries.Sequence>
    );
    if (index < safeScenes.length - 1) {
      const edit = scene.edit.toLowerCase();
      const direction = edit.includes("left")
        ? "from-left"
        : edit.includes("up") || edit.includes("rise")
          ? "from-bottom"
          : edit.includes("right")
            ? "from-right"
            : WIPE_DIRECTIONS[index];
      children.push(
        <TransitionSeries.Transition
          key={`transition-${index}`}
          timing={linearTiming({
            durationInFrames: REEL_TRANSITION_DURATION_IN_FRAMES,
          })}
          presentation={wipe({ direction })}
        />
      );
    }
  });

  return (
    <AbsoluteFill>
      <TransitionSeries>{children}</TransitionSeries>
      {props.productKind === "video" && props.productSrc ? (
        <Audio src={props.productSrc} volume={0.42} />
      ) : null}
    </AbsoluteFill>
  );
};
