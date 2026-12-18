# Architecture

This document describes how the application is built and records the decisions behind it. It consolidates the feature requirements and plans that previously lived in `docs/features/` (features 001–011).

## Overview

The app is a single TypeScript project. An Express server handles GitHub OAuth, proxies one GitHub GraphQL query, and serves a React single-page app. The SPA draws D3 visualizations of a repository's recent commits.

```
Browser (React SPA)                Express server                    GitHub
───────────────────                ──────────────                    ──────
RequireAuth ── GET /api/user/me ──▶ session check (401 / 200)
            ── /login?next=… ─────▶ PKCE + state ─────────────────▶ OAuth authorize
                                   /auth/github/callback ◀──────── code
                                   token → session, redirect to next
repoStore ─── GET /api/repo/:o/:r ▶ GraphQL (last 100 commits) ───▶ GraphQL API
          ◀── { commits, hasNextPage }
charts derive bins, ECDF, weeks, stats and layouts in the browser
```

- **Development:** one HTTPS server on port 3000 serves the frontend (with hot reload) and the APIs.
- **Production:** the compiled backend serves the optimized frontend bundle and the APIs from the same HTTPS server.

## Backend (`src/backend/`)

| Path | Role |
|---|---|
| `server.ts` | Express app: sessions, cookies, logging, static files, OAuth routes, API routes, error handler |
| `routes/repo.ts` | `GET /api/repo/:owner/:repo`: GraphQL query and response |
| `routes/user.ts` | `GET /api/user/me`: 200 with a session token, 401 without |
| `lib/github/commits.ts` | Pure mapping from GraphQL history to `RepoCommitsResponse` |
| `lib/oauth.ts`, `lib/pkce.ts` | OAuth and PKCE helpers |
| `lib/returnPath.ts` | `safeReturnPath`: validates post-login return paths |
| `types/commit.ts` | GraphQL types and the API contract (`CommitRow`, `RepoCommitsResponse`) |

### Authentication

- Authentication is server-side only. The OAuth callback stores the GitHub access token in the server session, and the client never holds a token.
- `/login` starts the PKCE flow with a cookie-validated state. `redirect_uri` is always the registered `REDIRECT_URI` (`/auth/github/callback`), because GitHub OAuth Apps accept only one callback URL.
- `/login?next=<path>` keeps the return path in the session. `safeReturnPath` validates it on the way in and on the way out. It accepts only same-origin paths and rejects absolute URLs, `//` and `\`, which prevents open redirects. The callback redirects to that path, or to `/`.
- The frontend `RequireAuth` component guards every page except `/welcome`. It calls `/api/user/me`. On a 200 it renders its children. Otherwise it calls `window.location.replace('/login?next=…')`. Protected content is never rendered while the check is pending.
- **Decision:** the older client-side flow (`PrivateRoute`, the Zustand `userStore` token, `POST /api/token/`) was removed. It never received the session that the backend callback creates. It also sent graph page URLs as `redirect_uri`, which GitHub rejects.

### Repository API contract

`GET /api/repo/:owner/:repo` fetches `history(first: 100)` on the `main` ref and returns:

```ts
interface CommitRow {
  oid: string
  date: string | null      // ISO 8601, from committedDate
  additions: number
  deletions: number
  changedFiles: number
  author: string | null    // author.user.login; null when the email is not linked to a GitHub account
}
interface RepoCommitsResponse { commits: CommitRow[]; hasNextPage: boolean }
```

- Rows are returned in GitHub order (newest first).
- `hasNextPage` tells charts whether they show the whole history or only the latest window. Every view states its coverage when it is true.
- A `ref: null` response (no `main` branch, or an empty repository) returns `{ commits: [], hasNextPage: false }` with status 200, not a 500.
- Without a session token the endpoint returns 401. GraphQL errors and timeouts go to `next(error)`.
- **Decisions:**
  - **Raw rows, not server-side buckets.** The endpoint originally returned three 20-bucket histograms from `parseRepoEdges`. That threw away exact values, dates and authors. The payload is only about 100 rows (under 20 KB), so all aggregation now happens in the frontend, which is the single source of truth for binning. The parser and its types (`SeriesItem`, `RepoCommitData`) were deleted. This made feature 001 obsolete. Feature 001 had given additions and deletions shared bucket boundaries on the server, and that rule now lives in the frontend binning utility.
  - **`committedDate` instead of `pushedDate`.** `pushedDate` is deprecated and usually null. `?? null` keeps the `date` key present in the JSON.
  - **Explicit field projection.** The mapper copies only the six fields, so the token, author email and future query fields can never leak.
  - **Honest nullable types.** `author` and `author.user` are nullable, which matches what GitHub returns.
  - **The mapper takes the history, not the whole response.** The route owns the network call and the response navigation, so the mapper's tests stay free of the GraphQL wrapper.

## Frontend (`src/frontend/`)

React 19, React Router, Zustand, Material-UI and D3 7. The code is organized by role:

| Folder | Contents |
|---|---|
| `pages/` | `HomePage`, `homeCards.ts` (card config), `GraphPage` (higher-order wrapper), `Login` |
| `features/repo/` | `RepoCommits` (fetch, loading, error and empty states), `RepoForm` |
| `features/user/` | `RequireAuth` |
| `components/` | Chart components plus shared `ChartTooltip`, `ChartEmptyState`, `ChartCoverageNote`, `ChartErrorBoundary`, `ScaleToggle`, `HistogramControls`, `DashboardCard`, `PlaceholderChart` |
| `services/` | Imperative D3 renderers (`bargraph`, `ecdfChart`, `weeklyChart`, `scatterChart`, `beeswarmChart`) and the shared `chartScaffold` |
| `utils/` | Pure data functions with no React or store imports (`binning`, `ecdf`, `weekly`, `summaryStats`, `scatter`, `beeswarm`) |
| `hooks/` | `useContainerWidth` |
| `stores/` | `repoStore` |

### State

- `repoStore` holds only fetched data: `owner`, `repository`, `commits: CommitRow[]`, `hasNextPage` and `status`. `fetchRepo`, `setRepo` and `clearRepo` reset `commits` and `hasNextPage`, so a failed fetch never leaves the previous repository's commits behind. On failure the store records the error and rethrows it. `RepoCommits` adds a `.catch` so that the rethrow does not become an unhandled rejection.
- View preferences (bin count, scale, selected metric, cursor) are local component state. Derived data is memoized with `useMemo`.
- **Decision:** bin settings are not kept in the store. Keeping them local separates fetched data from presentation and avoids Zustand selector and equality work. It also means a new chart gets the raw rows with no extra wiring. The trade-off is that settings reset between pages.
- Components that build commit links read `owner` and `repository` directly from `useRepoStore` instead of widening `RepoGraphProps`. `setRepo` updates them atomically with `commits`.

### Routing and pages

Each graph route is `RequireAuth` → `GraphPage(RepoCommits, Chart)`. `RepoCommits` passes `RepoGraphProps` (`commits`, `hasNextPage`, `status`) to the chart. Charts are single-purpose pages.

| Route | Component | Shows |
|---|---|---|
| `/` | `HomePage` | Card grid linking to the graph pages |
| `/welcome` | `Login` | Public landing page |
| `/graphs/repo-additions-deletions` | `BarGraphAddsDeletes` | Additions and deletions histograms with shared thresholds |
| `/graphs/repo-files` | `BarGraphChangedFiles` | Changed-files histogram |
| `/graphs/repo-commit-size` | `EcdfCommitSize` | ECDF of commit size |
| `/graphs/repo-commits-per-week` | `CommitsPerWeek` | Commits per UTC week |
| `/graphs/repo-summary` | `CommitSummaryStats` | Totals, quantiles and the 10 largest commits |
| `/graphs/repo-commit-scatter` | `CommitSizeScatter` | Additions vs deletions, sized by changed files |
| `/graphs/repo-commit-beeswarm` | `CommitSizeBeeswarm` | One dot per commit on a size axis |

**Home page:** the cards come from the `homeCards` array (`id`, `title`, optional `to`), so the grid is never written out by hand. The grid is a CSS grid on `Box` with `repeat(2, 1fr)` at `md` (900 px) and up, and one column below that. Each card wraps its preview in its own `ChartErrorBoundary`, so one failing chart never unmounts the others. Previews are the static `PlaceholderChart` and make no network requests. A live preview would need repository data on the home page. The navigation drawer was removed, and the card grid is the only in-app navigation.

### Chart architecture

Every chart follows the same split:

1. **Pure utility (`utils/`):** turns `CommitRow[]` into chart data (points, bins, steps, positions, tooltip text, ARIA labels). It is tested without a DOM.
2. **D3 renderer (`services/`):** draws the frame, axes, reference lines and non-interactive marks into a `<g>` that D3 owns.
3. **React component:** owns the controls, cursor or active state, the tooltip, and interactive marks.

Shared building blocks:

- **`chartScaffold.ts`**: margins, `CHART_WIDTH`/`CHART_HEIGHT` (800 × 500), `createChartFrame`, `drawXAxis`, `drawYAxis`. Feature 007 extracted it from `bargraph.ts`, and every chart uses it instead of repeating its own margins and axes.
- **`ChartTooltip`, `ChartEmptyState`, `ChartCoverageNote`**: one tooltip, one empty state, and one "latest N commits only" note, shared by all charts.
- **`ScaleToggle`**: the Linear/Log control.
- **`useContainerWidth`**: measures the container with `ResizeObserver`. It falls back to `CHART_WIDTH` when the width is 0 or `ResizeObserver` is missing, as in jsdom, so tests are deterministic. Charts that need to stay legible at 360 px (weekly, scatter, beeswarm) lay out at real pixel width, with 1 SVG unit equal to 1 CSS px, and thin their ticks to fit. **Decision:** a fixed viewBox scaled by CSS would shrink labels to 5–6 px at 360 px or force horizontal scrolling.

#### Interaction and accessibility

- **One tab stop per chart.** Line and bar charts (ECDF, weekly) make the `<svg>` focusable with `tabIndex=0`. Arrow keys move the cursor, and `aria-describedby` points to a live tooltip. With one tab stop per mark, 100 commits would mean up to 200 tab stops.
- **Real links for commits.** In the scatter and beeswarm charts, React draws each point as an SVG `<a href target="_blank" rel="noopener noreferrer">` with a roving `tabindex`. D3 draws only the axes and reference lines. **Decision:** real anchors give native Enter activation, a literal `rel`, middle-click and announced link names. Emulating these with `window.open` from D3-owned circles would lose them. The points layer is memoized, so hover only re-renders the tooltip and the highlight ring.
- **Tooltips are React text nodes**, never HTML. A tooltip is positioned as a percentage over the uniformly scaled SVG, which avoids `getScreenCTM` and `d3.pointer` (jsdom implements neither).
- **Color is never the only signal.** The charts use legends, dash patterns, direct labels and explicit minus signs. Graphical colors meet 3:1 contrast against white. For example, the ECDF uses `#00838f` for changed files because `#00bcd4` fails.

#### Shared numeric conventions

- **Zero-safe log scale:** `LOG_OFFSET = 1` (in `utils/binning.ts`). Histograms space their thresholds by `log10(v + 1)` but bin the raw values, so labels stay in real line counts. The ECDF, scatter and beeswarm charts use `scaleSymlog().constant(LOG_OFFSET)` with explicit decade ticks (`0, 1, 10, 100, …`) from the shared `logTickValues`. These give the same spacing, and zeros sit at the origin without NaN.
- **Quantiles:**
  - The summary panel and the beeswarm use `computeQuantiles`, which wraps `d3.quantile` (linear interpolation, R type 7). Their numbers match each other.
  - The ECDF uses type-1 inverse-ECDF quantiles (`ecdfQuantile`), so its reference marks land on an observed step of the drawn line. Its p90 can differ slightly from the panel's, and that is expected.
- **Additions and deletions share a scale** wherever they are shown together: shared histogram thresholds, one ECDF x axis, and one scatter domain. Changed files has different units and is always scaled on its own.
- **Commit links** are built by `buildCommitUrl` (`utils/summaryStats.ts`). It checks owner and repository against GitHub naming rules and the oid as hex, then encodes every segment. If a check fails, the commit is shown without a link. Owner and repository come from free-text input that the backend does not validate.
- **Invalid data never throws.** Null authors become `"Unknown"`, null dates become `"No date"`, and non-numeric values are skipped. Dates are parsed with `new Date(iso)` and an `isNaN` check, and grouped in UTC.

### Per-chart decisions

**Histograms (`utils/binning.ts`, feature 006)**
- `binSharedSeries(series[][])` computes one layout from `series.flat()`. This is the single home of the shared-thresholds rule for additions and deletions, and it works for any number of series. `binSeries` handles a single series.
- Bin widths are integers: `ceil(span / N)`. The result is at most N bins, each labelled with exactly the integers it holds. Equal real-valued widths would give fractional or empty bins for small integer ranges.
- The defaults are 20 bins, with a range of 5–50. When all values are equal the utility returns one bin. When the input is empty it returns `[]`.
- `HistogramBin extends DataItem`, so bins go straight into the existing `BarGraph` renderer.

**ECDF (`utils/ecdf.ts`, feature 007)**
- One step per distinct value. `cumulativeCount` is an integer, so the last fraction is exactly 1. Quantiles compare integers, with a `1e-9` epsilon.
- A four-way metric toggle: Adds + Deletes (the default, both lines on one axis), Additions, Deletions, Changed files.
- An HTML legend and a dashed deletions line replace end-of-line labels, because every line ends at (max, 1) and labels there would collide.

**Commits per week (`utils/weekly.ts`, feature 008)**
- Weeks start on Monday in UTC: `d3.utcMonday` plus `d3.rollup`. `d3.timeWeek` is Sunday-start local time, so it is not used.
- `utcMonday.range` fills empty weeks with zero-height bars, so the time axis is continuous.
- The x axis is a time scale, not `scaleBand`. Bars are centred in their 7-day slot and capped at 48 px wide. Ticks sit at mid-week (+84 h) and are labelled with the week start. Labels are kept at least 80 px apart.
- The 7-day slot, not the bar, is the hover target, because zero-height bars cannot be hovered.
- There are two empty states: no rows at all, and rows with no valid dates. The second also shows the count of excluded commits.

**Summary stats (`utils/summaryStats.ts`, feature 009)**
- Missing values count as 0 in totals and ranking but are skipped in quantiles. A metric with no values shows `—`.
- The top 10 commits are ranked by additions + deletions. The sort is stable, so ties keep response order.
- Net lines uses neutral theme colors, and its sign carries the direction.
- At 360 px the tiles stack to one column. The table scrolls inside its `TableContainer`, so the page never scrolls sideways.

**Scatter (`utils/scatter.ts`, feature 010)**
- Both axes share the domain `[0, max(additions ∪ deletions)]`, padded 5% at the top. The domain falls back to `[0, 1]` when every value is zero. The additions = deletions diagonal therefore runs corner to corner and can be read as a reference.
- Radius is `scaleSqrt` over changed files with a 3 px minimum, so area grows with files changed and 0-file commits stay visible. At narrow widths the maximum radius is 12 px.
- Large bubbles are painted first so small ones stay reachable. Keyboard order runs by additions, then deletions.
- A row is skipped if any of its three metrics is invalid.

**Beeswarm (`utils/beeswarm.ts`, feature 011)**
- **The collision layout is a deterministic sweep, not a force simulation.** Dots are sorted by x. Each dot takes the free y position closest to the centre line, and ties go to the lower gap. x is always exactly `scale(value)`. Equal values stack as 0, +d, −d, +2d, …. Benchmarks ruled out `d3.forceSimulation` + `forceCollide`: it left 81 overlapping pairs at 100 commits and thousands at 1,000, moved dots up to 47 px from their true x, and took up to 2.7 s. The requirements owner approved the sweep on 2026-12-16.
- The log scale is the default, because commit sizes are heavily skewed. Linear is one click away.
- **Dots never overlap.** For dense data on a linear scale, the layout tries smaller radii (4 → 3 → 2 px, or 3 → 2 → 1.5 px on narrow screens). If even the smallest radius does not fit, the chart grows taller and suggests switching to Log. Laying out 1,000 points must take under 600 ms; about 200 ms was measured in Node.
- Metrics: additions + deletions (`linesChanged`), additions, deletions, changed files. Rows are validated per metric, so a bad `changedFiles` value still appears in the additions view.
- Median and p90 reference lines are drawn, and the largest commit is labelled directly with its short oid.

## Testing

- **Vitest**, with separate configurations for the backend (`src/vitest.config.backend.ts`) and the frontend (`src/vitest.config.frontend.ts`, jsdom). Tests live next to the code in `__tests__/`. The frontend glob is `*.test.{ts,tsx}`.
- **Pure utilities** carry most of the logic tests: binning, ECDF, weekly grouping, statistics, scatter domains and the beeswarm layout. Each covers the empty, single-value and all-equal cases.
- **Backend routes** are tested by calling the exported handler (for example `repoRoute.get(req, res, next)`) with a fake `req`/`res`. MSW (`msw/node`) intercepts the real `@octokit/graphql` request. **Decision:** the alternative was `supertest` against `app`. It would add a dependency and need `SESSION_SECRET` set, and the `secure` session cookie is not sent over plain HTTP. The route wiring rarely changes, so the extra setup was not worth it.
- **Frontend components** are tested with Testing Library. Tests stub `ResizeObserver`, rely on the `useContainerWidth` fallback width, and reset store state through shared test utilities.
- **E2E:** Playwright (`playwright.config.ts`, `e2e/`). Real GitHub OAuth cannot run in CI, so tests stub `/api/user/me` with `page.route`.

## Tooling and dependencies

- **Yarn 4.9.2 (Berry)**, pinned through `yarnPath` in `.yarnrc.yml`. CI installs with `yarn install --immutable`.
- **`nodeLinker: node-modules`:** Playwright's TypeScript loader calls `require()` with conditions, which Yarn PnP rejects. This changes the install layout for everyone: `yarn install` generates `node_modules/` and no `.pnp.cjs`.
- Yarn 1 commands map to Yarn 4 like this:
  - `yarn audit` → `yarn npm audit --all --recursive`
  - `yarn outdated` → `yarn upgrade-interactive`, or the read-only `npm outdated`
  - `--frozen-lockfile` → `--immutable`
- **Dependency updates are staged:** vulnerability fixes first, then minor and patch updates in one commit, then each major update in its own `build(deps): …` commit together with the code changes it requires. A package that breaks the build is reverted and listed as deferred. Every stage must pass install, lint, tests, build and a dev-server smoke test.
- **Prefer parent upgrades over `resolutions`.** Each override needs a documented reason and a removal condition. Current overrides:
  - `tar` `^7.5.22` and `@tootallnate/once` `^3.0.1`. Both are reachable only through the dev-only `node-gyp` → `make-fetch-happen` chain, which has no fixed parent release. `node-gyp@9` asks for `tar@^6`, so a clean `yarn install` must be verified after any change.
  - Remove them once the parent chain ships the fixed versions.
- `vitest` was upgraded directly to 4.1.12 or later to fix the `tinypool` advisory, rather than overriding `tinypool`. Companion `@vitest/*` packages stay on the same version.
- Node engine: `>=22.12.0`. CI uses `vars.NODE_VERSION`. Raise `engines` only on purpose, and keep CI and the dev container in step.
- Commits follow Conventional Commits, enforced by `commitlint.config.js`.
