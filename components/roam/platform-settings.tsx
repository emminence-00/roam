"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Loader2, Plug, Settings2, Trash2, Unplug } from "lucide-react";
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
  source: "database" | "env" | null;
  clientId: string;
  loginConfigId: string | null;
  hasSecret: boolean;
  problem: string | null;
  webhookUrl: string | null;
  webhookVerifyTokenConfigured: boolean;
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
  publisher?: "bundle-social" | "instagram-publisher" | "meta-oauth" | null;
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
  app_url?: string;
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

/** Origin of a URL, or "" when the value is not a valid absolute URL. */
function originOf(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

/** Where the user creates the OAuth app, and what its fields are called. */
const APP_SETUP: Record<
  SocialPlatform,
  {
    consoleUrl: string;
    consoleLabel: string;
    idLabel: string;
    secretLabel: string;
    steps: string[];
  }
> = {
  instagram: {
    consoleUrl: "https://developers.facebook.com/apps",
    consoleLabel: "Meta for Developers",
    idLabel: "Meta / Instagram App ID",
    secretLabel: "Meta / Instagram App Secret",
    steps: [
      "Use the Instagram API with Unified Login configuration shown in Meta. Copy the Meta App ID, Meta App Secret, and configuration ID (config_id).",
      "Add the permissions instagram_basic, instagram_content_publish, and instagram_manage_insights to that configuration.",
      "Register the exact Redirect URI shown below in the configuration. If Meta currently lists only the site root, add the full /api/platforms/callback URL and select it.",
      "In Development mode, connect an Instagram professional account that can access the app and share that account during login.",
      "Under Webhooks, use the separate Webhook callback URL shown above and INSTAGRAM_WEBHOOK_VERIFY_TOKEN as the verify token.",
    ],
  },
  tiktok: {
    consoleUrl: "https://developers.tiktok.com/apps",
    consoleLabel: "TikTok for Developers",
    idLabel: "Client key",
    secretLabel: "Client secret",
    steps: [
      "Create an app and add Login Kit + Content Posting API.",
      "Copy the Client key and Client secret into the fields below.",
      "Add the redirect URI shown below to the app's Login Kit settings.",
    ],
  },
  youtube: {
    consoleUrl: "https://console.cloud.google.com/apis/credentials",
    consoleLabel: "Google Cloud Console",
    idLabel: "OAuth Client ID",
    secretLabel: "OAuth Client secret",
    steps: [
      "Create a project and enable the YouTube Data API v3.",
      "Create an OAuth client ID of type Web application.",
      "Add the redirect URI shown below as an authorized redirect URI.",
    ],
  },
};

export function PlatformSettingsPanel({
  config,
  onChange,
}: PlatformSettingsPanelProps) {
  const [data, setData] = useState<PlatformsPayload | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [setupOpen, setSetupOpen] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<
    Record<
      string,
      { clientId: string; clientSecret: string; loginConfigId: string }
    >
  >({});

  useEffect(() => {
    if (!data?.platforms) return;
    setSetupOpen((current) => {
      const next = { ...current };
      for (const platform of data.platforms) {
        if (next[platform.id] === undefined) {
          next[platform.id] = !platform.connected && platform.setup?.configured === false;
        }
      }
      return next;
    });
  }, [data]);

  const effective: PublishingConfig = { ...DEFAULT_CONFIG, ...(config ?? {}) };

  // The browser origin is what the provider will actually be redirecting back
  // to, so compare it with the configured URL and warn on a mismatch.
  const [currentOrigin, setCurrentOrigin] = useState("");
  useEffect(() => {
    setCurrentOrigin(window.location.origin);
  }, []);

  const effectiveAppUrl = (effective.app_url ?? data?.app_url ?? "")
    .trim()
    .replace(/\/+$/, "");
  const appUrlMismatch =
    Boolean(currentOrigin) &&
    Boolean(effectiveAppUrl) &&
    originOf(effectiveAppUrl) !== currentOrigin;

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
      // OAuth works best as a same-tab redirect (avoids popup blockers and lost state).
      window.location.assign(payload.url);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not start connection"
      );
      setBusy(null);
    }
  }

  async function disconnect(platform: SocialPlatform) {
    if (
      platform === "instagram" &&
      data?.platforms.find((item) => item.id === platform)?.publisher ===
        "bundle-social" &&
      !window.confirm(
        "Disconnecting Instagram in Bundle also removes it from Bundle's scheduled posts. Continue?"
      )
    ) {
      return;
    }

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

  function draftFor(platform: PlatformInfo) {
    return (
      drafts[platform.id] ?? {
        clientId: platform.setup?.clientId ?? "",
        clientSecret: "",
        loginConfigId: platform.setup?.loginConfigId ?? "",
      }
    );
  }

  function setDraft(
    platform: PlatformInfo,
    patch: Partial<{
      clientId: string;
      clientSecret: string;
      loginConfigId: string;
    }>
  ) {
    setDrafts((current) => ({
      ...current,
      [platform.id]: { ...draftFor(platform), ...patch },
    }));
  }

  async function saveCredentials(platform: PlatformInfo) {
    const draft = draftFor(platform);
    setBusy(`save-${platform.id}`);
    try {
      const res = await fetch("/api/platforms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_credentials",
          platform: platform.id,
          client_id: draft.clientId,
          client_secret: draft.clientSecret,
          login_config_id: draft.loginConfigId,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Could not save the app");
      toast.success(`${platform.label} app saved. You can connect now.`);
      setDrafts((current) => ({
        ...current,
        [platform.id]: { ...draftFor(platform), clientSecret: "" },
      }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the app");
    } finally {
      setBusy(null);
    }
  }

  async function removeCredentials(platform: PlatformInfo) {
    setBusy(`remove-${platform.id}`);
    try {
      const res = await fetch("/api/platforms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_credentials",
          platform: platform.id,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Could not remove the app");
      setDrafts((current) => {
        const next = { ...current };
        delete next[platform.id];
        return next;
      });
      toast.success(`${platform.label} app removed.`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the app");
    } finally {
      setBusy(null);
    }
  }

  async function copyRedirectUri(uri: string) {
    try {
      await navigator.clipboard.writeText(uri);
      toast.success("Redirect URI copied");
    } catch {
      toast.message(uri);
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
            (data?.platforms.some((platform) => platform.setup?.problem)
              ? "A saved platform app needs fixing before you can connect. Open its App setup below — the client ID is not valid."
              : "No platform app is set up yet. Open App setup on a platform below, paste its credentials, then press Connect. Nothing to edit on the server.")}
        </div>
      )}

      {data?.error && data.configured && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] text-destructive">
          {data.error}
        </div>
      )}

      <div className="space-y-1 rounded-md border border-border bg-card p-2.5">
        <label className="text-[11px] font-medium text-muted-foreground">
          Public app URL
        </label>
        <Input
          value={effective.app_url ?? ""}
          placeholder={data?.app_url || "https://your-app.example.com"}
          onChange={(e) => update({ app_url: e.target.value || null })}
          className="h-8 text-xs"
        />
        <p className="text-[10px] text-muted-foreground">
          Used for the OAuth redirect and for the media platforms download.
          Leave empty to use the server default
          {data?.app_url ? ` (${data.app_url})` : ""}. Applied when you save
          these settings.
        </p>

        {appUrlMismatch && (
          <div className="mt-1 space-y-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] text-amber-700 dark:text-amber-300">
            <p>
              You are on <span className="font-mono">{currentOrigin}</span>, but
              OAuth will redirect to{" "}
              <span className="font-mono">{effectiveAppUrl}</span>. Providers
              reject a callback that is not registered, which shows up as
              &quot;URL not found&quot;.
            </p>
            <p>
              Register this exact redirect URI in the provider&apos;s app
              settings:{" "}
              <span className="break-all font-mono">
                {currentOrigin}/api/platforms/callback
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-[10px]"
                onClick={() => update({ app_url: currentOrigin })}
              >
                Use this URL
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-[10px]"
                onClick={() =>
                  void copyRedirectUri(`${currentOrigin}/api/platforms/callback`)
                }
              >
                <Copy className="mr-1 size-3" />
                Copy redirect URI
              </Button>
            </div>
          </div>
        )}
      </div>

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
                {platform.publisher === "instagram-publisher"
                  ? "fallback configured"
                  : platform.connected
                    ? platform.publisher === "bundle-social"
                      ? "connected via Bundle"
                      : "connected"
                    : "not connected"}
              </Badge>
              {platform.account?.reauthRequired && (
                <Badge variant="outline" className="text-[10px]">
                  needs reconnect
                </Badge>
              )}
              {platform.setup?.problem && !platform.connected && (
                <Badge variant="destructive" className="text-[10px]">
                  app id invalid
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {platform.connected ? (
                platform.publisher === "instagram-publisher" ? (
                  <span className="text-[11px] text-muted-foreground">
                    configured on server
                  </span>
                ) : (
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
                )
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => connect(platform.id)}
                  disabled={
                    busy === platform.id ||
                    platform.setup?.configured === false ||
                    Boolean(platform.setup?.problem)
                  }
                  title={
                    platform.setup?.problem
                      ? platform.setup.problem
                      : platform.setup?.configured === false
                        ? `Add its ${platform.setup.missing.join(" and ")} in App setup below`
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

          {platform.setup?.problem && !platform.connected && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] leading-5 text-destructive">
              <p className="font-semibold">Connect is blocked: the saved app ID will not work.</p>
              <p className="mt-0.5">{platform.setup.problem}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2 h-7 border-destructive/40 text-[10px] text-destructive"
                onClick={() =>
                  setSetupOpen((current) => ({
                    ...current,
                    [platform.id]: true,
                  }))
                }
              >
                Fix app setup
              </Button>
            </div>
          )}

          {platform.publisher !== "bundle-social" && (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  setSetupOpen((current) => ({
                    ...current,
                    [platform.id]: !current[platform.id],
                  }))
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary"
              >
                <Settings2 className="size-3" />
                {setupOpen[platform.id] ? "Hide app setup" : "App setup"}
              </button>
              {platform.setup?.source ? (
                <Badge variant="outline" className="text-[10px]">
                  {platform.setup.source === "database"
                    ? "credentials saved in Roam"
                    : "credentials from .env.local"}
                </Badge>
              ) : (
                <Badge variant="outline" className="text-[10px]">
                  no credentials yet
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <span className="shrink-0">Redirect URI:</span>
              <code className="break-all">{platform.setup?.redirectUri}</code>
              <button
                type="button"
                aria-label={`Copy ${platform.label} redirect URI`}
                onClick={() =>
                  copyRedirectUri(platform.setup?.redirectUri ?? "")
                }
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <Copy className="size-3" />
              </button>
            </div>

            {platform.id === "instagram" && platform.setup?.webhookUrl ? (
              <div className="space-y-1.5 rounded border border-border bg-card p-2">
                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="shrink-0 font-medium text-foreground">
                    Webhook callback:
                  </span>
                  <code className="break-all">{platform.setup.webhookUrl}</code>
                  <button
                    type="button"
                    aria-label="Copy Instagram webhook callback URL"
                    onClick={() =>
                      copyRedirectUri(platform.setup?.webhookUrl ?? "")
                    }
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <Copy className="size-3" />
                  </button>
                </div>
                <p className="text-[10px] leading-4 text-muted-foreground">
                  In the Meta dashboard add this as the Webhook callback URL and
                  use the value of{" "}
                  <code className="font-mono">INSTAGRAM_WEBHOOK_VERIFY_TOKEN</code>{" "}
                  as the verify token — meta calls this route to verify that
                  token before it will save the URL.
                  {!platform.setup.webhookVerifyTokenConfigured &&
                    " The token is not set on this deployment yet, so Meta's verification will answer 503."}
                </p>
                <Badge
                  variant={
                    platform.setup.webhookVerifyTokenConfigured
                      ? "secondary"
                      : "outline"
                  }
                  className="text-[10px]"
                >
                  {platform.setup.webhookVerifyTokenConfigured
                    ? "verify token set"
                    : "verify token missing"}
                </Badge>
              </div>
            ) : null}

            {setupOpen[platform.id] ? (
              <div className="space-y-2 border-t border-border pt-2">
                <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-5 text-muted-foreground">
                  {APP_SETUP[platform.id].steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {platform.id === "instagram" && (
                  <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] leading-4 text-amber-700 dark:text-amber-300">
                    For Unified Login, use the Meta App ID and configuration ID
                    from the selected Meta configuration. Register the full
                    redirect URI shown above; the site root is not the callback.
                  </p>
                )}
                <a
                  href={APP_SETUP[platform.id].consoleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-primary underline"
                >
                  Open {APP_SETUP[platform.id].consoleLabel}
                  <ExternalLink className="size-3" />
                </a>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      {APP_SETUP[platform.id].idLabel}
                    </label>
                    <Input
                      value={draftFor(platform).clientId}
                      onChange={(e) =>
                        setDraft(platform, { clientId: e.target.value })
                      }
                      placeholder="Paste it here"
                      className="h-8 text-xs"
                      autoComplete="off"
                    />
                  </div>
                  {platform.id === "instagram" && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Unified Login configuration ID
                      </label>
                      <Input
                        value={draftFor(platform).loginConfigId}
                        onChange={(e) =>
                          setDraft(platform, { loginConfigId: e.target.value })
                        }
                        placeholder="Paste config_id from Meta"
                        className="h-8 text-xs"
                        autoComplete="off"
                      />
                      <p className="text-[10px] text-muted-foreground">
                        Required for the Instagram API with Unified Login shown in
                        Meta. Leave empty only for an existing Instagram Login
                        configuration.
                      </p>
                    </div>
                  )}
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      {APP_SETUP[platform.id].secretLabel}
                    </label>
                    <Input
                      type="password"
                      value={draftFor(platform).clientSecret}
                      onChange={(e) =>
                        setDraft(platform, { clientSecret: e.target.value })
                      }
                      placeholder={
                        platform.setup?.hasSecret
                          ? "Saved — leave empty to keep it"
                          : "Paste it here"
                      }
                      className="h-8 text-xs"
                      autoComplete="new-password"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => saveCredentials(platform)}
                    disabled={busy === `save-${platform.id}`}
                  >
                    {busy === `save-${platform.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : null}
                    Save app
                  </Button>
                  {platform.setup?.source === "database" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => removeCredentials(platform)}
                      disabled={busy === `remove-${platform.id}`}
                    >
                      <Trash2 className="size-3.5" />
                      Remove
                    </Button>
                  ) : null}
                  <span className="text-[10px] text-muted-foreground">
                    Encrypted before storage. Never shown again.
                  </span>
                </div>
              </div>
            ) : null}
          </div>
          )}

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
              Fill in <strong>Public app URL</strong> above with the address
              this app is reachable on (an HTTPS tunnel or your deployed URL
              works too), then save these settings.
            </li>
            <li>
              Open <strong>App setup</strong> on the platform you want. Follow
              the three steps: create the app in the provider console, paste its
              client id and secret, and copy the redirect URI into the console.
            </li>
            <li>
              Press <strong>Save app</strong>. Credentials are encrypted and
              stored in Roam&apos;s own database — no <code>.env.local</code>{" "}
              editing and no restart needed.
            </li>
            <li>
              Press <strong>Connect</strong>. Roam opens the provider&apos;s
              authorization page, exchanges the code server-side and stores the
              account tokens encrypted. No third-party publishing service is
              involved.
            </li>
            <li>
              Photo publishing needs a public media URL. If you deploy behind a
              public URL that is already covered; otherwise set{" "}
              <code>R2_PUBLIC_BASE_URL</code> to a public bucket/custom domain.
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
