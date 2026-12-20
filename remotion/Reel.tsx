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
  ArtDirection,
  ReelPlatform,
  ReelProps,
  ReelScene as ReelSceneData,
  ReelVisualStyle,
  SceneLayout,
  SceneMotion,
  SceneTransition,
} from "./types";

interface ReelTheme {
  id: ReelVisualStyle;
  isLight: boolean;
  surface: string;
  surfaceAlt: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  secondary: string;
  hairline: string;
  headingFont: string;
  bodyFont: string;
  monoFont: string;
  radius: number;
  headingWeight: number;
}

const SANS = '"Inter", "SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const SERIF = 'Georgia, "Times New Roman", Times, serif';
const MONO = '"SF Mono", Menlo, Monaco, Consolas, monospace';

const PLATFORM_FALLBACK_ACCENT: Record<ReelPlatform, { accent: string; secondary: string }> = {
  instagram: { accent: "#D8B4FE", secondary: "#FB7185" },
  tiktok: { accent: "#67E8F9", secondary: "#F472B6" },
  youtube: { accent: "#FCA5A5", secondary: "#F87171" },
};

const BASE_THEMES: Record<ReelVisualStyle, ReelTheme> = {
  editorial: {
    id: "editorial",
    isLight: true,
    surface: "#F3EFE7",
    surfaceAlt: "#E8E1D3",
    ink: "#141210",
    muted: "#655E54",
    accent: "#29527A",
    accentInk: "#FAF9F6",
    secondary: "#A66A38",
    hairline: "#D4CCC0",
    headingFont: SERIF,
    bodyFont: SANS,
    monoFont: MONO,
    radius: 12,
    headingWeight: 700,
  },
  swiss: {
    id: "swiss",
    isLight: true,
    surface: "#FAF9F5",
    surfaceAlt: "#EFECE4",
    ink: "#0B0B0C",
    muted: "#5A5A5E",
    accent: "#0038FF",
    accentInk: "#FFFFFF",
    secondary: "#E63928",
    hairline: "#D2D0C8",
    headingFont: SANS,
    bodyFont: SANS,
    monoFont: MONO,
    radius: 2,
    headingWeight: 900,
  },
  noir: {
    id: "noir",
    isLight: false,
    surface: "#0B0A09",
    surfaceAlt: "#171411",
    ink: "#F2E9D8",
    muted: "#A69880",
    accent: "#D4A04A",
    accentInk: "#100E0C",
    secondary: "#E5C17B",
    hairline: "#2E271E",
    headingFont: SERIF,
    bodyFont: SANS,
    monoFont: MONO,
    radius: 8,
    headingWeight: 700,
  },
  bold: {
    id: "bold",
    isLight: false,
    surface: "#0C0C12",
    surfaceAlt: "#161622",
    ink: "#FFFFFF",
    muted: "#B8B8C8",
    accent: "#FF5A36",
    accentInk: "#0C0C12",
    secondary: "#38BDF8",
    hairline: "#2B2B3B",
    headingFont: SANS,
    bodyFont: SANS,
    monoFont: MONO,
    radius: 24,
    headingWeight: 900,
  },
};

type Direction = "from-left" | "from-right" | "from-top" | "from-bottom";
const DIRECTIONS: Direction[] = ["from-right", "from-bottom", "from-left", "from-top"];
const DEFAULT_TRANSITIONS: SceneTransition[] = ["slide", "fade", "wipe", "flip"];

/** Rotates framing and text placement so consecutive beats never feel identical. */
const COMPOSITIONS = [
  { textY: 0.23, textAlign: "left" as const, mediaScale: 1.0, caption: "burst" as const },
  { textY: 0.55, textAlign: "left" as const, mediaScale: 1.08, caption: "editorial" as const },
  { textY: 0.31, textAlign: "center" as const, mediaScale: 1.14, caption: "native" as const },
  { textY: 0.46, textAlign: "center" as const, mediaScale: 1.05, caption: "burst" as const },
];

function compositionFor(index: number) {
  return COMPOSITIONS[index % COMPOSITIONS.length];
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = Number.parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function pickBrandAccent(brandColors: string[] | undefined, isLightSurface: boolean): string | null {
  if (!brandColors?.length) return null;
  for (const candidate of brandColors) {
    const rgb = parseHexRgb(candidate);
    if (!rgb) continue;
    const lum = relativeLuminance(rgb);
    const max = Math.max(rgb.r, rgb.g, rgb.b);
    const min = Math.min(rgb.r, rgb.g, rgb.b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    // Skip near-white, near-black, or washed-out grays so accent pops cleanly.
    if (saturation < 0.2) continue;
    if (isLightSurface && lum > 0.52) continue;
    if (!isLightSurface && lum < 0.18) continue;
    return candidate.startsWith("#") ? candidate : `#${candidate}`;
  }
  return null;
}

function resolveTheme(props: ReelProps): ReelTheme {
  const styleKey: ReelVisualStyle =
    props.visualStyle && BASE_THEMES[props.visualStyle]
      ? props.visualStyle
      : props.platform === "youtube"
        ? "noir"
        : props.platform === "tiktok"
          ? "bold"
          : "editorial";
  const base = BASE_THEMES[styleKey];
  const brandAccent = pickBrandAccent(props.brandColors, base.isLight);
  const platformFallback = PLATFORM_FALLBACK_ACCENT[props.platform];
  const accent = brandAccent ?? base.accent ?? platformFallback.accent;
  const accentRgb = parseHexRgb(accent);
  const accentInk =
    accentRgb && relativeLuminance(accentRgb) > 0.45 ? "#0E0E12" : "#FAF9F6";

  return {
    ...base,
    accent,
    accentInk,
    secondary: base.secondary ?? platformFallback.secondary,
  };
}

interface SceneProps {
  data: ReelSceneData;
  index: number;
  totalScenes: number;
  props: ReelProps;
  theme: ReelTheme;
  duration: number;
}

/* ------------------------------------------------------------ building blocks */

const Media: React.FC<{
  src: string | null;
  kind: "image" | "video";
  motion: SceneMotion;
  duration: number;
  startSec?: number;
  shake?: boolean;
  fit?: "cover" | "contain";
  filter?: string;
  scaleBoost?: number;
}> = ({
  src,
  kind,
  motion,
  duration,
  startSec = 0,
  shake,
  fit = "cover",
  filter,
  scaleBoost = 1,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = interpolate(frame, [0, duration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  let scale = 1;
  let x = 0;
  let y = 0;
  if (motion === "zoom-in") scale = 1.04 + t * 0.14;
  else if (motion === "zoom-out") scale = 1.18 - t * 0.13;
  else if (motion === "pan-left") {
    scale = 1.15;
    x = 3.5 - t * 7;
  } else if (motion === "pan-right") {
    scale = 1.15;
    x = -3.5 + t * 7;
  } else {
    scale = 1.1;
    y = 3 - t * 6;
  }
  if (shake) {
    x += Math.sin(frame / 3.1) * 0.45;
    y += Math.cos(frame / 2.3) * 0.35;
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
  const startFromFrames = Math.max(0, Math.round(startSec * fps));

  return kind === "video" ? (
    <OffthreadVideo src={src} startFrom={startFromFrames} muted style={style} />
  ) : (
    <Img src={src} style={style} />
  );
};

const headlineSize = (text: string, vertical: boolean, boost = 1): number => {
  const base = (vertical ? 92 : 68) * boost;
  const length = text.length;
  if (length > 75) return base * 0.6;
  if (length > 50) return base * 0.74;
  if (length > 30) return base * 0.88;
  return base;
};

const KineticText: React.FC<{
  text: string;
  size: number;
  theme: ReelTheme;
  color?: string;
  accentColor?: string;
  align?: "left" | "center";
  stagger?: number;
  hasShadow?: boolean;
}> = ({
  text,
  size,
  theme,
  color = "#FFFFFF",
  accentColor,
  align = "left",
  stagger = 3,
  hasShadow = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 14);
  const highlightColor = accentColor ?? theme.accent;

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: align === "center" ? "center" : "flex-start",
        gap: `${size * 0.08}px ${size * 0.22}px`,
        fontFamily: theme.headingFont,
        fontWeight: theme.headingWeight,
        fontSize: size,
        lineHeight: 1.04,
        letterSpacing: theme.id === "editorial" || theme.id === "noir" ? -size * 0.02 : -size * 0.035,
        color,
        textShadow: hasShadow ? "0 8px 34px rgba(0,0,0,.48)" : "none",
      }}
    >
      {words.map((word, i) => {
        const s = spring({
          frame: Math.max(0, frame - 3 - i * stagger),
          fps,
          config: { damping: 15, stiffness: 150, mass: 0.7 },
        });
        const highlight = words.length > 2 && i === words.length - 1;
        return (
          <span
            key={`${i}-${word}`}
            style={{
              display: "inline-block",
              opacity: s,
              transform: `translateY(${interpolate(s, [0, 1], [size * 0.42, 0])}px) scale(${interpolate(s, [0, 1], [0.88, 1])})`,
              color: highlight ? highlightColor : color,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

const Captions: React.FC<{
  text: string;
  duration: number;
  theme: ReelTheme;
  vertical: boolean;
  variant?: "native" | "editorial" | "burst";
  align?: "left" | "center";
  onLightSurface?: boolean;
}> = ({
  text,
  duration,
  theme,
  vertical,
  variant = "burst",
  align = "left",
  onLightSurface = false,
}) => {
  const frame = useCurrentFrame();
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 18);
  if (words.length === 0) return null;
  const active = Math.min(
    words.length - 1,
    Math.floor((frame / (duration * 0.86)) * words.length)
  );

  if (variant === "native") {
    return (
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: align === "center" ? "center" : "flex-start",
          gap: vertical ? "8px 10px" : "6px 8px",
          padding: vertical ? "16px 22px" : "12px 18px",
          borderRadius: 18,
          background: "rgba(12, 12, 16, 0.76)",
          backdropFilter: "blur(8px)",
          fontFamily: SANS,
          fontSize: vertical ? 36 : 24,
          lineHeight: 1.22,
          fontWeight: 700,
        }}
      >
        {words.map((word, i) => {
          const isActive = i === active;
          const visible = i <= active;
          return (
            <span
              key={`${i}-${word}`}
              style={{
                opacity: visible ? 1 : 0.42,
                color: isActive ? theme.accent : "#FFFFFF",
                transform: `scale(${isActive ? 1.05 : 1})`,
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    );
  }

  if (variant === "editorial") {
    const baseColor = onLightSurface ? theme.ink : "#FFFFFF";
    return (
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: align === "center" ? "center" : "flex-start",
          gap: vertical ? "8px 12px" : "6px 9px",
          fontFamily: theme.bodyFont,
          fontSize: vertical ? 34 : 23,
          lineHeight: 1.25,
          fontWeight: 600,
          color: baseColor,
          textShadow: onLightSurface ? "none" : "0 2px 14px rgba(0,0,0,.7)",
        }}
      >
        {words.map((word, i) => {
          const visible = i <= active;
          const isActive = i === active;
          return (
            <span
              key={`${i}-${word}`}
              style={{
                opacity: visible ? 1 : 0.28,
                borderBottom: isActive ? `3px solid ${theme.accent}` : "3px solid transparent",
                paddingBottom: 2,
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: align === "center" ? "center" : "flex-start",
        gap: vertical ? "10px 14px" : "6px 10px",
        fontFamily: theme.bodyFont,
        fontSize: vertical ? 38 : 26,
        lineHeight: 1.18,
        fontWeight: 800,
        textShadow: onLightSurface ? "none" : "0 3px 20px rgba(0,0,0,.8)",
      }}
    >
      {words.map((word, i) => {
        const visible = i <= active;
        const isActive = i === active;
        return (
          <span
            key={`${i}-${word}`}
            style={{
              opacity: visible ? 1 : 0.2,
              padding: isActive ? "2px 12px" : "2px 0",
              borderRadius: Math.min(12, theme.radius),
              background: isActive ? theme.accent : "transparent",
              color: isActive ? theme.accentInk : onLightSurface ? theme.ink : "#FFFFFF",
              textShadow: isActive || onLightSurface ? "none" : undefined,
              transform: `scale(${isActive ? 1.07 : 1}) translateY(${visible ? 0 : 6}px)`,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

const TopBar: React.FC<{
  props: ReelProps;
  theme: ReelTheme;
  vertical: boolean;
  kicker?: string;
  onLightSurface?: boolean;
}> = ({ props, theme, vertical, kicker, onLightSurface = false }) => {
  if (props.showChrome === false) return null;
  const textColor = onLightSurface ? theme.ink : "#FFFFFF";
  const borderColor = onLightSurface ? theme.hairline : "rgba(255,255,255,.22)";
  return (
    <div
      style={{
        position: "absolute",
        top: vertical ? 116 : 48,
        left: vertical ? 72 : 72,
        right: vertical ? 72 : 72,
        paddingBottom: vertical ? 18 : 12,
        borderBottom: theme.id === "swiss" || theme.id === "editorial" ? `1px solid ${borderColor}` : "none",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        color: textColor,
        fontFamily: theme.monoFont,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div
          style={{
            width: theme.id === "swiss" ? 14 : 11,
            height: theme.id === "swiss" ? 14 : 11,
            borderRadius: theme.id === "swiss" ? 0 : 99,
            background: theme.accent,
          }}
        />
        <span style={{ fontSize: vertical ? 24 : 18, fontWeight: 700, letterSpacing: 3 }}>
          {props.brandName.toUpperCase().slice(0, 26)}
        </span>
      </div>
      <span style={{ fontSize: vertical ? 18 : 14, fontWeight: 600, letterSpacing: 2, opacity: 0.78 }}>
        {(kicker || props.creativeFormat?.replace(/_/g, " ") || props.platform).toUpperCase()}
      </span>
    </div>
  );
};

const ProgressBar: React.FC<{
  index: number;
  total: number;
  duration: number;
  theme: ReelTheme;
  vertical: boolean;
  onLightSurface?: boolean;
}> = ({ index, total, duration, theme, vertical, onLightSurface = false }) => {
  const frame = useCurrentFrame();
  const trackColor = onLightSurface ? theme.hairline : "rgba(255,255,255,.26)";
  const textColor = onLightSurface ? theme.muted : "rgba(255,255,255,.76)";
  return (
    <div
      style={{
        position: "absolute",
        left: vertical ? 72 : 72,
        right: vertical ? 72 : 72,
        bottom: vertical ? 310 : 46,
        display: "flex",
        alignItems: "center",
        gap: 16,
        color: textColor,
        fontFamily: theme.monoFont,
        fontSize: vertical ? 19 : 14,
        fontWeight: 700,
        letterSpacing: 2,
      }}
    >
      <span>{String(index + 1).padStart(2, "0")}</span>
      <div style={{ flex: 1, height: 3, overflow: "hidden", background: trackColor }}>
        <div
          style={{
            width: `${Math.min(100, (frame / duration) * 100)}%`,
            height: "100%",
            background: theme.accent,
          }}
        />
      </div>
      <span>{String(total).padStart(2, "0")}</span>
    </div>
  );
};

const AccentPill: React.FC<{ text: string; theme: ReelTheme; vertical: boolean }> = ({
  text,
  theme,
  vertical,
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      marginBottom: vertical ? 24 : 16,
      padding: vertical ? "12px 20px" : "8px 16px",
      border: `1.5px solid ${theme.accent}`,
      borderRadius: theme.id === "swiss" ? 2 : 999,
      background: theme.isLight ? theme.surface : "rgba(12, 12, 18, .72)",
      color: theme.isLight ? theme.accent : theme.accent,
      fontFamily: theme.monoFont,
      fontSize: vertical ? 20 : 14,
      fontWeight: 800,
      letterSpacing: 2,
      textTransform: "uppercase",
    }}
  >
    {text}
  </div>
);

const useEnter = (delay = 3) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 18, stiffness: 110, mass: 0.75 },
  });
};

function resolveSceneMedia(data: ReelSceneData, props: ReelProps) {
  return {
    src: data.mediaSrc ?? props.productSrc,
    kind: data.mediaKind ?? props.productKind,
    startSec: data.mediaStartSec ?? 0,
  };
}

function captionVariantFor(props: ReelProps): "native" | "editorial" | "burst" {
  if (props.showChrome === false) return "native";
  if (props.visualStyle === "editorial" || props.visualStyle === "noir") return "editorial";
  return "burst";
}

/* ------------------------------------------------------------------ layouts */

const HeroScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter();
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 72;
  const composition = compositionFor(index);
  const centered = composition.textAlign === "center";

  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      <Media
        src={media.src}
        kind={media.kind}
        startSec={media.startSec}
        motion={data.motion ?? "zoom-in"}
        duration={duration}
        shake={data.shake}
        filter="saturate(0.95) contrast(1.06)"
        scaleBoost={composition.mediaScale}
      />
      <AbsoluteFill
        style={{
          background: centered
            ? "radial-gradient(circle at 50% 44%, rgba(6,6,12,.18) 0%, rgba(6,6,12,.62) 54%, rgba(6,6,12,.94) 100%)"
            : "linear-gradient(180deg, rgba(6,6,12,.78) 0%, rgba(6,6,12,.14) 36%, rgba(6,6,12,.32) 60%, rgba(6,6,12,.92) 100%)",
        }}
      />
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} />
      <div
        style={{
          position: "absolute",
          top: vertical ? height * composition.textY : height * 0.2,
          left: pad,
          right: pad,
          textAlign: composition.textAlign,
        }}
      >
        {data.accent ? (
          <div style={{ display: "flex", justifyContent: centered ? "center" : "flex-start" }}>
            <AccentPill text={data.accent} theme={theme} vertical={vertical} />
          </div>
        ) : null}
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical)}
          theme={theme}
          align={composition.textAlign}
          accentColor={theme.id === "editorial" || theme.id === "swiss" ? "#FFFFFF" : theme.accent}
        />
        <div
          style={{
            width: vertical ? 156 : 124,
            height: 7,
            marginTop: vertical ? 30 : 20,
            marginLeft: centered ? "auto" : 0,
            marginRight: centered ? "auto" : 0,
            borderRadius: theme.id === "swiss" ? 0 : 99,
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.secondary})`,
            transform: `scaleX(${interpolate(enter, [0, 1], [0.2, 1])})`,
            transformOrigin: "left",
          }}
        />
      </div>
      <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 380 : 92 }}>
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={composition.caption}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar index={index} total={totalScenes} duration={duration} theme={theme} vertical={vertical} />
      )}
    </AbsoluteFill>
  );
};

const UgcCamScene: React.FC<SceneProps> = ({ data, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 64 : 72;

  return (
    <AbsoluteFill style={{ backgroundColor: "#09090D", overflow: "hidden" }}>
      <Media
        src={media.src}
        kind={media.kind}
        startSec={media.startSec}
        motion={data.motion ?? "pan-left"}
        duration={duration}
        shake
        filter="contrast(1.03)"
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,.48) 0%, rgba(0,0,0,.04) 28%, rgba(0,0,0,.1) 66%, rgba(0,0,0,.78) 100%)",
        }}
      />
      {/* Native TikTok/Reels style top hook pill */}
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.14 : height * 0.12,
          left: pad,
          right: pad,
          display: "flex",
          justifyContent: "center",
          transform: `translateY(${interpolate(enter, [0, 1], [24, 0])}px)`,
          opacity: enter,
        }}
      >
        <div
          style={{
            padding: vertical ? "18px 28px" : "12px 22px",
            borderRadius: 18,
            background: "rgba(255, 255, 255, 0.94)",
            color: "#111115",
            fontFamily: SANS,
            fontSize: headlineSize(data.headline, vertical, 0.48),
            fontWeight: 800,
            lineHeight: 1.15,
            textAlign: "center",
            boxShadow: "0 14px 40px rgba(0,0,0,0.35)",
            maxWidth: "92%",
          }}
        >
          {data.headline}
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          bottom: vertical ? 320 : 76,
          display: "flex",
          justifyContent: "center",
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant="native"
          align="center"
        />
      </div>
    </AbsoluteFill>
  );
};

const EditorialFrameScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 72;

  const frameBox: React.CSSProperties = vertical
    ? {
        position: "absolute",
        top: height * 0.21,
        left: pad,
        right: pad,
        height: height * 0.42,
      }
    : {
        position: "absolute",
        top: height * 0.19,
        right: pad,
        width: width * 0.44,
        height: height * 0.62,
      };
  const copyBox: React.CSSProperties = vertical
    ? {
        position: "absolute",
        top: height * 0.21 + height * 0.42 + 44,
        left: pad,
        right: pad,
      }
    : {
        position: "absolute",
        top: height * 0.23,
        left: pad,
        width: width * 0.42,
      };

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          ...frameBox,
          borderRadius: theme.radius,
          overflow: "hidden",
          border: `1.5px solid ${theme.hairline}`,
          background: theme.surfaceAlt,
          transform: `translateY(${interpolate(enter, [0, 1], [48, 0])}px)`,
          opacity: enter,
        }}
      >
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion={data.motion ?? "zoom-in"}
          duration={duration}
          shake={data.shake}
        />
      </div>
      <div style={copyBox}>
        {data.kicker ? (
          <div
            style={{
              fontFamily: theme.monoFont,
              fontSize: vertical ? 20 : 14,
              fontWeight: 700,
              letterSpacing: 3,
              color: theme.accent,
              textTransform: "uppercase",
              marginBottom: vertical ? 18 : 12,
            }}
          >
            {data.kicker}
          </div>
        ) : null}
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.72)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          hasShadow={false}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: vertical ? pad : width * 0.5,
          bottom: vertical ? 380 : 92,
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant="editorial"
          onLightSurface={theme.isLight}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const KineticTypeScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(1);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 96;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: theme.isLight ? 0.14 : 0.28 }}>
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion="zoom-out"
          duration={duration}
          filter="blur(28px) saturate(1.25)"
          scaleBoost={1.25}
        />
      </AbsoluteFill>
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          top: "44%",
          transform: "translateY(-55%)",
          textAlign: "center",
        }}
      >
        {data.kicker ? (
          <div
            style={{
              display: "inline-block",
              marginBottom: vertical ? 24 : 16,
              padding: "8px 18px",
              borderRadius: theme.radius,
              background: theme.accent,
              color: theme.accentInk,
              fontFamily: theme.monoFont,
              fontSize: vertical ? 20 : 14,
              fontWeight: 800,
              letterSpacing: 3,
              textTransform: "uppercase",
              opacity: enter,
            }}
          >
            {data.kicker}
          </div>
        ) : null}
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 1.12)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          align="center"
          stagger={3}
          hasShadow={!theme.isLight}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          bottom: vertical ? 380 : 96,
          display: "flex",
          justifyContent: "center",
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={captionVariantFor(props)}
          align="center"
          onLightSurface={theme.isLight}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const PipDemoScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(3);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 72;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0A0A0F", overflow: "hidden" }}>
      <Media
        src={media.src}
        kind={media.kind}
        startSec={media.startSec}
        motion={data.motion ?? "zoom-in"}
        duration={duration}
        shake={data.shake}
        filter="contrast(1.04)"
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(8,8,14,.74) 0%, rgba(8,8,14,.1) 30%, rgba(8,8,14,.25) 62%, rgba(8,8,14,.92) 100%)",
        }}
      />
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} />
      {/* Floating detail inset showing zoomed/alternate crop */}
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.19 : height * 0.18,
          right: pad,
          width: vertical ? 290 : 250,
          height: vertical ? 360 : 260,
          borderRadius: Math.max(12, theme.radius),
          overflow: "hidden",
          border: `2px solid ${theme.accent}`,
          boxShadow: "0 24px 70px rgba(0,0,0,0.55)",
          transform: `translateY(${interpolate(enter, [0, 1], [60, 0])}px)`,
          opacity: enter,
        }}
      >
        <Media
          src={props.productSrc}
          kind={props.productKind}
          startSec={media.startSec + 1.8}
          motion="zoom-in"
          duration={duration}
          scaleBoost={1.2}
        />
        <div
          style={{
            position: "absolute",
            top: 12,
            left: 12,
            padding: "5px 10px",
            borderRadius: 6,
            background: theme.accent,
            color: theme.accentInk,
            fontFamily: theme.monoFont,
            fontSize: vertical ? 15 : 12,
            fontWeight: 800,
            letterSpacing: 1.5,
          }}
        >
          {(data.kicker || "DETAIL").slice(0, 16).toUpperCase()}
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: pad,
          right: vertical ? pad + 310 : pad + 290,
          top: vertical ? height * 0.22 : height * 0.22,
        }}
      >
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.78)}
          theme={theme}
          accentColor={theme.accent}
        />
      </div>
      <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 380 : 92 }}>
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={captionVariantFor(props)}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar index={index} total={totalScenes} duration={duration} theme={theme} vertical={vertical} />
      )}
    </AbsoluteFill>
  );
};

const ProofQuoteScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 80;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: theme.isLight ? 0.12 : 0.22 }}>
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion="zoom-out"
          duration={duration}
          filter="blur(34px)"
          scaleBoost={1.25}
        />
      </AbsoluteFill>
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.22 : height * 0.22,
          left: pad,
          right: pad,
          padding: vertical ? "48px 42px" : "34px 38px",
          borderRadius: theme.radius,
          border: `1.5px solid ${theme.hairline}`,
          borderLeft: `8px solid ${theme.accent}`,
          background: theme.isLight ? "rgba(255,255,255,0.88)" : "rgba(18,18,24,0.84)",
          transform: `translateY(${interpolate(enter, [0, 1], [44, 0])}px)`,
          opacity: enter,
        }}
      >
        <div
          style={{
            fontFamily: theme.monoFont,
            fontSize: vertical ? 20 : 14,
            fontWeight: 700,
            letterSpacing: 3,
            color: theme.accent,
            textTransform: "uppercase",
            marginBottom: vertical ? 22 : 14,
          }}
        >
          {(data.kicker || "PROOF POINT").toUpperCase()}
        </div>
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.78)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          hasShadow={false}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          bottom: vertical ? 380 : 90,
          display: "flex",
          alignItems: "flex-end",
          gap: 24,
        }}
      >
        <div style={{ flex: 1 }}>
          <Captions
            text={data.caption || data.headline}
            duration={duration}
            theme={theme}
            vertical={vertical}
            variant={captionVariantFor(props)}
            onLightSurface={theme.isLight}
          />
        </div>
        <div
          style={{
            width: vertical ? 190 : 150,
            height: vertical ? 230 : 150,
            borderRadius: theme.radius,
            overflow: "hidden",
            border: `2px solid ${theme.hairline}`,
            flexShrink: 0,
          }}
        >
          <Media
            src={media.src}
            kind={media.kind}
            startSec={media.startSec}
            motion="zoom-in"
            duration={duration}
          />
        </div>
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const ChapterCardScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 76;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.19 : height * 0.18,
          left: pad,
          right: pad,
          display: "flex",
          alignItems: "baseline",
          gap: 20,
        }}
      >
        <span
          style={{
            fontFamily: theme.monoFont,
            fontSize: vertical ? 54 : 38,
            fontWeight: 900,
            color: theme.accent,
          }}
        >
          {String(index + 1).padStart(2, "0")}
        </span>
        <span
          style={{
            fontFamily: theme.monoFont,
            fontSize: vertical ? 20 : 15,
            fontWeight: 700,
            letterSpacing: 3,
            color: theme.muted,
            textTransform: "uppercase",
          }}
        >
          {data.kicker || "KEY TAKEAWAY"}
        </span>
      </div>
      <div
        style={{
          position: "absolute",
          top: vertical ? height * 0.25 : height * 0.27,
          left: pad,
          right: vertical ? pad : width * 0.48,
        }}
      >
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.82)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          hasShadow={false}
        />
      </div>
      <div
        style={{
          position: "absolute",
          ...(vertical
            ? { top: height * 0.46, left: pad, right: pad, height: height * 0.26 }
            : { top: height * 0.22, right: pad, width: width * 0.38, height: height * 0.56 }),
          borderRadius: theme.radius,
          overflow: "hidden",
          border: `1.5px solid ${theme.hairline}`,
          opacity: enter,
          transform: `scale(${interpolate(enter, [0, 1], [0.95, 1])})`,
        }}
      >
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion={data.motion ?? "pan-right"}
          duration={duration}
          shake={data.shake}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: vertical ? pad : width * 0.46,
          bottom: vertical ? 380 : 94,
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={captionVariantFor(props)}
          onLightSurface={theme.isLight}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const SplitScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 72;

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
        top: height * 0.18,
        left: pad,
        width: width * 0.44,
        height: height * 0.62,
      };
  const textStyle: React.CSSProperties = vertical
    ? { position: "absolute", top: height * 0.2 + height * 0.4 + 44, left: pad, right: pad }
    : { position: "absolute", top: height * 0.24, left: width * 0.52, right: pad };

  return (
    <AbsoluteFill
      style={{
        background: theme.isLight ? theme.surface : `linear-gradient(160deg, ${theme.surfaceAlt} 0%, ${theme.surface} 78%)`,
        overflow: "hidden",
      }}
    >
      {!theme.isLight && (
        <AbsoluteFill style={{ opacity: 0.35 }}>
          <Media
            src={media.src}
            kind={media.kind}
            startSec={media.startSec}
            motion="zoom-out"
            duration={duration}
            filter="blur(40px) saturate(1.4)"
            scaleBoost={1.3}
          />
        </AbsoluteFill>
      )}
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          ...cardStyle,
          borderRadius: theme.radius,
          overflow: "hidden",
          boxShadow: theme.isLight
            ? `0 24px 60px rgba(0,0,0,0.12), 0 0 0 1.5px ${theme.hairline}`
            : `0 40px 120px rgba(0,0,0,.6), 0 0 0 2px ${theme.accent}55`,
          transform: `translateY(${interpolate(enter, [0, 1], [72, 0])}px) scale(${interpolate(enter, [0, 1], [0.94, 1])})`,
          opacity: enter,
        }}
      >
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion={data.motion ?? "pan-left"}
          duration={duration}
          shake={data.shake}
          filter="saturate(0.96) contrast(1.05)"
        />
      </div>
      <div style={textStyle}>
        {data.accent ? <AccentPill text={data.accent} theme={theme} vertical={vertical} /> : null}
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.76)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          hasShadow={!theme.isLight}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: vertical ? pad : width * 0.52,
          right: pad,
          bottom: vertical ? 380 : 94,
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={captionVariantFor(props)}
          onLightSurface={theme.isLight}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const StatScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const frame = useCurrentFrame();
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 72 : 110;

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: theme.isLight ? 0.16 : 0.45 }}>
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion={data.motion ?? "zoom-out"}
          duration={duration}
          filter={theme.isLight ? "blur(24px)" : "blur(22px) brightness(0.45) saturate(1.3)"}
          scaleBoost={1.25}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 45%, ${theme.accent}22 0%, transparent 62%)`,
        }}
      />
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} onLightSurface={theme.isLight} />
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          top: height * 0.48,
          transform: "translateY(-62%)",
          textAlign: "center",
        }}
      >
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 1.1)}
          theme={theme}
          color={theme.ink}
          accentColor={theme.accent}
          align="center"
          stagger={4}
          hasShadow={!theme.isLight}
        />
        <div
          style={{
            width: vertical ? 200 : 150,
            height: 8,
            margin: `${vertical ? 34 : 24}px auto 0`,
            borderRadius: theme.id === "swiss" ? 0 : 99,
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.secondary})`,
            transform: `scaleX(${interpolate(enter, [0, 1], [0, 1])})`,
          }}
        />
      </div>
      <div
        style={{
          position: "absolute",
          right: vertical ? 76 : 110,
          bottom: vertical ? 540 : 140,
          width: vertical ? 250 : 185,
          height: vertical ? 315 : 230,
          borderRadius: Math.max(10, theme.radius),
          overflow: "hidden",
          boxShadow: `0 26px 80px rgba(0,0,0,.45), 0 0 0 2px ${theme.accent}77`,
          transform: `rotate(${-5 + Math.sin(frame / 20) * 1.5}deg) translateY(${interpolate(enter, [0, 1], [90, 0])}px)`,
          opacity: enter,
        }}
      >
        <Media
          src={media.src}
          kind={media.kind}
          startSec={media.startSec}
          motion="zoom-in"
          duration={duration}
          shake={data.shake}
        />
      </div>
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          bottom: vertical ? 380 : 86,
          display: "flex",
          justifyContent: "flex-start",
        }}
      >
        <Captions
          text={data.caption || data.headline}
          duration={duration}
          theme={theme}
          vertical={vertical}
          variant={captionVariantFor(props)}
          onLightSurface={theme.isLight}
        />
      </div>
      {props.showChrome !== false && (
        <ProgressBar
          index={index}
          total={totalScenes}
          duration={duration}
          theme={theme}
          vertical={vertical}
          onLightSurface={theme.isLight}
        />
      )}
    </AbsoluteFill>
  );
};

const EndScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const frame = useCurrentFrame();
  const { height, width } = useVideoConfig();
  const vertical = height > width;
  const enter = useEnter(5);
  const media = resolveSceneMedia(data, props);
  const source = props.adCardSrc || media.src;
  const pad = vertical ? 72 : 76;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0B12", overflow: "hidden" }}>
      <Media
        src={source}
        kind={props.adCardSrc ? "image" : media.kind}
        startSec={props.adCardSrc ? 0 : media.startSec}
        motion="zoom-out"
        duration={duration}
        filter="saturate(0.95)"
      />
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(6,6,12,.72) 0%, rgba(6,6,12,.28) 36%, rgba(6,6,12,.92) 100%)",
        }}
      />
      <TopBar props={props} theme={theme} vertical={vertical} kicker={data.kicker} />
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          top: vertical ? height * 0.28 : height * 0.2,
          transform: `translateY(${interpolate(enter, [0, 1], [50, 0])}px)`,
          opacity: enter,
        }}
      >
        <div
          style={{
            fontFamily: theme.monoFont,
            fontSize: vertical ? 26 : 20,
            fontWeight: 900,
            letterSpacing: 5,
            color: theme.accent,
            marginBottom: vertical ? 24 : 16,
          }}
        >
          {props.brandName.toUpperCase().slice(0, 28)}
        </div>
        <KineticText
          text={data.headline}
          size={headlineSize(data.headline, vertical, 0.9)}
          theme={theme}
          accentColor={theme.accent}
        />
        {props.offer ? (
          <div
            style={{
              marginTop: vertical ? 30 : 20,
              display: "inline-block",
              padding: vertical ? "12px 24px" : "9px 18px",
              borderRadius: Math.min(14, theme.radius),
              border: `2px dashed ${theme.accent}`,
              color: theme.accent,
              fontFamily: theme.monoFont,
              fontSize: vertical ? 26 : 18,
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
          left: pad,
          right: pad,
          bottom: vertical ? 440 : 120,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 14,
            padding: vertical ? "22px 36px" : "15px 26px",
            borderRadius: Math.min(18, theme.radius),
            background: theme.accent,
            color: theme.accentInk,
            fontFamily: theme.bodyFont,
            fontSize: vertical ? 32 : 21,
            fontWeight: 900,
            letterSpacing: 1.4,
            textTransform: "uppercase",
            boxShadow: `0 14px 56px ${theme.accent}66`,
            transform: `scale(${1 + Math.sin(frame / 6) * 0.025})`,
          }}
        >
          {props.cta}
          <span style={{ fontSize: "1.15em" }}>↗</span>
        </div>
        <div style={{ marginTop: vertical ? 28 : 18 }}>
          <Captions
            text={data.caption || data.headline}
            duration={duration}
            theme={theme}
            vertical={vertical}
            variant={captionVariantFor(props)}
          />
        </div>
      </div>
      {props.showChrome !== false && (
        <ProgressBar index={index} total={totalScenes} duration={duration} theme={theme} vertical={vertical} />
      )}
    </AbsoluteFill>
  );
};

/* ------------------------------------------------------------- art direction */

const useArtEnter = (delay = 2): number => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 17, stiffness: 150, mass: 0.7 },
  });
};

const ArtBackdrop: React.FC<{
  direction: ArtDirection;
  theme: ReelTheme;
  vertical: boolean;
  duration: number;
}> = ({ direction, theme, vertical, duration }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [0, Math.max(1, duration)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (direction === "signal") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#08080B", overflow: "hidden" }}>
        <AbsoluteFill
          style={{
            backgroundImage:
              "repeating-linear-gradient(0deg, rgba(255,255,255,.035) 0px, rgba(255,255,255,.035) 1px, transparent 1px, transparent 6px), repeating-linear-gradient(90deg, rgba(255,255,255,.025) 0px, rgba(255,255,255,.025) 1px, transparent 1px, transparent 72px)",
            transform: `translateY(${(frame % 6) - 3}px)`,
            opacity: 0.75,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: `${t * 112 - 12}%`,
            height: vertical ? 180 : 90,
            background: `linear-gradient(180deg, transparent, ${theme.accent}22, transparent)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (direction === "kinetic") {
    return (
      <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
        <div
          style={{
            position: "absolute",
            width: vertical ? 420 : 280,
            height: vertical ? 420 : 280,
            top: -140,
            right: -120,
            borderRadius: "50%",
            background: theme.secondary,
            opacity: 0.5,
            transform: `translate(${interpolate(t, [0, 1], [0, -70])}px, ${interpolate(t, [0, 1], [0, 50])}px)`,
          }}
        />
        <div
          style={{
            position: "absolute",
            width: vertical ? 300 : 220,
            height: vertical ? 300 : 220,
            bottom: -130,
            left: -90,
            background: theme.accent,
            opacity: 0.32,
            transform: `rotate(${interpolate(t, [0, 1], [0, 28])}deg)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (direction === "documentary") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#090909", overflow: "hidden" }}>
        <AbsoluteFill
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 30%, rgba(255,255,255,.06) 0 1px, transparent 1px), radial-gradient(circle at 72% 64%, rgba(255,255,255,.05) 0 1px, transparent 1px)",
            backgroundSize: "9px 9px, 13px 13px",
            opacity: 0.5,
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            boxShadow: "inset 0 0 180px rgba(0,0,0,.7)",
          }}
        />
      </AbsoluteFill>
    );
  }

  if (direction === "swiss-chapter") {
    return (
      <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
        <AbsoluteFill
          style={{
            backgroundImage: `linear-gradient(90deg, ${theme.hairline} 1px, transparent 1px)`,
            backgroundSize: "25% 100%",
            opacity: 0.55,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: vertical ? "18%" : "22%",
            height: 1,
            background: theme.hairline,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (direction === "end-card") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#0A0A0E", overflow: "hidden" }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(circle at 50% 42%, ${theme.accent}2A 0%, transparent 56%)`,
            transform: `scale(${1.05 + t * 0.1})`,
          }}
        />
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: theme.surface, overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(90deg, ${theme.hairline} 1px, transparent 1px)`,
          backgroundSize: "33.333% 100%",
          opacity: 0.4,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: vertical ? "14%" : "18%",
          bottom: vertical ? "14%" : "18%",
          left: vertical ? 46 : 64,
          width: 1,
          background: theme.hairline,
        }}
      />
    </AbsoluteFill>
  );
};

const ArtHeadline: React.FC<{
  text: string;
  size: number;
  theme: ReelTheme;
  direction: ArtDirection;
  color?: string;
  align?: "left" | "center";
}> = ({ text, size, theme, direction, color = "#FFFFFF", align = "left" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 12);

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: align === "center" ? "center" : "flex-start",
        gap: `${size * 0.06}px ${size * 0.2}px`,
        fontFamily:
          direction === "editorial-grid" || direction === "swiss-chapter"
            ? theme.headingFont
            : theme.bodyFont,
        fontWeight:
          direction === "kinetic" ? 900 : direction === "signal" ? 800 : theme.headingWeight,
        fontSize: size,
        lineHeight: direction === "editorial-grid" ? 1.08 : 0.98,
        letterSpacing: direction === "signal" ? -size * 0.045 : -size * 0.025,
        textTransform: direction === "signal" || direction === "kinetic" ? "uppercase" : "none",
        color,
      }}
    >
      {words.map((word, index) => {
        const enter = spring({
          frame: Math.max(0, frame - 3 - index * 2.5),
          fps,
          config: { damping: 16, stiffness: 140, mass: 0.7 },
        });
        const isLast = index === words.length - 1;
        const kinetic = direction === "kinetic" && index % 3 === 1;
        return (
          <span
            key={`${index}-${word}`}
            style={{
              display: "inline-block",
              opacity: enter,
              transform: `translateY(${interpolate(enter, [0, 1], [size * 0.5, 0])}px) rotate(${interpolate(enter, [0, 1], [direction === "kinetic" ? -4 : 0, 0])}deg)`,
              background: kinetic ? theme.accent : "transparent",
              color: kinetic ? theme.accentInk : color,
              padding: kinetic ? `0 ${size * 0.08}px` : 0,
              WebkitTextStroke:
                direction === "signal" && isLast
                  ? `${Math.max(1, size * 0.014)}px ${theme.accent}`
                  : undefined,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

const ArtScene: React.FC<SceneProps> = ({ data, index, totalScenes, props, theme, duration }) => {
  const { height, width } = useVideoConfig();
  const frame = useCurrentFrame();
  const t = interpolate(frame, [0, Math.max(1, duration)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const vertical = height > width;
  const direction = data.artDirection ?? "editorial-grid";
  const enter = useArtEnter(2);
  const media = resolveSceneMedia(data, props);
  const pad = vertical ? 66 : 64;
  const size = headlineSize(data.headline, vertical, direction === "kinetic" ? 0.92 : 0.76);
  const kicker = data.kicker || props.creativeFormat?.replace(/_/g, " ") || props.platform;

  const mediaNode = (
    <Media
      src={media.src}
      kind={media.kind}
      startSec={media.startSec}
      motion={data.motion ?? "zoom-in"}
      duration={duration}
      shake={data.shake}
      filter={
        direction === "signal"
          ? "grayscale(0.72) contrast(1.28)"
          : direction === "documentary"
            ? "contrast(1.05) saturate(0.9)"
            : undefined
      }
      scaleBoost={direction === "editorial-grid" ? 1.04 : 1.08}
    />
  );

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <ArtBackdrop direction={direction} theme={theme} vertical={vertical} duration={duration} />

      {direction === "editorial-grid" ? (
        <>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.18 : height * 0.2,
              left: pad,
              right: pad,
              height: vertical ? height * 0.4 : height * 0.5,
              borderRadius: theme.radius,
              overflow: "hidden",
              border: `1px solid ${theme.hairline}`,
              opacity: enter,
              transform: `translateY(${interpolate(enter, [0, 1], [46, 0])}px)`,
            }}
          >
            {mediaNode}
          </div>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.62 : height * 0.72,
              left: pad,
              right: pad,
              opacity: enter,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginBottom: 14 }}>
              <span style={{ fontFamily: theme.monoFont, fontSize: vertical ? 22 : 16, color: theme.accent }}>
                {String(index + 1).padStart(2, "0")}
              </span>
              <span style={{ fontFamily: theme.monoFont, fontSize: vertical ? 17 : 12, letterSpacing: 3, color: theme.muted, textTransform: "uppercase" }}>
                {kicker}
              </span>
            </div>
            <ArtHeadline text={data.headline} size={size * 0.78} theme={theme} direction={direction} color={theme.ink} />
          </div>
          <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 96 : 48 }}>
            <Captions text={data.caption} duration={duration} theme={theme} vertical={vertical} variant="editorial" onLightSurface />
          </div>
        </>
      ) : null}

      {direction === "signal" ? (
        <>
          <AbsoluteFill style={{ opacity: 0.7 }}>{mediaNode}</AbsoluteFill>
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(4,4,8,.86) 0%, rgba(4,4,8,.28) 46%, rgba(4,4,8,.94) 100%)",
            }}
          />
          <div style={{ position: "absolute", top: vertical ? height * 0.16 : height * 0.16, left: pad, right: pad }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 14px",
                border: `1px solid ${theme.accent}`,
                color: theme.accent,
                fontFamily: theme.monoFont,
                fontSize: vertical ? 16 : 12,
                letterSpacing: 3,
                textTransform: "uppercase",
              }}
            >
              <span style={{ width: 8, height: 8, background: theme.accent }} />
              {kicker}
            </div>
          </div>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.28 : height * 0.3,
              left: pad,
              right: pad,
              transform: `translateX(${interpolate(enter, [0, 1], [34, 0])}px)`,
              opacity: enter,
            }}
          >
            <ArtHeadline text={data.headline} size={size} theme={theme} direction={direction} />
          </div>
          <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 110 : 54 }}>
            <Captions text={data.caption} duration={duration} theme={theme} vertical={vertical} variant="native" />
          </div>
        </>
      ) : null}

      {direction === "kinetic" ? (
        <>
          <AbsoluteFill style={{ opacity: 0.82 }}>{mediaNode}</AbsoluteFill>
          <AbsoluteFill style={{ background: "linear-gradient(140deg, rgba(8,8,12,.35), rgba(8,8,12,.9))" }} />
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.19 : height * 0.2,
              left: pad,
              right: pad,
              transform: `rotate(${interpolate(frame, [0, duration], [-1.5, 1.5])}deg)`,
              opacity: enter,
            }}
          >
            <ArtHeadline text={data.headline} size={size * 1.04} theme={theme} direction={direction} />
          </div>
          <div
            style={{
              position: "absolute",
              left: pad,
              top: vertical ? height * 0.55 : height * 0.58,
              display: "flex",
              gap: 8,
            }}
          >
            {[0, 1, 2, 3].map((bar) => (
              <div
                key={bar}
                style={{
                  width: vertical ? 76 : 52,
                  height: 8,
                  background: bar === index % 4 ? theme.accent : "rgba(255,255,255,.28)",
                  transform: `scaleX(${interpolate(t, [0, 1], [0.3, 1])})`,
                  transformOrigin: "left",
                }}
              />
            ))}
          </div>
          <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 104 : 52 }}>
            <Captions text={data.caption} duration={duration} theme={theme} vertical={vertical} variant="burst" />
          </div>
        </>
      ) : null}

      {direction === "documentary" ? (
        <>
          <AbsoluteFill>{mediaNode}</AbsoluteFill>
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(0,0,0,.5) 0%, rgba(0,0,0,.05) 38%, rgba(0,0,0,.86) 100%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: vertical ? 112 : 48,
              left: pad,
              right: pad,
              display: "flex",
              justifyContent: "space-between",
              fontFamily: theme.monoFont,
              fontSize: vertical ? 16 : 12,
              color: "rgba(255,255,255,.82)",
              letterSpacing: 2,
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 9, height: 9, borderRadius: 99, background: "#FF3B30", opacity: frame % 26 < 13 ? 1 : 0.35 }} />
              REC
            </span>
            <span>{String(Math.floor(frame / 24)).padStart(2, "0")}:{String(frame % 24).padStart(2, "0")}</span>
          </div>
          <div
            style={{
              position: "absolute",
              left: pad,
              right: pad,
              bottom: vertical ? height * 0.3 : height * 0.28,
              opacity: enter,
              transform: `translateY(${interpolate(enter, [0, 1], [30, 0])}px)`,
            }}
          >
            <div
              style={{
                display: "inline-block",
                padding: "8px 14px",
                marginBottom: 18,
                borderRadius: 8,
                background: theme.accent,
                color: theme.accentInk,
                fontFamily: theme.monoFont,
                fontSize: vertical ? 16 : 12,
                fontWeight: 800,
                letterSpacing: 2,
                textTransform: "uppercase",
              }}
            >
              {kicker}
            </div>
            <ArtHeadline text={data.headline} size={size * 0.7} theme={theme} direction={direction} />
          </div>
          <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 118 : 54 }}>
            <Captions text={data.caption} duration={duration} theme={theme} vertical={vertical} variant="native" align="center" />
          </div>
        </>
      ) : null}

      {direction === "swiss-chapter" ? (
        <>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.22 : height * 0.24,
              right: pad,
              width: vertical ? width * 0.64 : width * 0.45,
              height: vertical ? height * 0.38 : height * 0.52,
              overflow: "hidden",
              border: `1px solid ${theme.hairline}`,
              opacity: enter,
            }}
          >
            {mediaNode}
          </div>
          <div style={{ position: "absolute", left: pad, top: vertical ? height * 0.24 : height * 0.26, right: vertical ? pad : width * 0.52 }}>
            <span
              style={{
                fontFamily: theme.monoFont,
                fontSize: vertical ? 94 : 68,
                fontWeight: 900,
                lineHeight: 0.9,
                color: theme.accent,
              }}
            >
              {String(index + 1).padStart(2, "0")}
            </span>
            <div
              style={{
                width: vertical ? 64 : 44,
                height: vertical ? 12 : 9,
                background: theme.secondary,
                marginTop: vertical ? 22 : 16,
              }}
            />
            <div style={{ marginTop: vertical ? 28 : 20, opacity: enter }}>
              <ArtHeadline text={data.headline} size={size * 0.62} theme={theme} direction={direction} color={theme.ink} />
            </div>
          </div>
          <div style={{ position: "absolute", left: pad, right: vertical ? pad : width * 0.52, bottom: vertical ? 104 : 50 }}>
            <Captions text={data.caption} duration={duration} theme={theme} vertical={vertical} variant="editorial" onLightSurface />
          </div>
        </>
      ) : null}

      {direction === "end-card" ? (
        <>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.15 : height * 0.14,
              left: pad,
              right: pad,
              height: vertical ? height * 0.42 : height * 0.48,
              overflow: "hidden",
              borderRadius: theme.radius,
              opacity: enter,
            }}
          >
            {mediaNode}
          </div>
          <div
            style={{
              position: "absolute",
              top: vertical ? height * 0.61 : height * 0.65,
              left: pad,
              right: pad,
              textAlign: "center",
            }}
          >
            <p
              style={{
                fontFamily: theme.monoFont,
                fontSize: vertical ? 18 : 13,
                letterSpacing: 4,
                color: theme.muted,
                textTransform: "uppercase",
                marginBottom: vertical ? 18 : 12,
              }}
            >
              {data.accent || props.cta}
            </p>
            <ArtHeadline text={data.headline} size={size * 0.72} theme={theme} direction={direction} align="center" />
            <div
              style={{
                width: interpolate(enter, [0, 1], [0, vertical ? 220 : 150]),
                height: 6,
                margin: `${vertical ? 30 : 20}px auto 0`,
                background: theme.accent,
              }}
            />
          </div>
          <div style={{ position: "absolute", left: pad, right: pad, bottom: vertical ? 92 : 44 }}>
            <Captions text={data.caption || props.cta} duration={duration} theme={theme} vertical={vertical} variant="burst" align="center" />
          </div>
        </>
      ) : null}

      {props.showChrome !== false && direction !== "documentary" ? (
        <div
          style={{
            position: "absolute",
            left: pad,
            right: pad,
            bottom: vertical ? 42 : 22,
            display: "flex",
            gap: 6,
          }}
        >
          {Array.from({ length: totalScenes }, (_, bar) => (
            <div
              key={bar}
              style={{
                flex: 1,
                height: 3,
                background: bar <= index ? theme.accent : "rgba(255,255,255,.22)",
                opacity: bar === index ? 1 : 0.45,
              }}
            />
          ))}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

const LAYOUTS: Record<SceneLayout, React.FC<SceneProps>> = {
  hero: HeroScene,
  split: SplitScene,
  stat: StatScene,
  end: EndScene,
  "ugc-cam": UgcCamScene,
  "editorial-frame": EditorialFrameScene,
  "kinetic-type": KineticTypeScene,
  "pip-demo": PipDemoScene,
  "proof-quote": ProofQuoteScene,
  "chapter-card": ChapterCardScene,
};

const Scene: React.FC<SceneProps> = (sceneProps) => {
  if (sceneProps.data.artDirection) return <ArtScene {...sceneProps} />;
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
  const theme = resolveTheme(props);
  const safeScenes = props.scenes.slice(0, 6);
  while (safeScenes.length < 3) {
    safeScenes.push({
      headline: props.productName,
      caption: props.productName,
      closing: safeScenes.length === 2,
    });
  }
  const durations =
    props.sceneDurations?.length === safeScenes.length
      ? props.sceneDurations
      : safeScenes.map(() => DEFAULT_SCENE_FRAMES);

  const children: React.ReactNode[] = [];
  safeScenes.forEach((scene, index) => {
    children.push(
      <TransitionSeries.Sequence key={`scene-${index}`} durationInFrames={durations[index]}>
        <Scene
          data={scene}
          index={index}
          totalScenes={safeScenes.length}
          props={props}
          theme={theme}
          duration={durations[index]}
        />
      </TransitionSeries.Sequence>
    );
    if (index < safeScenes.length - 1) {
      const kind =
        safeScenes[index + 1].transition ??
        DEFAULT_TRANSITIONS[index % DEFAULT_TRANSITIONS.length];
      children.push(
        transitionElement(kind, `transition-${index}`, DIRECTIONS[index % DIRECTIONS.length])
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
