# Platform setup (self-hosted publishing)

Roam publishes directly to Instagram, TikTok and YouTube. There is no
third-party publishing SaaS in the middle: the Next.js app owns the OAuth
connections, stores the tokens encrypted in Postgres, uploads the media to the
platform APIs and reads analytics back from them.

Everything runs server-side. The browser only receives connection status and a
provider consent URL.

```
Browser ──POST /api/platforms──▶ Roam (Next.js)
                                   │  signed OAuth state (HMAC)
                                   ▼
                         instagram.com / tiktok.com / accounts.google.com
                                   │  ?code=...
                                   ▼
                         GET /api/platforms/callback
                                   │  exchange code, fetch profile
                                   ▼
                    platform_connections (AES-256-GCM tokens)
                                   │
                                   ▼
        Instagram Graph API · TikTok Content Posting API · YouTube Data API
```

Meta also calls the app directly when an Instagram event fires:

```
Meta ──GET /api/platforms/webhook/instagram?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…
      ◀── 200 + the raw challenge   ← this is what lets Meta save the callback URL

Meta ──POST /api/platforms/webhook/instagram  + X-Hub-Signature-256
      ◀── 200 EVENT_RECEIVED          ← payload verified with the Instagram App secret
```

The relevant code lives in `lib/publishing/`:

| File | Responsibility |
| --- | --- |
| `config.ts` | Reads OAuth app credentials + builds the redirect URI |
| `crypto.ts` | AES-256-GCM token encryption and signed OAuth `state` |
| `connections.ts` | Stores connections, refreshes tokens before they expire |
| `instagram.ts` | Instagram Login + Graph API media containers/publish/insights |
| `tiktok.ts` | TikTok Login Kit + Content Posting API (video + photo) |
| `youtube.ts` | Google OAuth + resumable `videos.insert` + statistics |
| `media.ts` | Makes media publicly fetchable and converts images to JPEG |
| `index.ts` | Connect/disconnect, publish fan-out, normalized analytics |

---

## 1. What you need

- **Public app URL** — the providers redirect back to it. Use an HTTPS tunnel
  (ngrok/cloudflared) or your deployed URL. `http://localhost` only works for
  local OAuth apps that explicitly allow it.
- **Encryption secret** — `ROAM_TOKEN_SECRET`, any long random string. Roam
  generates a local fallback in `data/.roam-token-secret`, but production must
  set the env var.
- **Supabase/Postgres** — run `supabase/schema.sql` (or the migrations).
- **Public media storage** — Cloudflare R2 with `R2_PUBLIC_BASE_URL` set, or a
  public Supabase bucket. Instagram and TikTok photos are fetched by URL, so a
  `localhost` URL will be rejected.
- **Provider accounts**
  - Instagram **professional** account (Business or Creator).
  - TikTok account.
  - Google account with a YouTube channel.

No LLM keys are needed for publishing itself; they are only used by the agent.

---

## 2. Common environment variables

```env
# Public HTTPS URL of this app. OAuth redirects and media URLs are built from it.
NEXT_PUBLIC_APP_URL=https://roam.example.com

# Encrypts OAuth tokens at rest and signs the OAuth state parameter.
ROAM_TOKEN_SECRET=replace-with-a-long-random-string

# Cloudflare R2 (public bucket or custom domain)
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=roam
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_PUBLIC_BASE_URL=https://pub-xxxxxxxx.r2.dev
```

Register this redirect URI in **every** provider console:

```
https://roam.example.com/api/platforms/callback
```

The same URI is shown per platform in **Settings → Platforms** when a
credential is missing.

---

## 3. Instagram

Roam supports Meta's **Instagram API with Unified Login** (the flow shown in
the current Meta dashboard) and existing Instagram Login configurations.
Unified Login uses a Meta app and a Login for Business `config_id`, and does
not require a Facebook Page.

### Create the app

1. Open <https://developers.facebook.com/apps> and select **Manage messaging &
   content on Instagram** → **API setup with Unified login**.
2. Select or create a configuration that includes an Instagram account and the
   permissions `instagram_basic`, `instagram_content_publish`, and
   `instagram_manage_insights`.
3. Copy the **Meta App ID**, **Meta App Secret**, and configuration ID
   (`config_id`) into Settings → Platforms → Instagram → App setup. For
   environment configuration, use:

   ```env
   META_APP_ID=...
   META_APP_SECRET=...
   INSTAGRAM_LOGIN_CONFIG_ID=...
   # optional version overrides
   INSTAGRAM_GRAPH_VERSION=v23.0
   INSTAGRAM_UNIFIED_GRAPH_VERSION=v27.0
   ```

   The config ID identifies the selected login configuration and is not a
   secret. Existing Instagram Login apps can continue using
   `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` without a config ID.
4. In the selected Meta configuration, register the exact redirect URI shown
   in Settings → Platforms:

   ```
   https://roam.example.com/api/platforms/callback
   ```

   Do not use only the site root (`https://roam.example.com/`): Roam's callback
   handler lives at `/api/platforms/callback`, and Meta requires the registered
   and requested redirect URLs to match exactly.
5. In the Meta configuration, allow the Instagram account asset and request:

   - `instagram_basic`
   - `instagram_content_publish`
   - `instagram_manage_insights` (Analyst job)

   The configuration determines which permissions are requested; Roam does not
   add OAuth scope parameters to the Unified Login URL. Tokens returned by this
   flow use `graph.facebook.com`. If the selected configuration gives tokens an
   expiration, reconnect the account when Roam reports that it needs
   authorization again.

### What Roam calls

- Unified Login: `https://www.facebook.com/dialog/oauth` with `client_id`,
  `config_id`, and the registered redirect URI.
- Code exchange: `GET https://graph.facebook.com/v27.0/oauth/access_token`.
- Account lookup: `GET /me/assigned_instagram_accounts`.
- Publishing and analytics: `graph.facebook.com/{INSTAGRAM_UNIFIED_GRAPH_VERSION}/{ig-user-id}/...`
(defaults to `v27.0`).
- Legacy Instagram Login (when no config ID is configured) continues to use
  `instagram.com/oauth/authorize`, `api.instagram.com/oauth/access_token`, and
  `graph.instagram.com`.

Unified Login access-token lifetime depends on the selected Meta
configuration. Legacy Instagram Login tokens last 60 days and are refreshed
automatically when fewer than seven days remain.

### Media rules Roam handles for you

- Images are re-encoded to **JPEG** with `sharp` before upload.
- Images and Reels must be reachable at a public URL. Roam copies local files to
  the configured object store first.
- Captions are trimmed to 2 200 characters.

---

## 4. TikTok

Roam uses **Login Kit** for OAuth and the **Content Posting API** for publishing.

### Create the app

1. Open <https://developers.tiktok.com/apps> and create an app.
2. Add **Login Kit** and **Content Posting API** products.
3. Copy the **Client key** and **Client secret** into:

   ```env
   TIKTOK_CLIENT_KEY=...
   TIKTOK_CLIENT_SECRET=...
   ```

4. Add the redirect URI:

   ```
   https://roam.example.com/api/platforms/callback
   ```

5. Request these scopes:

   - `user.info.basic`, `user.info.profile`, `user.info.stats`
   - `video.list` (analytics)
   - `video.publish` (direct post)
   - `video.upload` (send to drafts, optional)

6. Add your domain under **URL properties** / verify it in the developer
   console. **Photo posts** use `PULL_FROM_URL`, and TikTok refuses to download
   from unverified domains. Video posts use direct file upload and do not need
   domain verification.

### What Roam calls

- Authorize: `https://www.tiktok.com/v2/auth/authorize/`
- Token: `https://open.tiktokapis.com/v2/oauth/token/`
- Creator info (privacy options): `POST /v2/post/publish/creator_info/query/`
- Video: `POST /v2/post/publish/video/init/` → chunked `PUT` to `upload_url`
  → poll `POST /v2/post/publish/status/fetch/`
- Photo: `POST /v2/post/publish/content/init/` with `PULL_FROM_URL`
- Analytics: `POST /v2/video/query/` with `filters.video_ids`
- Revoke on disconnect: `POST /v2/oauth/revoke/`

Access tokens last ~24 hours and are refreshed with the refresh token. The
privacy level is read from the account's own `privacy_level_options`; `SELF_ONLY`
is used when the requested level is unavailable.

**Post mode** (`Settings → Platforms`):

- `DIRECT_POST` — publishes immediately.
- `MEDIA_UPLOAD` — uploads into the creator's TikTok inbox/drafts. The user
  finishes the post in the TikTok app.

---

## 5. YouTube (Google)

### Create the OAuth client

1. Open <https://console.cloud.google.com/> and create/select a project.
2. Enable **YouTube Data API v3**.
3. Configure the **OAuth consent screen** (External is fine for testing) and add
   yourself as a test user while the app is unverified.
4. Create **OAuth client ID → Web application** and add the redirect URI:

   ```
   https://roam.example.com/api/platforms/callback
   ```

5. Copy the credentials into:

   ```env
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

Scopes requested:

- `https://www.googleapis.com/auth/youtube.upload`
- `https://www.googleapis.com/auth/youtube.readonly`

### What Roam calls

- Authorize: `https://accounts.google.com/o/oauth2/v2/auth` (`access_type=offline`, `prompt=consent`)
- Token: `https://oauth2.googleapis.com/token`
- Channel identity: `GET /youtube/v3/channels?part=snippet&mine=true`
- Publish: resumable `POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`
  then `PUT` the bytes to the returned `Location`
- Analytics: `GET /youtube/v3/videos?part=statistics&id=...`
- Revoke on disconnect: `https://oauth2.googleapis.com/revoke`

YouTube only accepts **video**. A title is required (Roam falls back to the
hook). Future timestamps are passed as `status.publishAt` with a private
visibility, which is the one platform-native schedule Roam uses.

---

## 6. Database

Run `supabase/schema.sql` in the Supabase SQL Editor, or apply the migrations in
order. The publishing migration creates:

```sql
platform_connections (
  id uuid primary key,
  platform text unique,          -- instagram | tiktok | youtube
  account_id text,
  handle text,
  display_name text,
  avatar_url text,
  access_token text,             -- AES-256-GCM ciphertext
  refresh_token text,            -- AES-256-GCM ciphertext
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  scopes text[],
  metadata jsonb,
  ...
)

scheduled_posts (
  id uuid primary key,
  creative_id uuid references creatives(id),
  platforms text[],
  asset_id uuid references assets(id),
  scheduled_for timestamptz,
  status text,                   -- pending | running | published | failed
  attempts integer,
  last_error text,
  result jsonb,
  ...
)
```

It also widens the metric source constraint to
`('platform', 'upload_post', 'manual', 'mocked')` so old rows keep working.

---

## 7. Connect an account

1. Restart the dev/prod server after editing `.env.local`.
2. Open **Settings → Platforms**.
3. A configured platform shows a **Connect** button and the redirect URI to
   allow. A missing credential shows the exact env vars to add and disables the
   button.
4. Authorize in the provider tab. Roam verifies the signed `state`, exchanges
   the code server-side, fetches the profile and returns to the app at
   `/?connected=<platform>`.
5. The account handle appears next to the platform. **Disconnect** revokes the
   token when the provider supports it and deletes the row.

Check the status from the CLI:

```bash
curl http://localhost:3000/api/platforms
```

`configured: false` means no OAuth app has credentials yet. A per-platform
`setup.missing` array lists the env vars that are absent.

---

## 8. Publishing, scheduling and analytics

### Studio creatives

`POST /api/creatives/[id]/publish` → `lib/creative/publisher.ts`:

- A timestamp more than 60 seconds in the future creates a `scheduled_posts`
  row; the Inngest publisher (`*/10 * * * *`) picks it up when due and retries
  up to three times.
- "Publish now" fans out to every selected platform and records one
  `PlatformPostResult` per platform in `creative.payload.platform_posts`.
- Photos and videos are supported. YouTube requires a video.

### Agent experiments

`schedule_post` only publishes experiments whose status is `approved` (or
`scheduled`), only to Instagram/TikTok, and refuses to run twice because
`experiments.upload_job_id` acts as the idempotency guard. Post ids are stored in
`draft_json.publish_results`.

### Analytics

- `POST /api/creatives/[id]/analytics` pulls the creative's platform post and
  stores a `creative_metrics` row with `source: "platform"`.
- The Analyst job (`0 */3 * * *`) pulls `+24h / +72h / +7d` for published
  experiments through `get_analytics` and stores `metrics` with
  `source: "platform"`.

Roam does not invent numbers. If a provider has not reported statistics yet, the
call fails with a clear "statistics can take a few minutes" message instead of
writing zeros.

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Instagram opens a login/error page instead of the consent screen | The saved Instagram App ID is the docs sample (`123456789012345`) or the Meta App ID instead of the Instagram App ID | Settings → Platforms → Instagram → **App setup**, paste the 15–16 digit **Instagram App ID** from **Business login settings**, then save. Roam now blocks Connect and flags the invalid ID |
| Instagram says the account is not allowed | The app is in Development mode and the account is not an app tester | Add the account under **App roles → Instagram testers**, or switch the app to Live after App Review |
| Instagram shows **URL not found** / `redirect_uri` mismatch | The redirect URI sent by the app is not registered on the Meta app. Usually a `localhost` app URL saved during local development is still being used on a deployed host | In Settings → Platforms click **Use this URL**, save, and register `https://<your-domain>/api/platforms/callback` in the Meta app. Keep the localhost URI registered too for local dev |
| `redirect_uri_mismatch` | The URI in the provider console differs from `NEXT_PUBLIC_APP_URL/api/platforms/callback` | Register the exact URI, including scheme and trailing path |
| `The connection request expired or was tampered with` | OAuth state older than 15 minutes or `ROAM_TOKEN_SECRET` changed | Retry the connection |
| `No instagram account is connected` | Tokens missing or deleted | Connect again in Settings → Platforms |
| `... is not reachable from the internet` | Media URL is `localhost` or `/api/assets/...` without a public base | Set `R2_PUBLIC_BASE_URL` or `NEXT_PUBLIC_APP_URL` to a public HTTPS URL |
| Instagram rejects the image | Non-JPEG or aspect ratio out of range | Roam converts to JPEG; upload a 4:5 or 1:1 image |
| TikTok photo post fails | Domain not verified for `PULL_FROM_URL` | Verify the media domain in the TikTok developer console, or publish video instead |
| YouTube `accessNotConfigured` | YouTube Data API v3 not enabled | Enable it in Google Cloud |
| YouTube `quotaExceeded` | Daily upload quota | Wait for the quota reset or request more |
| `The connection expired and could not be refreshed` | Refresh token revoked/expired | Disconnect and reconnect |
| Metrics return no data right after publishing | Provider statistics lag | Retry after a few minutes |
