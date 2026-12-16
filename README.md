<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img src="docs/logo-light.png" alt="Render Studio" width="420">
  </picture>
</p>

# GitHub Render Studio

A static React + Vite dashboard hosted on GitHub Pages. It uploads a separate HyperFrames or Remotion ZIP to a repository and dispatches a GitHub Actions workflow to render an MP4. The resulting MP4 is stored as a GitHub Actions artifact.

## Architecture

- **GitHub Pages:** static dashboard only; no backend or server secrets.
- **Browser:** user supplies a fine-grained GitHub PAT at runtime. The token is kept in memory only and is not saved to localStorage.
- **GitHub repository:** uploaded ZIP is committed under `.render-studio/uploads/`.
- **GitHub Actions:** `render.yml` safely extracts the ZIP, installs the selected engine, renders, and uploads an MP4 artifact. The checkout does not persist a GitHub credential into the runner workspace.
- **Artifacts:** the History tab lists workflow runs (each titled with its job ID and engine) and downloads the artifact ZIP (which contains the MP4). If the browser blocks the direct download, the app opens the run page in GitHub, where the artifact can be downloaded.

## Deploy

1. Create a GitHub repository and push this project to its `main` branch.
2. Dependencies are pinned to exact versions. Run `npm install` locally once and commit the generated `package-lock.json`; the deploy workflow then uses `npm ci` for fully reproducible builds (without a lockfile it falls back to `npm install`).
3. In repository **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
4. Ensure Actions are enabled and workflow permissions allow workflows to run.
5. Push to `main`. The `Deploy Render Studio to GitHub Pages` workflow builds and deploys the site. Render uploads under `.render-studio/` are excluded with `paths-ignore`, so they do not trigger a redeploy.
6. Open the Pages URL.

> If the repository's default branch is not `main`, update both workflow branch triggers and the branch setting in the web app.

## GitHub token

Create a **fine-grained Personal Access Token** scoped to the repository where this project and `render.yml` live. Grant:

- **Contents: Read and write** (commit the uploaded ZIP)
- **Actions: Read and write** (dispatch workflow, read runs and artifacts)
- **Checks: Read** (optional, but recommended: lets the dashboard show the exact reason a render failed; without it you only get a general hint based on the failed step)
- **Metadata: Read-only**

The token is entered in Settings in the browser. It is deliberately not stored in localStorage and is cleared when the tab is closed/reloaded. Use a dedicated repository for this app. Never paste a token into source code or GitHub Pages settings.

## Repository visibility (read before using)

Every uploaded ZIP is committed to this repository. On GitHub's free plan, GitHub Pages only works from a **public** repository, which means **every uploaded composition, including its images, video and audio, is publicly downloadable**. Private Pages requires a paid plan (Pro, Team or Enterprise).

Deleting an old ZIP removes it from the current branch but **not from git history**; it remains downloadable from earlier commits and the repository keeps growing. Only upload material you are comfortable publishing, or use a paid plan with a private repository. Fully removing files from history requires a history rewrite (for example `git filter-repo`) and a force-push.

## Upload ZIP formats

### HyperFrames

ZIP must contain an `index.html` at the ZIP root or exactly one folder below it (the dashboard and the render script enforce the same rule), plus all referenced assets. The workflow installs the renderer in an isolated folder and uses `@hyperframes/producer` and the default `index.html` entry. The producer currently supports its documented render pipeline and uses Node.js 22.19+, FFmpeg, and its pinned headless browser. ZIP extraction rejects traversal paths, symlinks, encrypted entries, and archives larger than the configured safety limits. See [HyperFrames Producer docs](https://hyperframes.heygen.com/packages/producer).

### Remotion

ZIP must contain a `package.json`, source files, public assets, and a working Remotion project. The default entry file is `src/index.ts`; the UI lets you override it. Enter the exact Remotion composition ID. The workflow uses the Remotion versions from the uploaded project (it never overrides them). If the project lacks `@remotion/cli`, the workflow installs the CLI at the same version as the project's `remotion` package. Keep all `remotion` and `@remotion/*` versions aligned in your project. See [Remotion renderer docs](https://www.remotion.dev/docs/renderer).

## Security notes

- A render ZIP is executable input: Remotion projects may run package install scripts and project code on the runner. Only render archives you trust.
- The render job has `contents: read` permission only, and checkout disables persisted credentials. Do not add repository secrets to the render job unless you have a separate isolation design.
- The PAT is entered in the browser and used to upload the ZIP and dispatch the workflow. Use a dedicated fine-grained token restricted to this repository, and revoke it if exposed.

## Current limits / notes

- Browser upload is capped at **25 MB** to avoid large base64 payloads through the GitHub REST API. For larger archives, upload the ZIP to the repository manually and adapt the workflow input path, or add object storage.
- Each upload creates a commit in `.render-studio/uploads/`. See *Repository visibility* above: deleting old ZIPs does not shrink git history.
- GitHub Actions usage and artifact retention are subject to your GitHub plan and repository settings. Artifacts are retained for 14 days by this workflow. Downloads are delivered as a GitHub artifact ZIP containing the MP4.
- The web app can dispatch and monitor jobs, but it cannot show a live frame-by-frame render progress bar from GitHub Actions. While any run is queued or rendering, the History list refreshes every 10 seconds; detailed logs are available by opening the run in GitHub.
- A workflow run is not a dedicated queue service. GitHub schedules runners according to its concurrency and usage limits.
- The current UI keeps render settings intentionally narrow. HyperFrames composition dimensions come from the HTML project; the selected FPS and quality (draft, standard or high) are passed to its Producer. Remotion always renders at the composition's own frame rate: the frame rate picker is still shown for both engines, but the workflow ignores it for Remotion. Quality maps to CRF (draft 28, standard 18, high 14).
- The output download is the GitHub Actions artifact ZIP, containing the rendered MP4.

## Install on Android (PWA)

Render Studio is an installable Progressive Web App. Open the GitHub Pages URL in Chrome on Android, then tap **⋮ → Add to Home screen → Install**. It opens full screen, like a native app.

- The service worker (`public/sw.js`) caches only the app shell, so the app opens even with a weak connection. It never caches requests to GitHub: uploads, render history, downloads and the token always go over the network.
- The token is still kept in memory only. When Android closes the app in the background, you'll need to enter the token again. This is intentional.
- After a new deploy, close and reopen the app once to load the new version.
- The mascot icons are committed as PNG files in `public/`: `favicon.ico`, `favicon-16.png`, `favicon-32.png`, `apple-touch-icon.png` (180 px), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (artwork inside the central 70% safe zone) and `logo-mark.png` (256 px, used in the sidebar). To change the branding, replace those files and keep the names. After a deploy that changes icons, close and reopen the installed app once. The service worker cache name is bumped (`render-studio-v4`) whenever the icons change so old ones are not served.

## Local development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

For GitHub Pages, the deploy workflow sets `GITHUB_PAGES=true` and `REPO_NAME` automatically so Vite emits repository-relative asset paths.
