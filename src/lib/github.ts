const API = 'https://api.github.com';
const VERSION = '2022-11-28';

export type GitHubConfig = { owner: string; repo: string; branch: string; token: string };

/** Error whose message is already written for the end user. */
export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

/** Turns a GitHub API status + raw message into something the user can act on. status 0 = network failure. */
export function explainError(status: number, raw: string): string {
  const lower = raw.toLowerCase();
  if (status === 0) return 'Cannot reach GitHub. Check your internet connection and try again.';
  if (status === 401) return 'GitHub rejected the token (it may be expired, revoked or mistyped). Create a new token and test the connection again.';
  if (status === 403 || status === 429) {
    if (lower.includes('rate limit')) return 'GitHub rate limit reached. Wait a few minutes and try again.';
    return 'The token does not have permission for this action. It needs Contents: Read and write and Actions: Read and write on this repository.';
  }
  if (status === 404) return 'GitHub could not find the repository, the branch, or the workflow file .github/workflows/render.yml. Check owner, repository and branch in Settings, make sure render.yml exists on that branch, and that the token has access to this repository.';
  if (status === 409) return 'GitHub reported a conflict while saving. Wait a moment and try again.';
  if (status === 422) return `GitHub could not process the request${raw ? `: ${raw}` : '.'}`;
  if (status >= 500) return `GitHub is having problems (${status}). Try again in a few minutes.`;
  return raw || `GitHub API error (${status})`;
}

async function request<T>(config: GitHubConfig, path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${config.token}`,
        'X-GitHub-Api-Version': VERSION,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new GitHubError(0, explainError(0, ''));
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new GitHubError(response.status, explainError(response.status, body.message || ''));
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function verifyConnection(config: GitHubConfig) {
  const repo = await request<{ full_name: string; default_branch: string; permissions?: { push?: boolean; actions?: boolean } }>(config, `/repos/${config.owner}/${config.repo}`);
  return repo;
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export async function uploadArchive(config: GitHubConfig, file: File, jobId: string) {
  const path = `.render-studio/uploads/${jobId}.zip`;
  const content = toBase64(new Uint8Array(await file.arrayBuffer()));
  await request(config, `/repos/${config.owner}/${config.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    body: JSON.stringify({ message: `Upload render input ${jobId}`, content, branch: config.branch }),
  });
  return path;
}

export async function dispatchRender(config: GitHubConfig, input: {
  engine: 'hyperframes' | 'remotion'; archive_path: string; job_id: string; fps: string;
  composition_id: string; entry_file: string; quality: string;
}) {
  await request(config, `/repos/${config.owner}/${config.repo}/actions/workflows/render.yml/dispatches`, {
    method: 'POST', body: JSON.stringify({ ref: config.branch, inputs: input }),
  });
}

export type WorkflowRun = {
  id: number; name: string; display_title: string; status: string; conclusion: string | null;
  html_url: string; created_at: string; updated_at: string; run_number: number;
};
export async function listRuns(config: GitHubConfig) {
  const data = await request<{ workflow_runs: WorkflowRun[] }>(config, `/repos/${config.owner}/${config.repo}/actions/workflows/render.yml/runs?per_page=20`);
  return data.workflow_runs;
}
export async function listArtifacts(config: GitHubConfig, runId: number) {
  const data = await request<{ artifacts: { id: number; name: string; expired: boolean; archive_download_url: string; size_in_bytes: number }[] }>(config, `/repos/${config.owner}/${config.repo}/actions/runs/${runId}/artifacts`);
  return data.artifacts.filter((artifact) => !artifact.expired);
}
export async function downloadArtifact(config: GitHubConfig, artifactId: number, name: string) {
  const response = await fetch(`${API}/repos/${config.owner}/${config.repo}/actions/artifacts/${artifactId}/zip`, {
    headers: { Authorization: `Bearer ${config.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': VERSION },
  });
  if (!response.ok) {
    if (response.status === 404 || response.status === 410) throw new GitHubError(response.status, 'The video has expired or was deleted (videos are kept for 14 days).');
    throw new GitHubError(response.status, explainError(response.status, 'Artifact download failed'));
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `${name}.zip`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Failure reasons -------------------------------------------------------

const STEP_HINTS: Record<string, string> = {
  'Checkout uploaded project': 'GitHub could not check out the repository, so the uploaded ZIP could not be read.',
  'Setup Node.js': 'Setting up Node.js on the runner failed. This is usually temporary; try again.',
  'Install FFmpeg': 'Installing FFmpeg on the runner failed. This is usually temporary; try again.',
  'Validate and safely extract ZIP': 'The ZIP was rejected while unpacking. Check that it is a valid archive without absolute paths or "..".',
  'Install HyperFrames and render': 'HyperFrames could not render the composition. Check that index.html and the assets it uses load correctly.',
  'Install Remotion project dependencies': 'Installing the Remotion project failed. Check package.json, the lock file, and that "remotion" is listed in dependencies.',
  'Render Remotion composition': 'Remotion could not render. Check the composition ID and the entry file.',
  'Upload rendered video': 'The render finished without producing an MP4 file.',
};

const CHECKS_TIP = ' Tip: give the token the "Checks: Read" permission to see the exact reason here.';

/**
 * Explains why a finished run failed, using the failing step and the workflow's own ::error annotations.
 * Reading annotations needs "Checks: Read"; without it we fall back to a hint based on the failed step
 * (and say how to get the exact reason).
 */
export async function getRunFailure(config: GitHubConfig, runId: number): Promise<string | null> {
  const data = await request<{ jobs: { id: number; name: string; conclusion: string | null; steps?: { name: string; conclusion: string | null }[] }[] }>(
    config, `/repos/${config.owner}/${config.repo}/actions/runs/${runId}/jobs`,
  );
  const job = data.jobs.find((j) => j.conclusion && j.conclusion !== 'success' && j.conclusion !== 'skipped');
  if (!job) return null;
  const step = job.steps?.find((s) => s.conclusion === 'failure' || s.conclusion === 'timed_out');

  let detail: string | null = null;
  let annotationsUnreadable = false;
  try {
    const annotations = await request<{ message: string; annotation_level: string }[]>(config, `/repos/${config.owner}/${config.repo}/check-runs/${job.id}/annotations`);
    detail = annotations.find((a) => a.annotation_level === 'failure' && !/^Process completed with exit code/i.test(a.message))?.message ?? null;
  } catch { annotationsUnreadable = true; /* token may lack Checks: Read */ }

  const where = step ? ` (step: ${step.name})` : '';
  if (detail) return `${detail}${where}`;
  const tip = annotationsUnreadable ? CHECKS_TIP : '';
  if (step) return `${STEP_HINTS[step.name] ?? 'A step of the render workflow failed.'}${where}${tip}`;
  if (job.conclusion === 'timed_out') return 'The render took too long and was stopped by GitHub.';
  return `The job failed before any step ran. Open the run on GitHub for details.${tip}`;
}
