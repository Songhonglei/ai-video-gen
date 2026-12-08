'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Clapperboard, Film, Headphones, Pencil, RefreshCw, X } from 'lucide-react';

type Media = { path: string; kind: 'video' | 'image' | 'audio'; url: string; poster: string | null };
type Shot = { id: string; label: string; description: string; notes: string; narration: string; sectionId: string | null;
  start: number | null; end: number | null; media: Media | null };
type Draft = { id: string; state: 'draft' | 'applied'; base: string; sceneId: string; newPlan?: string;
  changes: Record<string, {before: string; after: string}>; affectedScenes: string[] };
type Voice = Media & { label: string; voice: string | null; reviewed: boolean; category: string };
type Montage = {
  id: string; title: string; kind: 'storyboard' | 'film' | 'archive'; tag: string; pipeline: string;
  plans: {id: string; label: string}[]; plan: string | null; scenes: Shot[];
  script: {id: string; text: string; start_seconds?: number}[]; audio: Voice[];
  renders: Media[]; poster: Media | null; approval: Record<string, string | null>;
  stale: string[]; drafts: Draft[]; voice: string | null; speechModel: string | null; audition: boolean;
  review: {sceneId?: string; next?: string};
};
const fields = {description: '画面描述', notes: '画面备注', narration: '旁白'} as Record<string,string>;
const stageLabel: Record<string,string> = {completed:'已通过', awaiting_human:'待审阅', in_progress:'进行中', failed:'待修复'};
const tabs = ['分镜', '脚本', '旁白'] as const;
type Tab = typeof tabs[number];

function clock(time?: number | null) {
  if (time == null) return '—';
  const value = Math.max(0, Math.floor(time));
  return [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function prettyFile(path: string) {
  return path.split('/').at(-1)?.replace(/\.[^.]+$/, '') ?? path;
}

async function request<T>(url: string, payload?: unknown, tag?: string): Promise<T> {
  const response = await fetch(url, payload === undefined ? {cache:'no-store'} : {
    method:'POST', headers:{'content-type':'application/json', ...(tag ? {'If-Match':'"' + tag + '"'} : {})},
    body:JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '提交失败，请检查输入后重试。');
  return data as T;
}

function Poster({media, label, priority = false}: {media: Media | null; label?: string; priority?: boolean}) {
  const [missing, setMissing] = useState(false);
  if (!media || !media.poster || missing) return <span className="montage-empty-frame"><Film size={22} aria-hidden="true"/>{label || '画面待补充'}</span>;
  // Backlot serves responsive thumbnails from project media.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={media.poster} alt={label || ''} width="1280" height="720"
    loading={priority ? 'eager' : 'lazy'} onError={() => setMissing(true)} />;
}

function Confirm({title, children, action, onAction, busy, onClose}: {
  title: string; children: React.ReactNode; action: string; onAction: () => Promise<void>;
  busy: boolean; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const target = dialog.current;
    if (target && !target.open) target.showModal();
    return () => { if (target?.open) target.close(); };
  }, []);
  return <dialog ref={dialog} className="montage-dialog" aria-labelledby="confirm-title"
    onCancel={event => {if (busy) event.preventDefault(); else onClose();}}>
    <div className="montage-dialog-title"><h1 id="confirm-title">{title}</h1>
      <button type="button" className="icon-button" aria-label="关闭确认" disabled={busy} onClick={onClose}><X size={19}/></button></div>
    <div className="montage-dialog-body">{children}</div>
    <div className="montage-dialog-actions">
      <button type="button" className="quiet-button" autoFocus disabled={busy} onClick={onClose}>取消</button>
      <button type="button" className="solid-button" disabled={busy} onClick={() => void onAction()}>{action}</button>
    </div>
  </dialog>;
}

export function Workbench({projectId}: {projectId: string}) {
  const id = encodeURIComponent(projectId);
  const api = '/api/openmontage/projects/' + id;
  const workbenchURL = (process.env.NEXT_PUBLIC_STUDIO_BASE || '') + '/openmontage/' + id;
  const [data, setData] = useState<Montage | null>(null);
  const [idx, setIndex] = useState(0);
  const [tab, setTab] = useState<Tab>('分镜');
  const [showRender, setShowRender] = useState(false);
  const [renderPath, setRenderPath] = useState('');
  const [form, setForm] = useState({ description:'', notes:'', narration:'' });
  const [voicePath, setVoicePath] = useState('');
  const [sampleNote, setSampleNote] = useState('');
  const [soundStamp, setSoundStamp] = useState<{path:string;sha256:string} | null>(null);
  const [testLine, setTestLine] = useState('');
  const [direction, setDirection] = useState('');
  const [job, setJob] = useState<{id:string;state:string;detail?:string} | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pendingStage, setPendingStage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [changedOutside, setChangedOutside] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const strip = useRef<HTMLOListElement>(null);

  const scene = data?.scenes[idx];
  const voice = data?.audio.find(item => item.path === voicePath) ?? data?.audio[0];
  const render = data?.renders.find(item => item.path === renderPath) ?? data?.renders[0];
  const viewMedia = showRender ? render ?? data?.poster : scene ? scene.media : data?.poster;
  const unsaved = scene && (form.description !== scene.description || form.notes !== scene.notes || form.narration !== scene.narration);
  const pendingDrafts = data?.drafts.filter(item => item.sceneId === scene?.id && item.state === 'draft') ?? [];
  const outstanding = pendingDrafts.find(item => item.base === data?.tag) ?? pendingDrafts[0];
  const draftNeedsRebase = Boolean(draft && data && draft.base !== data.tag);

  const refresh = useCallback(async (plan?: string | null, choose?: string) => {
    const project = await request<Montage>(api + (plan ? '?plan=' + encodeURIComponent(plan) : ''));
    setData(project);
    const position = choose ? project.scenes.findIndex(shot => shot.id === choose) : -1;
    setIndex(previous => position >= 0 ? position : Math.min(previous, Math.max(0, project.scenes.length - 1)));
    setChangedOutside(false);
    return project;
  }, [api]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    refresh(query.get('plan'), query.get('scene') ?? undefined).catch(err => setError(err.message));
  }, [refresh]);

  useEffect(() => {
    if (!scene) return;
    setForm({description:scene.description, notes:scene.notes, narration:scene.narration});
  }, [scene]);

  useEffect(() => {
    if (!data?.tag) return;
    const events = new EventSource('/api/project/' + id + '/events');
    const check = () => {
      request<Montage>(api + (data.plan ? '?plan=' + encodeURIComponent(data.plan) : ''))
        .then(current => { if (current.tag !== data.tag) setChangedOutside(true); })
        .catch(() => {});
    };
    events.addEventListener('hello', check);
    events.addEventListener('change', check);
    return () => events.close();
  }, [api, id, data?.tag, data?.plan]);

  useEffect(() => {
    if (job?.state !== 'running') return;
    const timer = window.setInterval(() => {
      request<{id:string; state:string; detail?:string}>(api + '/auditions/' + job.id).then(result => {
        setJob(result);
        if (result.state === 'done') {
          setNotice('新样音已生成，可以试听。');
          void refresh(data?.plan, scene?.id).catch(err => setError(err.message));
        }
      }).catch(err => { setJob({...job, state:'failed', detail:err.message}); });
    }, 1300);
    return () => window.clearInterval(timer);
  }, [api, job, refresh, data?.plan, scene?.id]);

  useEffect(() => {
    if (tab !== '旁白' || !voice?.path) return;
    let ignored = false;
    const path = voice.path;
    request<{sha256:string}>(api + '/audio?path=' + encodeURIComponent(path))
      .then(info => { if (!ignored) setSoundStamp({path, sha256:info.sha256}); })
      .catch(err => { if (!ignored) setError(err.message); });
    return () => { ignored = true; };
  }, [api, tab, voice?.path]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (err) { setError(err instanceof Error ? err.message : '操作失败'); }
    finally { setBusy(false); }
  }

  function selectShot(index: number) {
    if (unsaved && index !== idx) {
      setError('当前画面有未保存的修改。请先保存草稿，或点击还原。');
      return;
    }
    setIndex(index);
    setShowRender(false);
  }

  function openPanel(next: Tab) {
    setTab(next);
    if (window.matchMedia('(max-width: 860px)').matches) {
      window.requestAnimationFrame(() => panel.current?.scrollIntoView({block:'start'}));
    }
  }

  async function saveDraft(event: React.FormEvent) {
    event.preventDefault();
    if (!data || !scene) return;
    await run(async () => {
      const current = await request<Draft>(api + '/drafts', {
        sceneId:scene.id, plan:data.plan, description:form.description,
        notes:data.kind === 'storyboard' ? form.notes : undefined,
        narration:scene.sectionId && form.narration ? form.narration : undefined,
      }, data.tag);
      await refresh(data.plan, scene.id);
      setDraft(current);
      setNotice('草稿已保存。');
    });
  }

  async function submit() {
    if (!draft || !data) return;
    if (draftNeedsRebase && scene) {
      setForm({description:draft.changes.description?.after ?? scene.description,
        notes:draft.changes.notes?.after ?? scene.notes, narration:draft.changes.narration?.after ?? scene.narration});
      setTab('分镜'); setDraft(null); setError(''); setNotice('已将修改填回当前版本。请核对后保存为新草稿。');
      return;
    }
    await run(async () => {
      const result = await request<Draft>(api + '/drafts/' + draft.id + '/apply', {}, data.tag);
      await refresh(result.newPlan ?? data.plan, draft.sceneId);
      if (result.newPlan) {
        const query = new URLSearchParams(location.search); query.set('plan', result.newPlan); query.set('scene', draft.sceneId);
        history.replaceState(null, '', '?' + query.toString());
      }
      setDraft(null);
      setNotice(result.newPlan ? '已保存新的剪辑计划，单镜修改可交给制作流程。' : '修订已写入项目，相关制作阶段已更新。');
    });
  }

  async function approveStage() {
    if (!data || !pendingStage) return;
    await run(async () => {
      await request(api + '/approve/' + pendingStage, {plan:data.plan}, data.tag);
      await refresh(data.plan, scene?.id);
      setPendingStage(null);
      setNotice('审核已记录到当前版本。');
    });
  }

  async function vote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !voice || soundStamp?.path !== voice.path) return;
    await run(async () => {
      await request(api + '/listening', {path:voice.path, sha256:soundStamp.sha256, note:sampleNote});
      setSampleNote('');
      await refresh(data.plan, scene?.id);
      setNotice('试听意见已记录。');
    });
  }

  return <div className="montage">
    <a className="montage-skip" href="#review-main">跳到审片区</a>
    <header className="montage-nav">
      <a className="montage-brand" href="/">OpenMontage<span> / 片场</span></a>
      <nav aria-label="主导航"><a href="/">项目库</a><a href={'/p/' + id}>制作看板</a><a aria-current="page" href={workbenchURL}>审片台</a></nav>
    </header>
    <main id="review-main" className="montage-main">
      {!data ? <div className="montage-loading"><h1>{error ? '无法打开审片台' : '正在打开项目'}</h1>
        <p role={error ? 'alert' : 'status'}>{error || '读取本机制作文件。'}</p><a href="/"><ArrowLeft size={15}/> 返回项目库</a></div> : <>
        <div className="montage-heading">
          <div><h1>{data.title}</h1>
            <p>{data.scenes.length ? data.scenes.length + ' 个分镜 · ' : ''}{data.renders.length} 个成片版本</p></div>
          {data.plans.length > 0 && <label className="montage-version">剪辑版本<select value={data.plan ?? ''} onChange={event => {
            const next = event.target.value;
            if (unsaved) { setError('请先保存或还原当前修改。'); return; }
            void run(async () => {
              await refresh(next, scene?.id);
              const params = new URLSearchParams(location.search); params.set('plan', next);
              history.replaceState(null, '', '?' + params.toString());
            });
          }}>{data.plans.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>}
        </div>
        {changedOutside && <div className="montage-message">
          项目源文件已更新。{unsaved ? '请先保存或还原当前修改。' : ''}
          <button type="button" disabled={busy || !!unsaved} onClick={() => void run(async () => {await refresh(data.plan, scene?.id);})}><RefreshCw size={15}/> 读取新版本</button>
        </div>}
        <div className="montage-grid">
          <section className="montage-view" aria-label="画面与分镜">
            <div className="montage-screen">
              {viewMedia?.kind === 'video' ? <video key={(showRender ? 'render:' : scene?.id) + viewMedia.url}
                controls playsInline preload="metadata" poster={viewMedia.poster ?? undefined} src={viewMedia.url}
                onLoadedMetadata={event => {
                  const player = event.currentTarget;
                  const repeated = data.scenes.filter(item => item.media?.path === scene?.media?.path).length > 1;
                  if (!showRender && repeated && scene?.start && scene.start < player.duration) player.currentTime = scene.start;
                }} /> : <Poster key={viewMedia?.path || 'blank'} media={viewMedia ?? null} priority/>}
            </div>
            <div className="montage-caption">
              <div className="montage-caption-text"><Clapperboard size={17} aria-hidden="true"/>
                <span>{showRender && render ? prettyFile(render.path) : scene?.label ?? '项目预览'}</span>
                {!showRender && scene && <span className="time">{clock(scene.start)} → {clock(scene.end)}</span>}
              </div>
              {data.renders.length > 0 && <label className="montage-render">
                <span className="montage-visually-hidden">预览来源</span><select title="预览来源"
                  value={showRender && render ? render.path : ''} onChange={event => {
                    setRenderPath(event.target.value); setShowRender(Boolean(event.target.value));
                  }}>
                  <option value="">分镜预览</option>
                  {data.renders.map(item => <option key={item.path} value={item.path}>{prettyFile(item.path)}</option>)}
                </select></label>}
            </div>
            {data.scenes.length > 0 && <section className="montage-sequence" aria-labelledby="sequence-heading">
              <div className="montage-sequence-heading"><h2 id="sequence-heading">分镜顺序</h2>
                <div className="montage-sequence-controls"><select aria-label="跳到镜头" value={idx} onChange={event => {
                  const target = Number(event.target.value);
                  selectShot(target);
                  if (!unsaved) strip.current?.children[target]?.scrollIntoView({block:'nearest',inline:'nearest'});
                }}>{data.scenes.map((shot,index) => <option value={index} key={shot.id}>{shot.label}</option>)}</select>
                <button className="quiet-button" onClick={() => openPanel('分镜')}><Pencil size={15}/> 改这一镜</button></div></div>
              <ol ref={strip} className="montage-filmstrip">
                {data.scenes.map((shot, index) => <li key={shot.id}><button type="button" aria-pressed={idx === index}
                  onClick={() => selectShot(index)} title={shot.description || shot.label}>
                  <span className="montage-thumb"><Poster media={shot.media}/></span>
                  <span className="montage-thumb-caption"><strong>{String(index + 1).padStart(2,'0')}</strong><span>{clock(shot.start)}</span></span>
                </button></li>)}
              </ol>
            </section>}
          </section>
          <aside ref={panel} className="montage-inspector" aria-label="审片设置">
            <div className="montage-tabs" aria-label="审片内容">{tabs.map(item => <button type="button" key={item}
              aria-pressed={tab === item} onClick={() => openPanel(item)}>{item}</button>)}</div>
            <div className="montage-panel">
              {tab === '分镜' && (scene ? <>
                <div className="montage-panel-heading"><h2>{scene.label}</h2><span>{data.stale.includes('scene_plan') ? '待复审' : stageLabel[data.approval.scene_plan ?? ''] ?? ''}</span></div>
                {data.review.sceneId === scene.id && (data.stale.length > 0 || data.kind === 'film') && <p className="montage-review-note">此镜有已应用的修订，待制作。</p>}
                <form onSubmit={saveDraft}>
                  <label htmlFor="description">画面描述</label>
                  <textarea id="description" required maxLength={6000} rows={4} placeholder="填写这一镜的画面修改说明" value={form.description}
                    onChange={event => setForm({...form, description:event.target.value})}/>
                  {data.kind === 'storyboard' && <details className="montage-extra"><summary>旁白和画面备注</summary>
                    <label htmlFor="shot-notes">画面备注</label><textarea id="shot-notes" maxLength={6000} rows={2} value={form.notes}
                      onChange={event => setForm({...form, notes:event.target.value})}/>
                    <label htmlFor="shot-narration">旁白</label><textarea id="shot-narration" maxLength={12000} rows={3}
                      value={form.narration} readOnly={!scene.sectionId} onChange={event => setForm({...form, narration:event.target.value})}/>
                    {!scene.sectionId && <p>此镜未绑定可单独编辑的旁白段落。</p>}
                  </details>}
                  <div className="montage-form-actions">
                    {unsaved && <button type="button" className="quiet-button" onClick={() => {
                      setForm({description:scene.description, notes:scene.notes, narration:scene.narration}); setError('');
                    }}>还原</button>}
                    <button type="submit" className="solid-button" disabled={!unsaved || busy}>保存草稿</button>
                  </div>
                </form>
                {outstanding && <button type="button" className="line-button" onClick={() => setDraft(outstanding)}>{outstanding.base === data.tag ? '查看待应用草稿' : '查看需要更新的草稿'} <ArrowUpRight size={15}/></button>}
                {data.approval.scene_plan && <button type="button" className="line-button" disabled={!!unsaved || busy}
                  onClick={() => setPendingStage('scene_plan')}><Check size={16}/> 通过当前分镜版本</button>}
              </> : <><h2>项目预览</h2><p>当前项目没有可编辑的分镜。</p></>)}
              {tab === '脚本' && <>
                <div className="montage-panel-heading"><h2>脚本大纲</h2><span>{stageLabel[data.approval.script ?? ''] ?? ''}</span></div>
                {data.script.length > 0 ? <ol className="montage-script">{data.script.map(item => <li key={item.id}>
                  <span>{clock(item.start_seconds)}</span><p>{item.text}</p></li>)}</ol> : <p>此项目暂无可审阅的脚本。</p>}
                {data.approval.script && <button type="button" className="line-button" disabled={busy || !!unsaved} onClick={() => setPendingStage('script')}>
                  <Check size={16}/> 通过当前脚本版本</button>}
              </>}
              {tab === '旁白' && <>
                <div className="montage-panel-heading"><h2>旁白试听</h2><Headphones size={19} aria-hidden="true"/></div>
                {voice ? <>
                  <label htmlFor="sample">试听文件</label><select id="sample" value={voice.path} onChange={event => setVoicePath(event.target.value)}>
                    {data.audio.map(item => <option key={item.path} value={item.path}>{item.label}</option>)}
                  </select>
                  {(voice.voice || data.voice) && <p>{voice.voice || data.voice}{data.speechModel ? ' · ' + data.speechModel : ''}</p>}
                  <audio key={voice.path} controls preload="none" src={voice.url} aria-label="播放旁白"/>
                  {voice.reviewed && <p className="montage-review-note">已记录试听。</p>}
                  <form onSubmit={vote}><label htmlFor="listening-note">试听意见</label>
                    <input id="listening-note" required maxLength={1000} value={sampleNote}
                      placeholder="例如：语气自然，保留这版" onChange={event => setSampleNote(event.target.value)}/>
                    <div className="montage-form-actions"><button type="submit" className="solid-button" disabled={busy || soundStamp?.path !== voice.path}>记录试听</button></div></form>
                </> : <p>此项目暂无试听文件。</p>}
                {data.audition && <details className="montage-extra"><summary>生成新样音</summary>
                  <form onSubmit={event => {
                    event.preventDefault();
                    void run(async () => {setJob(await request(api + '/auditions', {text:testLine, direction}));});
                  }}>
                    <label htmlFor="audition-text">试听台词</label><textarea id="audition-text" required maxLength={360} rows={3}
                      value={testLine} onChange={event => setTestLine(event.target.value)}/>
                    <label htmlFor="audition-direction">语气要求</label><input id="audition-direction" maxLength={560}
                      value={direction} onChange={event => setDirection(event.target.value)}/>
                    <div className="montage-form-actions"><button type="submit" className="solid-button" disabled={busy || job?.state === 'running'}>生成样音</button></div>
                  </form>
                </details>}
                {job && <p role="status">{job.state === 'running' ? '样音正在生成…' : job.state === 'done' ? '样音已生成' : job.detail || '样音生成失败'}</p>}
              </>}
              <div className="montage-status" aria-live="polite">{notice && <p>{notice}</p>}{error && <p className="montage-error" role="alert">{error}</p>}</div>
            </div>
          </aside>
        </div>
      </>}
    </main>
    {draft && <Confirm title={draftNeedsRebase ? '查看旧版草稿' : '应用单镜修改'}
      action={draftNeedsRebase ? '将修改填回当前版本' : '应用到 OpenMontage'} onAction={submit} busy={busy} onClose={() => setDraft(null)}>
      {Object.entries(draft.changes).map(([field, change]) => <div className="montage-diff" key={field}>
        <h2>{fields[field]}</h2><p><span>原稿</span>{change.before || '空白'}</p><p><span>新稿</span>{change.after || '空白'}</p>
      </div>)}
      {draftNeedsRebase ? <p>源文件有新版本。填回后请核对修改，再保存新草稿。</p> : <p>涉及 {draft.affectedScenes.length} 镜。应用后可在制作看板查看待重做的阶段。</p>}
      {error && <p role="alert" className="montage-error">{error}</p>}
    </Confirm>}
    {pendingStage && <Confirm title={pendingStage === 'script' ? '通过当前脚本' : '通过当前分镜'}
      action="确认通过" onAction={approveStage} busy={busy} onClose={() => setPendingStage(null)}>
      <p>会把本次审核和当前文件版本写入 OpenMontage 检查点。</p>
      {error && <p className="montage-error" role="alert">{error}</p>}
    </Confirm>}
  </div>;
}
