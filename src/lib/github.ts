const API = 'https://api.github.com';
const VERSION = '2022-11-28';

export type GitHubConfig = { owner: string; repo: string; branch: string; token: string };

async function request<T>(config: GitHubConfig, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': VERSION,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || `GitHub API error (${response.status})`);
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
  if (!response.ok) throw new Error(`Artifact download failed (${response.status})`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `${name}.zip`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
