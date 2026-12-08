"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Loader2, Plug, Unplug } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  PublishingConfig,
  SocialPlatform,
  TikTokPrivacyLevel,
  YouTubePrivacyStatus,
} from "@/lib/types";

interface PlatformAccount {
  platform: SocialPlatform;
  connected: boolean;
  accountId: string | null;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  capabilities: string[];
  reauthRequired: boolean;
}

interface PlatformSetup {
  platform: SocialPlatform;
  configured: boolean;
  missing: string[];
  redirectUri: string;
  requiredEnv: string[];
}

interface PlatformInfo {
  id: SocialPlatform;
  label: string;
  media: "photo" | "video" | "both";
  requiresTitle: boolean;
  captionLimit: number;
  privacyLevels: readonly string[];
  connectHint: string;
  connected: boolean;
  account: PlatformAccount | null;
  setup: PlatformSetup | null;
  tiktok_settings?: {
    privacyLevels: TikTokPrivacyLevel[];
    maxVideoDurationSec: number | null;
    commentsDisabled: boolean | null;
    duetDisabled: boolean | null;
    stitchDisabled: boolean | null;
  } | null;
}

interface PlatformsPayload {
  configured: boolean;
  backend?: string;
  error?: string;
  profile: { username: string; display_name: string | null } | null;
  platforms: PlatformInfo[];
}

interface PlatformSettingsPanelProps {
  config: PublishingConfig | null;
  onChange: (config: PublishingConfig) => void;
}

const DEFAULT_CONFIG: PublishingConfig = {
  app_url: null,
  default_platforms: ["instagram", "tiktok"],
  tiktok_privacy_level: null,
  tiktok_post_mode: "DIRECT_POST",
  youtube_privacy_status: "public",
  youtube_category_id: "22",
  youtube_tags: [],
  youtube_notify_subscribers: true,
  youtube_default_language: "en",
  youtube_playlist_id: null,
  utm_base_url: null,
};

const TIKTOK_PRIVACY: Array<{ value: TikTokPrivacyLevel; label: string }> = [
  { value: "PUBLIC_TO_EVERYONE", label: "Public to everyone" },
  { value: "MUTUAL_FOLLOW_FRIENDS", label: "Mutual follow friends" },
  { value: "FOLLOWER_OF_CREATOR", label: "Followers of creator" },
  { value: "SELF_ONLY", label: "Only me" },
];

const YOUTUBE_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: "22", label: "People & Blogs" },
  { value: "27", label: "Education" },
  { value: "26", label: "Howto & Style" },
  { value: "10", label: "Music" },
  { value: "1", label: "Film & Animation" },
  { value: "28", label: "Science & Technology" },
];

export function PlatformSettingsPanel({
  config,
  onChange,
}: PlatformSettingsPanelProps) {
  const [data, setData] = useState<PlatformsPayload | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);

  const effective: PublishingConfig = { ...DEFAULT_CONFIG, ...(config ?? {}) };

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/platforms", { cache: "no-store" });
      const payload = (await res.json()) as PlatformsPayload;
      setData(payload);
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function update(patch: Partial<PublishingConfig>) {
    onChange({ ...effective, ...patch });
  }

  async function connect(platform: SocialPlatform) {
    setBusy(platform);
    try {
      const res = await fetch("/api/platforms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect",
          platform,
          redirect_url: `${window.location.origin}/?connected=${platform}`,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Could not start connection");
      window.open(payload.url, "_blank", "noopener,noreferrer");
      toast.success(
        payload.is_connect_page
          ? "Connect page opened. Pick the account there."
          : "Authorize in the opened tab, then refresh."
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not start connection"
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(platform: SocialPlatform) {
    setBusy(platform);
    try {
      const res = await fetch("/api/platforms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect", platform }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Could not disconnect");
      toast.success("Disconnected");
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not disconnect"
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold">Platforms</span>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-[10px]">
            {data?.backend === "self-hosted"
              ? "self-hosted backend"
              : "publishing backend"}
          </Badge>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowGuide((v) => !v)}
          >
            Setup guide
          </Button>
        </div>
      </div>

      {!data?.configured && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-700 dark:text-amber-300">
          {data?.error ??
            "No publishing OAuth app is configured. Add Instagram, TikTok or Google credentials to .env.local and restart the app."}
        </div>
      )}

      {data?.error && data.configured && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] text-destructive">
          {data.error}
        </div>
      )}

      {data?.platforms.map((platform) => (
        <div
          key={platform.id}
          className="space-y-2 rounded-md border border-border bg-card p-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">{platform.label}</span>
              <Badge
                variant={platform.connected ? "secondary" : "outline"}
                className="text-[10px]"
              >
                {platform.connected ? "connected" : "not connected"}
              </Badge>
              {platform.account?.reauthRequired && (
                <Badge variant="outline" className="text-[10px]">
                  needs reconnect
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {platform.connected ? (
                <>
                  {platform.account?.handle && (
                    <span className="text-[11px] text-muted-foreground">
                      @{platform.account.handle}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => disconnect(platform.id)}
                    disabled={busy === platform.id}
                  >
                    <Unplug className="size-3.5" />
                    Disconnect
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => connect(platform.id)}
                  disabled={
                    busy === platform.id ||
                    platform.setup?.configured === false
                  }
                  title={
                    platform.setup?.configured === false
                      ? `Add ${platform.setup.missing.join(", ")} to .env.local`
                      : undefined
                  }
                >
                  {busy === platform.id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plug className="size-3.5" />
                  )}
                  Connect
                </Button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-muted-foreground">
            {platform.connectHint}
            {platform.media === "video" && " Video only."}
            {platform.requiresTitle && " A title is required."}
          </p>

          {platform.setup && !platform.setup.configured ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] text-amber-700 dark:text-amber-300">
              Add {platform.setup.missing.join(", ")} to{" "}
              <code>.env.local</code> and restart. Redirect URI:{" "}
              <code className="break-all">{platform.setup.redirectUri}</code>
            </p>
          ) : null}

          {platform.setup?.configured && !platform.connected ? (
            <p className="text-[10px] text-muted-foreground">
              Redirect URI to allow in the provider console:{" "}
              <code className="break-all">{platform.setup.redirectUri}</code>
            </p>
          ) : null}

          {platform.account?.capabilities?.length ? (
            <p className="text-[10px] text-muted-foreground">
              Capabilities: {platform.account.capabilities.join(", ")}
            </p>
          ) : null}

          {platform.id === "tiktok" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Privacy level
                </label>
                <select
                  aria-label="TikTok privacy level"
                  value={effective.tiktok_privacy_level ?? ""}
                  onChange={(e) =>
                    update({
                      tiktok_privacy_level: e.target.value
                        ? (e.target.value as TikTokPrivacyLevel)
                        : null,
                    })
                  }
                  className="h-8 w-full rounded-md border border-border bg-card px-2 text-xs"
                >
                  <option value="">Account default</option>
                  {TIKTOK_PRIVACY.map((option) => {
                    const allowed =
                      platform.tiktok_settings?.privacyLevels?.length
                        ? platform.tiktok_settings.privacyLevels.includes(
                            option.value
                          )
                        : true;
                    return (
                      <option key={option.value} value={option.value}>
                        {option.label}
                        {allowed ? "" : " (not available on this account)"}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Post mode
                </label>
                <select
                  aria-label="TikTok post mode"
                  value={effective.tiktok_post_mode}
                  onChange={(e) =>
                    update({
                      tiktok_post_mode:
                        e.target.value === "MEDIA_UPLOAD"
                          ? "MEDIA_UPLOAD"
                          : "DIRECT_POST",
                    })
                  }
                  className="h-8 w-full rounded-md border border-border bg-card px-2 text-xs"
                >
                  <option value="DIRECT_POST">Publish now</option>
                  <option value="MEDIA_UPLOAD">Save to TikTok drafts</option>
                </select>
              </div>
              {platform.tiktok_settings?.maxVideoDurationSec ? (
                <p className="text-[11px] text-muted-foreground sm:col-span-2">
                  This account can post videos up to{" "}
                  {platform.tiktok_settings.maxVideoDurationSec}s.
                </p>
              ) : null}
            </div>
          )}

          {platform.id === "youtube" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Visibility
                </label>
                <select
                  aria-label="YouTube visibility"
                  value={effective.youtube_privacy_status}
                  onChange={(e) =>
                    update({
                      youtube_privacy_status: e.target.value as YouTubePrivacyStatus,
                    })
                  }
                  className="h-8 w-full rounded-md border border-border bg-card px-2 text-xs"
                >
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Category
                </label>
                <select
                  aria-label="YouTube category"
                  value={effective.youtube_category_id}
                  onChange={(e) =>
                    update({ youtube_category_id: e.target.value })
                  }
                  className="h-8 w-full rounded-md border border-border bg-card px-2 text-xs"
                >
                  {YOUTUBE_CATEGORIES.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Default tags (comma separated)
                </label>
                <Input
                  value={effective.youtube_tags.join(", ")}
                  onChange={(e) =>
                    update({
                      youtube_tags: e.target.value
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] text-muted-foreground sm:col-span-2">
                <input
                  type="checkbox"
                  checked={effective.youtube_notify_subscribers}
                  onChange={(e) =>
                    update({ youtube_notify_subscribers: e.target.checked })
                  }
                />
                Notify subscribers when a video goes live
              </label>
            </div>
          )}
        </div>
      ))}

      <div className="space-y-1">
        <label className="text-[11px] font-medium text-muted-foreground">
          Default platforms for new creatives
        </label>
        <div className="flex gap-1.5">
          {(["instagram", "tiktok", "youtube"] as SocialPlatform[]).map(
            (platform) => (
              <button
                key={platform}
                type="button"
                onClick={() =>
                  update({
                    default_platforms: effective.default_platforms.includes(
                      platform
                    )
                      ? effective.default_platforms.filter((p) => p !== platform)
                      : [...effective.default_platforms, platform],
                  })
                }
                className={`rounded-md border px-2 py-1 text-[11px] ${
                  effective.default_platforms.includes(platform)
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border text-muted-foreground"
                }`}
              >
                {platform}
              </button>
            )
          )}
        </div>
      </div>

      {showGuide && (
        <div className="space-y-2 rounded-md border border-border bg-card p-3 text-[11px] leading-5 text-muted-foreground">
          <p className="text-xs font-semibold text-foreground">
            How the self-hosted connection works
          </p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>
              Create one OAuth app per platform: Instagram Login for Business
              (<code>INSTAGRAM_APP_ID</code> / <code>INSTAGRAM_APP_SECRET</code>
              ), TikTok (<code>TIKTOK_CLIENT_KEY</code> /{" "}
              <code>TIKTOK_CLIENT_SECRET</code>) or Google (
              <code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code>
              ). Add them to <code>.env.local</code>.
            </li>
            <li>
              Set <code>NEXT_PUBLIC_APP_URL</code> to the public HTTPS URL of
              this app and register{" "}
              <code>{`{APP_URL}/api/platforms/callback`}</code> as the redirect
              URI in every provider console.
            </li>
            <li>
              Set <code>ROAM_TOKEN_SECRET</code> to a long random string. OAuth
              tokens are encrypted with it before they are written to the
              database.
            </li>
            <li>
              Press <strong>Connect</strong> above. Roam opens the provider,
              exchanges the code server-side and stores the connection itself —
              no third-party publishing service involved.
            </li>
            <li>
              Publishing needs a public media URL for Instagram and TikTok
              photos. Configure <code>R2_PUBLIC_BASE_URL</code> (or a public
              domain) so the provider can download the asset.
            </li>
          </ol>
          <p>
            Full guide:{" "}
            <a
              href="/documentation/platform-setup"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary underline"
            >
              Platform setup guide
              <ExternalLink className="size-3" />
            </a>
          </p>
        </div>
      )}
    </div>
  );
}
