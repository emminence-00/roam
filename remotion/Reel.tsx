import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { flip } from "@remotion/transitions/flip";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import {
  REEL_SCENE_DURATION_IN_FRAMES as DEFAULT_SCENE_FRAMES,
  REEL_TRANSITION_DURATION_IN_FRAMES,
} from "./config";
import type {
  ReelProps,
  ReelScene as ReelSceneData,
  SceneLayout,
  SceneMotion,
  SceneTransition,
} from "./types";

const PALETTE = {
  instagram: { accent: "#D8B4FE", secondary: "#FB7185", deep: "#2A1245" },
  tiktok: { accent: "#67E8F9", secondary: "#F472B6", deep: "#06303A" },
  youtube: { accent: "#FCA5A5", secondary: "#F87171", deep: "#3A1212" },
} as const;

const FONT = "Arial, Helvetica, sans-serif";
type Direction = "from-left" | "from-right" | "from-top" | "from-bottom";
const DIRECTIONS: Direction[] = ["from-right", "from-bottom", "from-left"];
const DEFAULT_TRANSITIONS: SceneTransition[] = ["slide", "fade", "wipe"];

interface SceneProps {
  data: ReelSceneData;
  index: number;
  props: ReelProps;
  duration: number;
}

/* ------------------------------------------------------------ building blocks */

/** Product media with a camera move (and optional handheld shake). */
const Media: React.FC<{
  src: string | null;
  kind: "image" | "video";
  motion: SceneMotion;
  duration: number;
  shake?: boolean;
  fit?: "cover" | "contain";
  filter?: string;
  scaleBoost?: number;
}> = ({ src, kind, motion, duration, shake, fit = "cover", filter, scaleBoost = 1 }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [0, duration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  let scale = 1;
  let x = 0;
  let y = 0;
  if (motion === "zoom-in") scale = 1.05 + t * 0.14;
  else if (motion === "zoom-out") scale = 1.2 - t * 0.14;
  else if (motion === "pan-left") {
    scale = 1.16;
    x = 4 - t * 8;
  } else if (motion === "pan-right") {
    scale = 1.16;
    x = -4 + t * 8;
  } else {
    scale = 1.12;
    y = 3 - t * 6;
  }
  if (shake) {
    x += Math.sin(frame / 3.1) * 0.35;
    y += Math.cos(frame / 2.3) * 0.3;
  }

  if (!src) {
    return (
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(circle at 68% 32%, #3b2b5b 0, #171327 34%, #0b0b12 78%)",
        }}
      />
    );
  }
  const style: React.CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: fit,
    transform: `translate(${x}%, ${y}%) scale(${scale * scaleBoost})`,
    filter,
  };
  return kind === "video" ? (
    <OffthreadVideo src={src} muted style={style} />
  ) : (
    <Img src={src} style={style} />
  );
};

const headlineSize = (text: string, vertical: boolean, boost = 1): number => {
  const base = (vertical ? 104 : 76) * boost;
  const length = text.length;
  if (length > 70) return base * 0.62;
  if (length > 45) return base * 0.76;
  if (length > 28) return base * 0.9;
  return base;
};

/** Headline whose words spring in one after another. */
const KineticText: React.FC<{
  text: string;
  size: number;
  accent: string;
  align?: "left" | "center";
  stagger?: number;
}> = ({ text, size, accent, align = "left", stagger = 3 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 14);
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: align === "center" ? "center" : "flex-start",
        gap: `${size * 0.08}px ${size * 0.22}px`,
        fontFamily: FONT,
        fontWeight: 900,
        fontSize: size,
        lineHeight: 1,
        letterSpacing: -size * 0.035,
        color: "white",
        textShadow: "0 8px 34px rgba(0,0,0,.45)",
      }}
    >
      {words.map((word, i) => {
        const s = spring({
          frame: Math.max(0, frame - 4 - i * stagger),
          fps,
          config: { damping: 14, stiffness: 140, mass: 0.7 },
        });
        const highlight = words.length > 2 && i === words.length - 1;
        return (
          <span
            key={`${i}-${word}`}
            style={{
              display: "inline-block",
              opacity: s,
              transform: `translateY(${interpolate(s, [0, 1], [size * 0.5, 0])}px) scale(${interpolate(s, [0, 1], [0.85, 1])})`,
              color: highlight ? accent : "white",
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

/** Word-by-word caption in the voiceover's pace; the active word is highlighted. */
const Captions: React.FC<{
  text: string;
  duration: number;
  accent: string;
  vertical: boolean;
}> = ({ text, duration, accent, vertical }) => {
  const frame = useCurrentFrame();
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 18);
  if (words.length === 0) return null;
  const active = Math.min(
    words.length - 1,
    Math.floor((frame / (duration * 0.85)) * words.length)
  );
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: vertical ? "10px 14px" : "6px 10px",
        fontFamily: FONT,
        fontSize: vertical ? 40 : 27,
        lineHeight: 1.15,
        fontWeight: 800,
        textShadow: "0 3px 20px rgba(0,0,0,.8)",
      }}
    >
      {words.map((word, i) => {
        const visible = i <= active;
        const isActive = i === active;
        return (
          <span
            key={`${i}-${word}`}
            style={{
              opacity: visible ? 1 : 0.18,
              padding: isActive ? "0 10px" : "0",
              borderRadius: 10,
              background: isActive ? accent : "transparent",
              color: isActive ? "#111018" : "white",
              textShadow: isActive ? "none" : undefined,
              transform: `scale(${isActive ? 1.08 : 1}) translateY(${visible ? 0 : 8}px)`,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

const TopBar: React.FC<{ props: ReelProps; accent: string; vertical: boolean }> = ({
  props,
  accent,
  vertical,
}) => (
  <div
    style={{
      position: "absolute",
      top: vertical ? 130 : 56,
      left: vertical ? 76 : 72,
      right: vertical ? 76 : 72,
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      color: "white",
      fontFamily: FONT,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
      <div
        style={{
          width: 14,
          height: 14,
          borderRadius: 99,
          background: accent,
          boxShadow: `0 0 24px ${accent}`,
        }}
      />
      <span style={{ fontSize: vertical ? 30 : 22, fontWeight: 900, letterSpacing: 4 }}>
        {props.brandName.toUpperCase().slice(0, 28)}
      </span>
    </div>
    <span style={{ fontSize: vertical ? 20 : 15, fontWeight: 700, letterSpacing: 2, opacity: 0.82 }}>
      {props.platform === "instagram"
        ? "INSTAGRAM REEL"
        : props.platform === "tiktok"
          ? "TIKTOK"
          : "VIDEO"}
    </span>
  </div>
);

const ProgressBar: React.FC<{
  index: number;
  duration: number;
  accent: string;
  vertical: boolean;
}> = ({ index, duration, accent, vertical }) => {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        position: "absolute",
        left: vertical ? 76 : 82,
        right: vertical ? 76 : 82,
        bottom: vertical ? 350 : 52,
        display: "flex",
        alignItems: "center",
        gap: 16,
        color: "rgba(255,255,255,.78)",
        fontFamily: FONT,
        fontSize: vertical ? 20 : 15,
        fontWeight: 700,
        letterSpacing: 2,
      }}
    >
      <span>{String(index + 1).padStart(2, "0")}</span>
      <div style={{ flex: 1, height: 3, overflow: "hidden", background: "rgba(255,255,255,.3)" }}>
        <div
          style={{
            width: `${Math.min(100, (frame / duration) * 100)}%`,
            height: "100%",
            background: accent,
          }}
        />
      </div>
      <span>04</span>
    </div>
  );
};

const AccentPill: React.FC<{ text: string; accent: string; vertical: boolean }> = ({
  text,
  accent,
  vertical,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 12,
      marginBottom: vertical ? 30 : 20,
      padding: vertical ? "14px 22px" : "10px 18px",
      border: `1px solid ${accent}88`,
      borderRadius: 999,
      background: "rgba(12, 12, 18, .66)",
      color: accent,
      fontFamily: FONT,
      fontSize: vertical ? 22 : 16,
      fontWeight: 800,
      letterSpacing: 2,
      textTransform: "uppercase",
    }}
  >
    <span style={{ fontSize: "1.25em" }}>✦</span>
    {text}
  </div>
);

const useEnter = (delay = 4) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 20, stiffness: 95, mass: 0.8 },
  });
};

/* ------------------------------------------------------------------ layouts */

const HeroScene: React.FC<SceneProps> = ({ data, index, props, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const palette = PALETTE[props.platform];
  const enter = useEnter();
  const text = data.headline;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      <Media
        src={props.productSrc}
        kind={props.productKind}
        motion={data.motion ?? "zoom-in"}
        duration={duration}
        shake={data.shake}
        filter="saturate(0.9) contrast(1.06)"
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(5,5,12,.82) 0%, rgba(5,5,12,.1) 34%, rgba(5,5,12,.25) 58%, rgba(5,5,12,.94) 100%)",
        }}
      />
      <TopBar props={props} accent={palette.accent} vertical={vertical} />
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.25 : height * 0.2,
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
        }}
      >
        {data.accent ? <AccentPill text={data.accent} accent={palette.accent} vertical={vertical} /> : null}
        <KineticText text={text} size={headlineSize(text, vertical)} accent={palette.accent} />
        <div
          style={{
            width: vertical ? 168 : 132,
            height: 8,
            marginTop: vertical ? 34 : 24,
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
          bottom: vertical ? 420 : 100,
        }}
      >
        <Captions text={data.caption || data.headline} duration={duration} accent={palette.accent} vertical={vertical} />
      </div>
      <ProgressBar index={index} duration={duration} accent={palette.accent} vertical={vertical} />
    </AbsoluteFill>
  );
};

const SplitScene: React.FC<SceneProps> = ({ data, index, props, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const palette = PALETTE[props.platform];
  const enter = useEnter(2);
  const text = data.headline;
  const pad = vertical ? 76 : 72;
  const cardStyle: React.CSSProperties = vertical
    ? {
        position: "absolute",
        top: height * 0.2,
        left: pad,
        right: pad,
        height: height * 0.4,
      }
    : {
        position: "absolute",
        top: height * 0.16,
        left: pad,
        width: width * 0.44,
        height: height * 0.62,
      };
  const textStyle: React.CSSProperties = vertical
    ? { position: "absolute", top: height * 0.2 + height * 0.4 + 50, left: pad, right: pad }
    : { position: "absolute", top: height * 0.24, left: width * 0.52, right: pad };
  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(160deg, ${palette.deep} 0%, #0B0B12 72%)`,
        overflow: "hidden",
      }}
    >
      <AbsoluteFill style={{ opacity: 0.4 }}>
        <Media
          src={props.productSrc}
          kind={props.productKind}
          motion="zoom-out"
          duration={duration}
          filter="blur(42px) saturate(1.5)"
          scaleBoost={1.3}
        />
      </AbsoluteFill>
      <TopBar props={props} accent={palette.accent} vertical={vertical} />
      <div
        style={{
          ...cardStyle,
          borderRadius: vertical ? 44 : 32,
          overflow: "hidden",
          boxShadow: `0 40px 120px rgba(0,0,0,.6), 0 0 0 2px ${palette.accent}55`,
          transform: `translateY(${interpolate(enter, [0, 1], [90, 0])}px) scale(${interpolate(enter, [0, 1], [0.92, 1])})`,
          opacity: enter,
        }}
      >
        <Media
          src={props.productSrc}
          kind={props.productKind}
          motion={data.motion ?? "pan-left"}
          duration={duration}
          shake={data.shake}
          filter="saturate(0.95) contrast(1.05)"
        />
      </div>
      <div style={textStyle}>
        {data.accent ? <AccentPill text={data.accent} accent={palette.accent} vertical={vertical} /> : null}
        <KineticText text={text} size={headlineSize(text, vertical, 0.78)} accent={palette.accent} />
      </div>
      <div
        style={{
          position: "absolute",
          left: vertical ? pad : width * 0.52,
          right: pad,
          bottom: vertical ? 420 : 100,
        }}
      >
        <Captions text={data.caption || data.headline} duration={duration} accent={palette.accent} vertical={vertical} />
      </div>
      <ProgressBar index={index} duration={duration} accent={palette.accent} vertical={vertical} />
    </AbsoluteFill>
  );
};

const StatScene: React.FC<SceneProps> = ({ data, index, props, duration }) => {
  const frame = useCurrentFrame();
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const palette = PALETTE[props.platform];
  const enter = useEnter(2);
  const text = data.headline;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      <Media
        src={props.productSrc}
        kind={props.productKind}
        motion={data.motion ?? "zoom-out"}
        duration={duration}
        filter="blur(22px) brightness(0.45) saturate(1.3)"
        scaleBoost={1.25}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 45%, ${palette.accent}22 0%, transparent 60%)`,
        }}
      />
      <TopBar props={props} accent={palette.accent} vertical={vertical} />
      <div
        style={{
          position: "absolute",
          left: vertical ? 70 : 120,
          right: vertical ? 70 : 120,
          top: height * 0.5,
          transform: "translateY(-62%)",
          textAlign: "center",
        }}
      >
        <KineticText
          text={text}
          size={headlineSize(text, vertical, 1.18)}
          accent={palette.accent}
          align="center"
          stagger={4}
        />
        <div
          style={{
            width: vertical ? 220 : 160,
            height: 9,
            margin: `${vertical ? 40 : 28}px auto 0`,
            borderRadius: 99,
            background: `linear-gradient(90deg, ${palette.accent}, ${palette.secondary})`,
            transform: `scaleX(${interpolate(enter, [0, 1], [0, 1])})`,
          }}
        />
      </div>
      <div
        style={{
          position: "absolute",
          right: vertical ? 80 : 110,
          bottom: vertical ? 560 : 150,
          width: vertical ? 270 : 190,
          height: vertical ? 340 : 240,
          borderRadius: 30,
          overflow: "hidden",
          boxShadow: `0 30px 90px rgba(0,0,0,.65), 0 0 0 2px ${palette.accent}66`,
          transform: `rotate(${-6 + Math.sin(frame / 20) * 1.5}deg) translateY(${interpolate(enter, [0, 1], [120, 0])}px)`,
          opacity: enter,
        }}
      >
        <Media
          src={props.productSrc}
          kind={props.productKind}
          motion="zoom-in"
          duration={duration}
          shake={data.shake}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: vertical ? 76 : 120,
          right: vertical ? 76 : 120,
          bottom: vertical ? 400 : 90,
          display: "flex",
          justifyContent: "flex-start",
        }}
      >
        <Captions text={data.caption || data.headline} duration={duration} accent={palette.accent} vertical={vertical} />
      </div>
      <ProgressBar index={index} duration={duration} accent={palette.accent} vertical={vertical} />
    </AbsoluteFill>
  );
};

const EndScene: React.FC<SceneProps> = ({ data, index, props, duration }) => {
  const frame = useCurrentFrame();
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const palette = PALETTE[props.platform];
  const enter = useEnter(6);
  const text = data.headline;
  const source = props.adCardSrc || props.productSrc;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      <Media
        src={source}
        kind="image"
        motion="zoom-out"
        duration={duration}
        filter="saturate(0.95)"
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(5,5,12,.7) 0%, rgba(5,5,12,.25) 35%, rgba(5,5,12,.92) 100%)",
        }}
      />
      <TopBar props={props} accent={palette.accent} vertical={vertical} />
      <div
        style={{
          position: "absolute",
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
          top: vertical ? height * 0.3 : height * 0.2,
          transform: `translateY(${interpolate(enter, [0, 1], [60, 0])}px)`,
          opacity: enter,
        }}
      >
        <div
          style={{
            fontFamily: FONT,
            fontSize: vertical ? 30 : 22,
            fontWeight: 900,
            letterSpacing: 6,
            color: palette.accent,
            marginBottom: vertical ? 28 : 18,
          }}
        >
          {props.brandName.toUpperCase().slice(0, 28)}
        </div>
        <KineticText text={text} size={headlineSize(text, vertical, 0.92)} accent={palette.accent} />
        {props.offer ? (
          <div
            style={{
              marginTop: vertical ? 34 : 22,
              display: "inline-block",
              padding: vertical ? "14px 26px" : "10px 20px",
              borderRadius: 14,
              border: `2px dashed ${palette.accent}`,
              color: palette.accent,
              fontFamily: FONT,
              fontSize: vertical ? 30 : 20,
              fontWeight: 900,
              letterSpacing: 2,
              textTransform: "uppercase",
            }}
          >
            {props.offer.slice(0, 48)}
          </div>
        ) : null}
      </div>
      <div
        style={{
          position: "absolute",
          left: vertical ? 76 : 82,
          right: vertical ? 76 : 82,
          bottom: vertical ? 470 : 130,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 14,
            padding: vertical ? "24px 38px" : "16px 28px",
            borderRadius: 18,
            background: palette.accent,
            color: "#111018",
            fontFamily: FONT,
            fontSize: vertical ? 34 : 22,
            fontWeight: 900,
            letterSpacing: 1.5,
            textTransform: "uppercase",
            boxShadow: `0 14px 60px ${palette.accent}66`,
            transform: `scale(${1 + Math.sin(frame / 6) * 0.025})`,
          }}
        >
          {props.cta}
          <span style={{ fontSize: "1.2em" }}>↗</span>
        </div>
        <div style={{ marginTop: vertical ? 34 : 20 }}>
          <Captions text={data.caption || data.headline} duration={duration} accent={palette.accent} vertical={vertical} />
        </div>
      </div>
      <ProgressBar index={index} duration={duration} accent={palette.accent} vertical={vertical} />
    </AbsoluteFill>
  );
};

const LAYOUTS: Record<SceneLayout, React.FC<SceneProps>> = {
  hero: HeroScene,
  split: SplitScene,
  stat: StatScene,
  end: EndScene,
};

const Scene: React.FC<SceneProps> = (sceneProps) => {
  const layout: SceneLayout =
    sceneProps.data.layout ?? (sceneProps.data.closing ? "end" : "hero");
  const Layout = LAYOUTS[layout] ?? HeroScene;
  return <Layout {...sceneProps} />;
};

/* --------------------------------------------------------------- transitions */

const transitionElement = (
  kind: SceneTransition,
  key: string,
  direction: Direction
): React.ReactElement => {
  const timing = linearTiming({ durationInFrames: REEL_TRANSITION_DURATION_IN_FRAMES });
  switch (kind) {
    case "fade":
      return <TransitionSeries.Transition key={key} timing={timing} presentation={fade()} />;
    case "flip":
      return (
        <TransitionSeries.Transition key={key} timing={timing} presentation={flip({ direction })} />
      );
    case "slide":
      return (
        <TransitionSeries.Transition key={key} timing={timing} presentation={slide({ direction })} />
      );
    default:
      return (
        <TransitionSeries.Transition key={key} timing={timing} presentation={wipe({ direction })} />
      );
  }
};

/* ----------------------------------------------------------------- the reel */

export const RoamReel: React.FC<ReelProps> = (props) => {
  const safeScenes = props.scenes.slice(0, 4);
  while (safeScenes.length < 4) {
    safeScenes.push({
      headline: props.productName,
      caption: props.productName,
      closing: safeScenes.length === 3,
    });
  }
  const durations =
    props.sceneDurations?.length === 4
      ? props.sceneDurations
      : safeScenes.map(() => DEFAULT_SCENE_FRAMES);

  const children: React.ReactNode[] = [];
  safeScenes.forEach((scene, index) => {
    children.push(
      <TransitionSeries.Sequence key={`scene-${index}`} durationInFrames={durations[index]}>
        <Scene data={scene} index={index} props={props} duration={durations[index]} />
      </TransitionSeries.Sequence>
    );
    if (index < safeScenes.length - 1) {
      const kind = safeScenes[index + 1].transition ?? DEFAULT_TRANSITIONS[index];
      children.push(transitionElement(kind, `transition-${index}`, DIRECTIONS[index]));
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
