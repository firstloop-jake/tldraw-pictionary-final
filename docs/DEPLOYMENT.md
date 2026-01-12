# Deployment Guide

This guide walks through deploying the tldraw Pictionary game to Cloudflare Workers.

## Prerequisites

- A Cloudflare account (free tier works)
- A Google AI API key for Gemini (for the AI guessing feature)
- A tldraw license key
- Bun installed locally

## Environment Variables

There are two types of environment variables:

| File | Purpose | Example |
|------|---------|---------|
| `.env` | Frontend (Vite/React) - baked into build | `VITE_TLDRAW_LICENSE_KEY` |
| `.dev.vars` | Backend (Worker) - local dev only | `GOOGLE_API_KEY` |

Create both files before deploying:

```bash
# .env (frontend - compiled into build)
VITE_TLDRAW_LICENSE_KEY=your-tldraw-license-key

# .dev.vars (backend - local dev only)
GOOGLE_API_KEY=your-google-api-key
```

## Step 1: Login to Cloudflare

```bash
bun wrangler login
```

This opens a browser window to authenticate with your Cloudflare account.

### Switching Accounts

If you need to deploy to a different Cloudflare account:

```bash
bun wrangler logout
bun wrangler login
```

## Step 2: Create the R2 Bucket

Create an R2 storage bucket for room snapshots and assets:

```bash
bun wrangler r2 bucket create tldraw-pictionary
```

> Note: The bucket name must match `bucket_name` in `wrangler.toml`.

## Step 3: Set the Google API Key Secret

```bash
bun wrangler secret put GOOGLE_API_KEY
```

When prompted:
1. Paste your Gemini API key
2. Press Enter
3. If asked to create the worker, press **Y**

This stores your API key securely - it won't be in your code or config files.

## Step 4: Build and Deploy

```bash
bun run build && bun wrangler deploy
```

Once complete, you'll see your deployment URL.

## What Gets Deployed

| Component | Description |
|-----------|-------------|
| Worker | Handles WebSocket connections, game logic, AI assessment |
| Durable Objects | One instance per room for game state, one per player canvas for tldraw sync |
| Static Assets | The React frontend (from `dist/client/`) |
| R2 Storage | Persists room snapshots and uploaded assets |

## Configuration

All deployment settings are in `wrangler.toml`:

```toml
name = "tldraw-pictionary"           # Worker name
bucket_name = 'tldraw-pictionary'    # R2 bucket name
```

### Free Tier Requirements

The free Cloudflare plan requires SQLite-based Durable Objects. This is configured in the migrations:

```toml
[[migrations]]
tag = "v1"
new_sqlite_classes = ["TldrawDurableObject"]
```

## Custom Domain

To use a custom domain (e.g., `pictionary.yourdomain.com`):

1. Ensure your domain is added to Cloudflare and using Cloudflare DNS

2. Add a route to `wrangler.toml`:
   ```toml
   [[routes]]
   pattern = "pictionary.yourdomain.com"
   custom_domain = true
   ```

   > Note: Do NOT include `/*` or any path - custom domains don't allow wildcards.

3. Redeploy:
   ```bash
   bun run build && bun wrangler deploy
   ```

Cloudflare will automatically create the DNS record.

## Updating the Deployment

After making changes, simply run:

```bash
bun run build && bun wrangler deploy
```

## Viewing Logs

To see live logs from your deployed worker:

```bash
bun wrangler tail
```

## Troubleshooting

### "Durable Objects with a free plan" error

Make sure your migration uses `new_sqlite_classes` instead of `new_classes`:

```toml
[[migrations]]
tag = "v1"
new_sqlite_classes = ["TldrawDurableObject"]
```

### "Wildcard operators not allowed in Custom Domains" error

Remove the `/*` from your route pattern:

```toml
# Wrong
pattern = "pictionary.yourdomain.com/*"

# Correct
pattern = "pictionary.yourdomain.com"
custom_domain = true
```

### AI guessing not working

Verify the secret is set:

```bash
bun wrangler secret list
```

You should see `GOOGLE_API_KEY` listed.

### R2 bucket errors

Ensure the bucket exists and the name matches `wrangler.toml`:

```bash
bun wrangler r2 bucket list
```

### SSL/Certificate errors

After first deploy, Cloudflare may take 1-2 minutes to provision the SSL certificate. Wait and try again.
