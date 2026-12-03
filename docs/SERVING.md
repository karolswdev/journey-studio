# Team Hosting, Bundles & Docker

Run Journey Studio locally to author and execute journeys. When you want designers, PMs, and stakeholders to browse storyboards, screens, maps, and comment without touching your app or test database, deploy a **read-only hosted bundle**.

## 1. Bundle & Serve

```sh
# 1. Run your journeys & page scans so screenshots are up to date
npx journey-studio run
npx journey-studio pages scan

# 2. Package journeys, screenshots, reference docs, and 60 days of git history
npx journey-studio bundle --out .studio-bundle

# 3. Serve read-only with persistent state for users & review threads
npx journey-studio serve \
  --cwd .studio-bundle \
  --state /var/lib/journey-studio \
  --origin https://studio.example.com \
  --trust-proxy \
  --host 0.0.0.0

# 4. Add your first admin user (prints a one-time personal access key)
npx journey-studio people add "Ada" \
  --cwd .studio-bundle \
  --state /var/lib/journey-studio
```

- **Read-only by construction:** A served bundle never boots your app, never seeds test data, and refuses all write/run endpoints (`403`) except sign-in, review threads, and people management.
- **Persistent state:** Keep `--state` (or `JOURNEY_STUDIO_STATE`) on a persistent volume outside the bundle so redeploying new bundles preserves all accounts and review threads.
- **Films in bundles:** `bundle` omits `.mp4`/`.webm` films by default to stay lightweight; pass `--films` to include them, and `--runs <n>` to control how many recent runs per journey are bundled (default: `5`).
- **Single-file sharing:** Export one standalone interactive HTML review file for a single journey with `npx journey-studio share <journey-id>` (add `--films` to embed video).

## 2. Roles & Permissions

| Role | Read-Only Hosted (`serve`) | Live Team Studio (`review.access: "team"`) |
| --- | --- | --- |
| `viewer` | Browse journeys, screens, maps, and threads | Same |
| `reviewer` | + Create/reply to review threads & GitHub issues | + Record, edit, and run journeys |
| `maintainer` | + Resolve and reopen threads | Same |
| `admin` | + Manage team accounts & access keys | + Reveal masked test-data values |

Manage users anytime with `journey-studio people` (`list`, `add`, `remove`, `rekey`) or via **Settings → People** as an admin. Use `--key-file <path>` to write keys directly to a `0600` file instead of stdout.

## 3. Docker Deployment

Journey Studio ships a multi-stage [`Dockerfile`](../Dockerfile) that accepts your bundle as a second BuildKit context:

```sh
npx journey-studio bundle --out .studio-bundle

docker buildx build \
  -f node_modules/journey-studio/Dockerfile \
  --build-context bundle=.studio-bundle \
  -t my-journey-studio \
  node_modules/journey-studio

docker run -p 4777:4777 \
  -v studio-state:/var/lib/journey-studio \
  -e JOURNEY_STUDIO_ORIGIN=https://studio.example.com \
  -e JOURNEY_STUDIO_TRUST_PROXY=1 \
  -e GH_TOKEN="$GH_TOKEN" \
  my-journey-studio

docker exec <container> journey-studio people add "Ada"
```

- Health probe endpoint: `GET /healthz` (unauthenticated).
- Pass `GH_TOKEN` to enable one-click GitHub issue creation with annotated screenshots.

## 4. Security Model

- **Authentication:** All routes except `/healthz` and sign-in require a 192-bit personal key (stored hashed) or its `HttpOnly`, `SameSite=Strict`, `Secure` (over TLS) session cookie.
- **Rate limiting:** 8 failed key attempts from an IP trigger a 10-minute lockout.
- **Headers:** Strict CSP (Studio scripts only), anti-framing (`X-Frame-Options` / `frame-ancestors`), and host validation when `--origin` is set.
- **Origin pinning (live team mode):** When running an interactive team server (`review: { access: "team" }` on a trusted internal network), the server-side browser is restricted to `baseURL`'s origin plus any explicit `browser.origins`.
