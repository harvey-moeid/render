import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import JSZip from 'jszip';
import {
  Activity, ArrowDownToLine, ArrowRight, BadgeCheck, Check, ChevronDown, Clock3, CloudUpload, ExternalLink, FileArchive, FileVideo2, Github, HardDrive,
  KeyRound, Layers3, LoaderCircle, LockKeyhole, Play, RefreshCw, Settings2, ShieldCheck,
  SlidersHorizontal, Sparkles, Terminal, Upload, Video, X, Zap,
} from 'lucide-react';
import { dispatchRender, downloadArtifact, listArtifacts, listRuns, uploadArchive, verifyConnection, type GitHubConfig, type WorkflowRun } from './lib/github';
import './style.css';

type Engine = 'hyperframes' | 'remotion';
const fmtSize = (n: number) => n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const shortDate = (s: string) => new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function App() {
  const [engine, setEngine] = useState<Engine>('hyperframes');
  const [file, setFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [zipInfo, setZipInfo] = useState('');
  const [fps, setFps] = useState('30');
  const [quality, setQuality] = useState('standard');
  const [compositionId, setCompositionId] = useState('');
  const [entryFile, setEntryFile] = useState('src/index.ts');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [token, setToken] = useState('');
  const [connected, setConnected] = useState(false);
  const [repoName, setRepoName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [activeTab, setActiveTab] = useState<'render' | 'history' | 'settings'>('render');
  const [showToken, setShowToken] = useState(false);
  const [activeRun, setActiveRun] = useState<number | null>(null);
  const [artifactBusy, setArtifactBusy] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const config = useMemo<GitHubConfig>(() => ({ owner: owner.trim(), repo: repo.trim(), branch: branch.trim() || 'main', token }), [owner, repo, branch, token]);
  const isConfigured = Boolean(owner.trim() && repo.trim() && branch.trim() && token);

  useEffect(() => {
    const saved = localStorage.getItem('render-studio-config');
    if (saved) {
      try { const parsed = JSON.parse(saved); setOwner(parsed.owner || ''); setRepo(parsed.repo || ''); setBranch(parsed.branch || 'main'); }
      catch { localStorage.removeItem('render-studio-config'); }
    }
  }, []);

  const setSelectedFile = async (next: File | null) => {
    setFile(null); setZipInfo(''); setNotice(null);
    if (!next) return;
    if (!next.name.toLowerCase().endsWith('.zip')) { setNotice({ type: 'error', text: 'Choose a .zip file.' }); return; }
    if (next.size > 25 * 1024 * 1024) { setNotice({ type: 'error', text: 'Browser uploads are limited to 25 MB. For a larger ZIP, upload it to the repository directly or use external storage.' }); return; }
    setValidating(true);
    try {
      const zip = await JSZip.loadAsync(next);
      const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir && !name.startsWith('__MACOSX/'));
      if (!names.length) throw new Error('This ZIP is empty.');
      if (engine === 'hyperframes' && !names.some((name) => { const parts = name.split('/'); return parts.at(-1) === 'index.html' && parts.length <= 2; })) {
        throw new Error('A HyperFrames ZIP must contain index.html at the ZIP root or one folder below it.');
      }
      if (engine === 'remotion' && !names.some((name) => name.split('/').at(-1) === 'package.json')) {
        throw new Error('A Remotion ZIP must include package.json.');
      }
      if (names.some((name) => { const normalized = name.replaceAll('\\', '/'); return normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..'); })) throw new Error('This ZIP contains unsafe paths (absolute or containing "..").');
      setFile(next); setZipInfo(`${names.length} files · ${fmtSize(next.size)}`);
    } catch (error) { setNotice({ type: 'error', text: error instanceof Error ? error.message : 'This file is not a valid ZIP.' }); }
    finally { setValidating(false); }
  };

  const connect = async () => {
    setNotice(null);
    if (!isConfigured) { setNotice({ type: 'error', text: 'Fill in owner, repository, branch, and Personal Access Token.' }); return; }
    setBusy(true);
    try {
      const data = await verifyConnection(config);
      setRepoName(data.full_name); setConnected(true);
      localStorage.setItem('render-studio-config', JSON.stringify({ owner, repo, branch }));
      setNotice({ type: 'success', text: `Connected to ${data.full_name}. The token is kept in this tab’s memory only.` });
      await refreshRuns();
    } catch (error) { setConnected(false); setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not connect to GitHub.' }); }
    finally { setBusy(false); }
  };

  const refreshRuns = async () => {
    if (!isConfigured) return;
    setLoadingRuns(true);
    try { setRuns(await listRuns(config)); }
    catch (error) { setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not load render history.' }); }
    finally { setLoadingRuns(false); }
  };

  // Keep refreshing while any run is queued or rendering, so status updates without clicking Refresh.
  const hasActiveRun = runs.some((run) => run.status !== 'completed');
  useEffect(() => {
    if (!connected || !hasActiveRun) return;
    const timer = window.setTimeout(() => { void refreshRuns(); }, 10000);
    return () => window.clearTimeout(timer);
  }, [connected, hasActiveRun, runs]);

  const startRender = async () => {
    setNotice(null);
    if (!connected) { setNotice({ type: 'error', text: 'Connect GitHub in Settings first.' }); setActiveTab('settings'); return; }
    if (!file) { setNotice({ type: 'error', text: 'Upload a composition ZIP first.' }); return; }
    if (engine === 'remotion' && !compositionId.trim()) { setNotice({ type: 'error', text: 'Enter the Remotion composition ID.' }); return; }
    setBusy(true);
    const jobId = makeId();
    try {
      setNotice({ type: 'info', text: 'Uploading ZIP to the repository…' });
      const archivePath = await uploadArchive(config, file, jobId);
      setNotice({ type: 'info', text: 'Starting the render workflow…' });
      await dispatchRender(config, { engine, archive_path: archivePath, job_id: jobId, fps, composition_id: compositionId.trim(), entry_file: entryFile.trim() || 'src/index.ts', quality });
      setNotice({ type: 'success', text: `Render started. Job ${jobId} is queued on GitHub Actions.` });
      setActiveTab('history');
      window.setTimeout(() => { void refreshRuns(); }, 2500);
    } catch (error) { setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not start the render.' }); }
    finally { setBusy(false); }
  };

  const handleArtifact = async (run: WorkflowRun) => {
    const runId = run.id;
    const runName = run.display_title || `render-${run.run_number}`;
    setArtifactBusy(runId);
    try {
      const artifacts = await listArtifacts(config, runId);
      if (!artifacts.length) throw new Error('The video isn’t available yet, or it has expired (videos are kept for 14 days).');
      try {
        await downloadArtifact(config, artifacts[0].id, runName.replace(/[^a-z0-9-_]/gi, '-'));
      } catch (downloadError) {
        // The artifact endpoint redirects to blob storage, which browsers may block (CORS).
        // GitHub's own run page always offers the artifact download, so fall back to it.
        if (!(downloadError instanceof TypeError)) throw downloadError;
        window.open(run.html_url, '_blank', 'noopener');
        setNotice({ type: 'info', text: 'Your browser blocked the direct download. The run page has opened in a new tab: download the video under “Artifacts”.' });
      }
    } catch (error) { setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Could not download the video.' }); }
    finally { setArtifactBusy(null); }
  };

  const statusTone = (run: WorkflowRun) => run.status === 'completed' ? (run.conclusion === 'success' ? 'good' : 'bad') : 'live';
  const statusText = (run: WorkflowRun) => run.status === 'completed' ? (run.conclusion === 'success' ? 'Completed' : run.conclusion || 'Failed') : run.status === 'in_progress' ? 'Rendering' : run.status === 'queued' ? 'Queued' : run.status;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Video size={19}/></div><div><strong>render<span>studio</span></strong><small>GITHUB ACTIONS</small></div></div>
      <div className="workspace-label">WORKSPACE</div>
      <button className={`nav-item ${activeTab === 'render' ? 'active' : ''}`} onClick={() => setActiveTab('render')}><Layers3 size={17}/> Render studio <span className="nav-dot"/></button>
      <button className={`nav-item ${activeTab === 'history' ? 'active' : ''}`} onClick={() => { setActiveTab('history'); void refreshRuns(); }}><Clock3 size={17}/> Render history</button>
      <button className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}><Settings2 size={17}/> Settings</button>
      <div className="sidebar-bottom">
        <div className="runner-card"><div className="runner-icon"><Github size={17}/></div><div><b>GitHub Actions</b><small>{connected ? repoName : 'Not connected'}</small></div><span className={`online-dot ${connected ? 'on' : ''}`}/></div>
        <div className="sidebar-foot"><span>RENDER STUDIO</span><span>v1.1.0</span></div>
      </div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <b>{activeTab === 'render' ? 'New render' : activeTab === 'history' ? 'Render history' : 'Settings'}</b></div><div className="top-actions"><span className="runner-status"><i className={connected ? 'on' : ''}/>{connected ? 'GitHub connected' : 'GitHub not connected'}</span><div className="avatar">RS</div></div></header>
      <div className="page-wrap">
        {activeTab === 'render' && <>
          <section className="page-heading"><div><div className="eyebrow"><Sparkles size={13}/> VIDEO PIPELINE</div><h1>Render studio</h1><p>Upload a composition archive and let GitHub Actions render it for you.</p></div><div className="heading-pill"><Zap size={14}/> Serverless rendering</div></section>
          <div className="render-layout">
            <section className="panel upload-panel">
              <div className="panel-head"><div><span className="step">01</span><div><h2>Composition source</h2><p>Choose the rendering engine and upload its ZIP.</p></div></div><span className="required">REQUIRED</span></div>
              <div className="engine-switch">
                <button className={`engine-option ${engine === 'hyperframes' ? 'selected' : ''}`} onClick={() => { setEngine('hyperframes'); setFile(null); setZipInfo(''); }}><span className="engine-symbol hf"><Layers3 size={18}/></span><span><b>HyperFrames</b><small>HTML / CSS composition</small></span>{engine === 'hyperframes' && <Check size={16} className="selected-check"/>}</button>
                <button className={`engine-option ${engine === 'remotion' ? 'selected' : ''}`} onClick={() => { setEngine('remotion'); setFile(null); setZipInfo(''); }}><span className="engine-symbol re"><Video size={18}/></span><span><b>Remotion</b><small>React composition</small></span>{engine === 'remotion' && <Check size={16} className="selected-check"/>}</button>
              </div>
              <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => void setSelectedFile(e.target.files?.[0] || null)}/>
              <div className={`dropzone ${file ? 'has-file' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void setSelectedFile(e.dataTransfer.files?.[0] || null); }} onClick={() => fileRef.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}>
                {validating ? <LoaderCircle className="spin" size={27}/> : file ? <div className="file-badge"><FileArchive size={24}/></div> : <div className="upload-badge"><CloudUpload size={24}/></div>}
                <b>{validating ? 'Checking ZIP archive…' : file ? file.name : 'Drop your ZIP file here'}</b>
                <span>{file ? zipInfo : 'or click to browse from your device'}</span>
                {!file && <em>ZIP archive · Max 25 MB · Include composition source and assets</em>}
              </div>
              {file && <button className="remove-file remove-file-outside" onClick={() => void setSelectedFile(null)}><X size={14}/> Remove file</button>}
              <div className="format-note"><ShieldCheck size={15}/><span>{engine === 'hyperframes' ? <>Expected: <code>index.html</code> plus assets and supporting files.</> : <>Expected: <code>package.json</code>, Remotion entry file, and composition source.</>}</span></div>
              {engine === 'remotion' && <div className="field-grid remotion-fields"><label>Composition ID<input value={compositionId} onChange={(e) => setCompositionId(e.target.value)} placeholder="e.g. MyVideo"/></label><label>Entry file<input value={entryFile} onChange={(e) => setEntryFile(e.target.value)} placeholder="src/index.ts"/></label></div>}
            </section>

            <section className="panel settings-panel">
              <div className="panel-head"><div><span className="step">02</span><div><h2>Render settings</h2><p>Configure output and encoding preferences.</p></div></div></div>
              <div className="setting-block"><label className="field-label">FRAME RATE</label><div className="segmented">{['24','25','30','50','60'].map((value) => <button key={value} className={fps === value ? 'chosen' : ''} onClick={() => setFps(value)}>{value}<small>fps</small></button>)}</div></div>
              <div className="setting-block"><label className="field-label">OUTPUT FORMAT</label><div className="format-row"><div className="format-icon"><FileVideo2 size={19}/></div><div><b>MP4 · H.264</b><small>Compatible with most platforms</small></div><span className="format-lock"><LockKeyhole size={13}/> Default</span></div></div>
              <div className="setting-block"><label className="field-label">RENDER QUALITY</label><div className="quality-options">{[{id:'draft',title:'Draft',desc:'Faster preview'},{id:'standard',title:'Standard',desc:'Balanced output'},{id:'high',title:'High',desc:'Best quality'}].map((q) => <button key={q.id} className={`quality-card ${quality === q.id ? 'chosen' : ''}`} onClick={() => setQuality(q.id)}><span>{q.title}</span><small>{q.desc}</small>{quality === q.id && <Check size={14}/>}</button>)}</div></div>
              <div className="setting-block"><label className="field-label">RENDER DESTINATION</label><div className="destination"><Github size={17}/><div><b>{connected ? repoName : 'GitHub Actions runner'}</b><small>{connected ? `Branch: ${branch}` : 'Connect a repository in Settings'}</small></div><span className="destination-tag">CLOUD</span></div></div>
            </section>
          </div>
          <section className="submit-bar"><div className="submit-info"><div className="submit-icon"><Activity size={17}/></div><div><b>{connected ? 'Ready to render' : 'GitHub connection required'}</b><small>{connected ? 'Your ZIP will be committed to the configured repository.' : 'Connect your GitHub repository in Settings before starting.'}</small></div></div><button className="primary-button" onClick={() => void startRender()} disabled={busy || validating}>{busy ? <><LoaderCircle size={16} className="spin"/> Processing…</> : <>Start render <ArrowRight size={16}/></>}</button></section>
          <div className="bottom-note"><LockKeyhole size={13}/> Your GitHub token is kept in memory only and is never written into the deployed site.</div>
        </>}

        {activeTab === 'history' && <>
          <section className="page-heading"><div><div className="eyebrow"><Activity size={13}/> JOB MONITOR</div><h1>Render history</h1><p>Track GitHub Actions jobs and download completed videos.</p></div><button className="secondary-button" onClick={() => void refreshRuns()} disabled={loadingRuns}><RefreshCw size={15} className={loadingRuns ? 'spin' : ''}/> Refresh</button></section>
          <section className="panel history-panel"><div className="history-head"><div><h2>Recent jobs</h2><p>Latest 20 runs from your render workflow.</p></div><span className="count-pill">{runs.length} JOBS</span></div>
            {!connected ? <div className="empty-state"><Github size={28}/><b>Connect your repository</b><p>Open Settings to connect GitHub and see render jobs.</p><button className="secondary-button" onClick={() => setActiveTab('settings')}>Open settings <ArrowRight size={14}/></button></div> : runs.length === 0 ? <div className="empty-state"><Clock3 size={28}/><b>No render jobs yet</b><p>Your rendering runs will appear here after you start a job.</p><button className="secondary-button" onClick={() => setActiveTab('render')}>Create first render <ArrowRight size={14}/></button></div> : <div className="run-list">{runs.map((run) => <div className="run-row" key={run.id}><div className={`run-status ${statusTone(run)}`}>{run.status === 'in_progress' || run.status === 'queued' ? <LoaderCircle size={16}/> : run.conclusion === 'success' ? <Check size={16}/> : <X size={16}/>}</div><div className="run-main"><b>{run.display_title || run.name}</b><span>Run #{run.run_number} · {shortDate(run.created_at)}</span></div><span className={`status-label ${statusTone(run)}`}>{statusText(run)}</span><div className="run-actions"><a href={run.html_url} target="_blank" rel="noreferrer" className="icon-button" title="Open workflow"><ExternalLink size={15}/></a>{run.status === 'completed' && run.conclusion === 'success' && <button className="download-button" onClick={() => void handleArtifact(run)} disabled={artifactBusy === run.id}>{artifactBusy === run.id ? <LoaderCircle size={15} className="spin"/> : <ArrowDownToLine size={15}/>} Download</button>}</div></div>)}</div>}
          </section>
        </>}

        {activeTab === 'settings' && <>
          <section className="page-heading"><div><div className="eyebrow"><Settings2 size={13}/> CONFIGURATION</div><h1>Settings</h1><p>Connect the GitHub repository that will receive uploads and run renders.</p></div></section>
          <section className="panel settings-form-panel"><div className="history-head"><div><h2>GitHub connection</h2><p>Use a fine-grained Personal Access Token for this repository.</p></div><div className={`connection-chip ${connected ? 'connected' : ''}`}><i/>{connected ? 'Connected' : 'Disconnected'}</div></div>
            <div className="settings-fields"><div className="field-grid"><label>Repository owner<input value={owner} onChange={(e) => { setOwner(e.target.value); setConnected(false); }} placeholder="your-github-username" autoComplete="off"/></label><label>Repository name<input value={repo} onChange={(e) => { setRepo(e.target.value); setConnected(false); }} placeholder="video-render-project" autoComplete="off"/></label></div><label>Branch<input value={branch} onChange={(e) => { setBranch(e.target.value); setConnected(false); }} placeholder="main"/></label><label>Personal Access Token<div className="token-input"><KeyRound size={16}/><input type={showToken ? 'text' : 'password'} value={token} onChange={(e) => { setToken(e.target.value); setConnected(false); }} placeholder="github_pat_…" autoComplete="off"/><button onClick={() => setShowToken(!showToken)}>{showToken ? 'Hide' : 'Show'}</button></div></label>
              <div className="permissions-box"><div><ShieldCheck size={18}/><b>Required token permissions</b></div><ul><li><code>Contents: Read and write</code> — save the uploaded ZIP in the repository.</li><li><code>Actions: Read and write</code> — dispatch workflow and read render history/artifacts.</li><li><code>Metadata: Read</code> — access repository information.</li></ul><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create a fine-grained token <ExternalLink size={13}/></a></div>
              <div className="settings-actions"><button className="primary-button" onClick={() => void connect()} disabled={busy}>{busy ? <><LoaderCircle size={16} className="spin"/> Connecting…</> : <><Github size={16}/> Test connection</>}</button>{connected && <button className="secondary-button" onClick={() => { setConnected(false); setToken(''); setNotice({ type: 'info', text: 'Token cleared from this tab.' }); }}>Disconnect</button>}</div>
            </div>
          </section>
          <div className="security-callout"><LockKeyhole size={17}/><div><b>Security note</b><p>The token is not stored in localStorage or embedded in GitHub Pages. It remains in browser memory for this tab. Use a dedicated repository and revoke the token when no longer needed.</p></div></div>
        </>}
        {notice && <div className={`toast ${notice.type}`}><span>{notice.type === 'success' ? <BadgeCheck size={17}/> : notice.type === 'error' ? <X size={17}/> : <Activity size={17}/>}</span><p>{notice.text}</p><button onClick={() => setNotice(null)}><X size={15}/></button></div>}
        <footer className="footer"><span>RENDER STUDIO <i>·</i> POWERED BY GITHUB ACTIONS</span><span>HyperFrames + Remotion</span></footer>
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);

// PWA: register the service worker in production builds only (it would cache stale files in dev).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch((error) => console.warn('Service worker registration failed:', error));
  });
}
