'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Check, ChevronLeft, ChevronRight, Clapperboard, Film, Pencil, RefreshCw, X } from 'lucide-react';
import { conflictingFields, editFields, readLocal, readStorage, updateEdit, writeLocal, writeStorage, type Field, type Form, type LocalEdit } from './state';
import { Generation, type AdoptedShot } from './generation';
import { request, RequestError } from './requests';

type Media = { path: string; kind: 'video' | 'image' | 'audio'; url: string; poster: string | null };
type Shot = Form & { id: string; label: string; sectionId: string | null; start: number | null; end: number | null; sourceIn?: number; media: Media | null };
type Draft = { id: string; base: string; sceneId: string; newPlan?: string; createdAt: string;
  changes: Partial<Record<Field, {before: string; after: string}>>; affectedScenes: string[] };
type Voice = Media & { label: string; voice: string | null; category: string; listening?: {notes:string; approvedAt:string}[] };
type ScriptSection = {id: string; text: string; start_seconds?: number};
type Montage = {
  id: string; title: string; kind: 'storyboard' | 'film' | 'archive'; tag: string;
  plans: {id: string; label: string}[]; plan: string | null; scenes: Shot[];
  script: ScriptSection[]; audio: Voice[]; scriptNotes: {id:string; plan:string|null; section:string|null; note:string}[];
  renders: Media[]; poster: Media | null; approval: Record<string, string | null>;
  stale: string[]; drafts: Draft[]; voice: string | null; speechModel: string | null; audition: boolean;
  isCurrentPlan: boolean; review: {sceneId?: string; next?: string; state?:string; consumedAt?:string};
};
type Audition = {id:string; state:string; detail?:string; audio?:string};
const stageLabel: Record<string,string> = {completed:'已通过', awaiting_human:'待审阅', in_progress:'进行中', failed:'待修复'};
const audioCategories = [{id:'track',label:'正式旁白'}, {id:'mix',label:'混音'}, {id:'sample',label:'试听候选'}, {id:'raw',label:'原始切片'}];
const tabs = ['分镜', '脚本', '旁白'] as const;
type Tab = typeof tabs[number];
const emptyForm: Form = {description:'', notes:'', narration:''};

function formOf(shot?: Shot): Form {
  return shot ? {description:shot.description, notes:shot.notes, narration:shot.narration} : emptyForm;
}

function clock(time?: number | null) {
  if (time == null) return '—';
  const value = Math.max(0, Math.floor(time));
  return [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function prettyFile(path: string) {
  return path.split('/').at(-1)?.replace(/\.[^.]+$/, '') ?? path;
}

function Poster({media, label, priority = false}: {media: Media | null; label?: string; priority?: boolean}) {
  const [missing, setMissing] = useState(false);
  if (!media?.poster || missing) return <span className="montage-empty-frame"><Film size={20} aria-hidden="true"/>{label || '画面待补充'}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={priority ? media.poster : media.poster.replace(/\?w=\d+$/, '?w=320')} alt="" width="1280" height="720"
    loading={priority ? 'eager' : 'lazy'} onError={() => setMissing(true)} />;
}

export function Confirm({title, children, action, onAction, busy, onClose, extra}: {
  title: string; children: React.ReactNode; action: string; onAction: () => void;
  busy: boolean; onClose: () => void; extra?: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const invoker = document.activeElement;
    const target = dialog.current;
    if (!target) return;
    target.showModal();
    cancel.current?.focus();
    return () => {
      if (target.open) target.close();
      if (invoker instanceof HTMLElement && invoker.isConnected) invoker.focus({preventScroll:true});
      else document.getElementById('description')?.focus({preventScroll:true});
    };
  }, []);
  return <dialog ref={dialog} className="montage-dialog" aria-labelledby="confirm-title"
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}>
    <div className="montage-dialog-title"><h2 id="confirm-title">{title}</h2>
      <button type="button" className="icon-button" aria-label="关闭确认" disabled={busy} onClick={onClose}><X size={19}/></button></div>
    <div className="montage-dialog-body">{children}</div>
    <div className="montage-dialog-actions">
      <button ref={cancel} type="button" className="quiet-button" disabled={busy} onClick={onClose}>取消</button>
      {extra}
      <button type="button" className="solid-button" disabled={busy} onClick={onAction}>{action}</button>
    </div>
  </dialog>;
}

export function Workbench({projectId}: {projectId: string}) {
  const id = encodeURIComponent(projectId);
  const api = '/api/openmontage/projects/' + id;
  const workbenchURL = (process.env.NEXT_PUBLIC_STUDIO_BASE || '') + '/openmontage/' + id;
  const store = 'openmontage.edit.' + id;
  const [data, setData] = useState<Montage | null>(null);
  const [edits, setEdits] = useState<Record<string,LocalEdit>>({});
  const editsRef = useRef(edits);
  const [sceneId, setSceneId] = useState('');
  const [tab, setTab] = useState<Tab>('分镜');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [renderPath, setRenderPath] = useState('');
  const [voicePath, setVoicePath] = useState('');
  const [comparePath, setComparePath] = useState('');
  const [sampleNote, setSampleNote] = useState('');
  const [soundStamp, setSoundStamp] = useState<{path:string;sha256:string} | null>(null);
  const [testLine, setTestLine] = useState('');
  const [direction, setDirection] = useState('');
  const [job, setJob] = useState<Audition | null>(null);
  const [pollError, setPollError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pendingStage, setPendingStage] = useState<string | null>(null);
  const [confirmEdit, setConfirmEdit] = useState(false);
  const [section, setSection] = useState('');
  const [sectionNote, setSectionNote] = useState('');
  const [shotQuery, setShotQuery] = useState('');
  const [jumpOpen, setJumpOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [changedOutside, setChangedOutside] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLOListElement>(null);
  const epoch = useRef(0);
  const currentTag = useRef('');
  const selected = useRef({plan:null as string | null, scene:''});
  const activeAudio = useRef<HTMLAudioElement>(null);
  const comparisonAudio = useRef<HTMLAudioElement>(null);

  const scenes = data?.scenes ?? [];
  const idx = Math.max(0, scenes.findIndex(shot => shot.id === sceneId));
  const scene = scenes[idx];
  const voice = data?.audio.find(item => item.path === voicePath) ?? data?.audio[0];
  const compare = data?.audio.find(item => item.path === comparePath && item.path !== voice?.path);
  const render = data?.renders.find(item => item.path === renderPath) ?? (!scene ? data?.renders[0] : undefined);
  const viewMedia = render ?? scene?.media ?? (!scene ? data?.poster : null);
  const key = JSON.stringify([data?.plan ?? null, scene?.id]);
  const edit = edits[key];
  const source = formOf(scene);
  const form = {...source, ...edit?.changes};
  const conflicts = conflictingFields(edit, source);
  const unsaved = Boolean(edit);
  const pendingDrafts = data?.drafts.filter(item => item.sceneId === scene?.id) ?? [];
  const blockingDrafts = data?.drafts.filter(item => tab === '分镜' || Boolean(item.changes.narration)) ?? [];
  const draftNeedsRebase = Boolean(draft && data && draft.base !== data.tag);
  const isOldRender = Boolean(render && (data?.isCurrentPlan === false || data?.stale.length || (data?.review.next && !data.review.consumedAt)));
  const activeSection = data?.script.find(item => item.id === section);
  const matches = jumpOpen ? scenes.map((shot, index) => ({shot,index,chapter:sceneChapter(shot, data?.script)}))
    .filter(({shot,index,chapter}) => !shotQuery.trim() || [shot.label, shot.id, shot.description, String(index+1), chapter]
      .some(value => value.toLowerCase().includes(shotQuery.trim().toLowerCase()))).slice(0, 100) : [];

  const refresh = useCallback(async (plan?: string | null, choose?: string, passive = false) => {
    const stamp = passive ? epoch.current : ++epoch.current;
    const project = await request<Montage>(api + (plan ? '?plan=' + encodeURIComponent(plan) : ''));
    if (stamp !== epoch.current) return project;
    if (passive) {
      setData(current => {
        if (current?.tag !== project.tag) return current;
        return project;
      });
      if (currentTag.current && currentTag.current !== project.tag) setChangedOutside(true);
    } else {
      const shot = project.scenes.find(item => item.id === (choose || selected.current.scene)) ?? project.scenes[0];
      selected.current = {plan:project.plan,scene:shot?.id ?? ''};
      setData(project);
      setSceneId(shot?.id ?? '');
      setChangedOutside(false);
    }
    return project;
  }, [api]);
  useEffect(() => { currentTag.current = data?.tag ?? ''; }, [data?.tag]);

  useEffect(() => {
    const recovered = readStorage<Record<string,LocalEdit>>('sessionStorage',store,readLocal(store,{}));
    editsRef.current = recovered;
    setEdits(recovered);
    const query = new URLSearchParams(location.search);
    const resume = readLocal('openmontage.resume.'+id,{plan:null as string | null, scene:''});
    const plan = query.get('plan') ?? resume.plan;
    const shot = query.get('scene') ?? resume.scene;
    void refresh(plan, shot).catch(err => {
      if (plan && err instanceof RequestError && err.status === 404) {
        void refresh(null, shot).catch(retryError => setError(retryError.message));
      } else setError(err.message);
    });
    setJob(readLocal('openmontage.audition.'+id, null));
  }, [id, refresh, store]);

  useEffect(() => {
    if (!data) return;
    const remembered = {plan:data.plan,scene:sceneId};
    writeLocal('openmontage.resume.'+id, remembered);
    writeLocal('openmontage.last', {id:projectId, ...remembered});
    const params = new URLSearchParams(location.search);
    if (data.plan) params.set('plan', data.plan); else params.delete('plan');
    if (sceneId) params.set('scene', sceneId); else params.delete('scene');
    history.replaceState(history.state, '', location.pathname + (params.size ? '?'+params.toString() : ''));
  }, [data?.plan, data?.id, id, projectId, sceneId]);

  useEffect(() => {
    const button = strip.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]');
    if (!button || !strip.current) return;
    const parent = strip.current.getBoundingClientRect();
    const shot = button.getBoundingClientRect();
    if (shot.left < parent.left || shot.right > parent.right) {
      strip.current.scrollLeft += shot.left - parent.left;
    }
  }, [sceneId]);

  useEffect(() => {
    if (!storageError || !unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {event.preventDefault();event.returnValue='';};
    addEventListener('beforeunload',warn);
    return () => removeEventListener('beforeunload',warn);
  }, [storageError, unsaved]);

  useEffect(() => {
    if (!data?.tag) return;
    const events = new EventSource('/api/project/' + id + '/events');
    events.onmessage = event => {
      try {
        const update = JSON.parse(event.data);
        if (update.type === 'hello' || update.type === 'change') {
          void refresh(selected.current.plan, undefined, true).catch(() => {});
        }
      } catch { /* Ignore a malformed event and wait for the next message. */ }
    };
    return () => events.close();
  }, [data?.tag, id, refresh]);

  useEffect(() => {
    if (!job?.id || job.state !== 'running') return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        const result = await request<Audition>(api + '/auditions/' + job.id);
        if (cancelled) return;
        setPollError('');
        if (result.state === 'running') { timer = window.setTimeout(poll, 1400); return; }
        setJob(result);
        writeLocal('openmontage.audition.'+id, result);
        if (result.state === 'done') {
          if (result.audio) setVoicePath(result.audio);
          setNotice('新样音已生成，可以试听。');
          void refresh(selected.current.plan, undefined, true).catch(err => setError(err.message));
        }
      } catch {
        if (cancelled) return;
        setPollError('暂时无法读取样音进度，正在重连。');
        timer = window.setTimeout(poll, 3500);
      }
    };
    timer = window.setTimeout(poll, 1300);
    return () => {cancelled=true; window.clearTimeout(timer);};
  }, [api, id, job?.id, job?.state, refresh]);

  useEffect(() => {
    if (tab !== '旁白' || !voice?.path) return;
    let ignored = false;
    const path = voice.path;
    request<{sha256:string}>(api + '/audio?path=' + encodeURIComponent(path))
      .then(info => { if (!ignored) setSoundStamp({path, sha256:info.sha256}); })
      .catch(err => { if (!ignored) setError(err.message); });
    return () => { ignored = true; };
  }, [api, tab, voice?.path]);

  function persist(next?: LocalEdit) {
    const all = {...editsRef.current};
    if (next) all[key] = next; else delete all[key];
    editsRef.current = all;
    setEdits(all);
    const saved = readLocal<Record<string,LocalEdit>>(store,{});
    if (next) saved[key] = next;
    else if (JSON.stringify(saved[key]) === JSON.stringify(edits[key])) delete saved[key];
    writeStorage('sessionStorage', store, all);
    setStorageError(!writeLocal(store, saved));
  }

  function setField(field: Field, value: string) {
    persist(updateEdit(editsRef.current[key], source, field, value));
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (err) {
      if (err instanceof RequestError && err.status === 412) setChangedOutside(true);
      setError(err instanceof Error ? err.message : '操作失败');
    }
    finally { setBusy(false); }
  }

  function chooseShot(shotId: string, focus = false) {
    if (!scenes.some(shot => shot.id === shotId)) return;
    selected.current.scene = shotId;
    setSceneId(shotId);
    setTarget('');
    setRenderPath('');
    setError('');
    setJumpOpen(false);
    if (focus) requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus());
  }

  function selectShot(index: number, focus = false) {
    const shot = scenes[index];
    if (!shot || shot.id === scene?.id || busy) return;
    if (unsaved) {setTarget(shot.id);return;}
    chooseShot(shot.id, focus);
  }

  function openPanel(next: Tab, fromCanvas = false) {
    setTab(next);
    setMobileOpen(true);
    if (fromCanvas) requestAnimationFrame(() => {
      const focus = next === '分镜' ? document.getElementById('description') : document.getElementById('review-tab-'+tabs.indexOf(next));
      focus?.focus({preventScroll:true});
      if (matchMedia('(max-width: 760px)').matches) panel.current?.scrollIntoView({block:'start'});
    });
  }

  function saveDraft(destination?: string) {
    if (!data || !scene || !edit || conflicts.length || changedOutside) return;
    if (!form.description.trim() || (edit.changes.narration !== undefined && !form.narration.trim())) {
      setError('请填写画面描述或旁白。'); setTarget('');
      openPanel('分镜',true);
      return;
    }
    void run(async () => {
      const current = await request<Draft>(api + '/drafts', {
        sceneId:scene.id, plan:data.plan, description:form.description,
        notes:edit.changes.notes, narration:edit.changes.narration,
      }, data.tag);
      if (editsRef.current[key] === edit) persist(undefined);
      if (destination) chooseShot(destination);
      else setDraft(current);
      await refresh(data.plan, destination || scene.id);
      setNotice('草稿已保存，等待应用到制作版本。');
    });
  }

  function submit() {
    if (!draft || !data || !scene) return;
    if (draftNeedsRebase) {
      const changes = {...Object.fromEntries(Object.entries(draft.changes).map(([field, item]) => [field, item.after])), ...edit?.changes};
      persist({base:source, changes});
      setDraft(null);
      openPanel('分镜',true);
      setNotice('已将旧草稿填回。核对当前原文后可保存新草稿，并归档旧草稿。');
      return;
    }
    void run(async () => {
      const result = await request<Draft>(api + '/drafts/' + draft.id + '/apply', {}, data.tag);
      setDraft(null);
      setRenderPath('');
      await refresh(result.newPlan ?? data.plan, draft.sceneId);
      setNotice('修订已应用。通过当前分镜后可继续制作。');
    });
  }

  function archive() {
    if (!draft || !data) return;
    void run(async () => {
      await request(api + '/drafts/' + draft.id + '/archive', {}, data.tag);
      setDraft(null);
      await refresh(data.plan,scene?.id);
      setNotice('草稿已归档。');
    });
  }

  function approveStage() {
    if (!data || !pendingStage) return;
    void run(async () => {
      await request(api + '/approve/' + pendingStage, {plan:data.plan}, data.tag);
      await refresh(data.plan, scene?.id);
      setPendingStage(null);
      setNotice('审核已记录到当前版本。');
    });
  }

  function vote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !voice || soundStamp?.path !== voice.path) return;
    void run(async () => {
      await request(api + '/listening', {path:voice.path, sha256:soundStamp.sha256, note:sampleNote});
      setSampleNote('');
      await refresh(data.plan, scene?.id);
      setNotice('试听意见已记录。');
    });
  }

  const reload = () => void run(async () => {await refresh(data?.plan, scene?.id);});
  const editLabel = unsaved ? (storageError ? '浏览器无法恢复这次输入' : '修改暂存在本机浏览器') : pendingDrafts.length ? pendingDrafts.length + ' 条待应用草稿' : '';
  const headerTitle = data?.title || '审片台';

  return <div className="montage">
    <a className="montage-skip" href="#review-main">跳到审片区</a>
    <header className="montage-nav">
      <a className="montage-brand" href="/">OpenMontage<span> / 片场</span></a>
      <nav aria-label="主导航"><a href="/">项目库</a><a href={'/p/' + id}>制作看板</a><a aria-current="page" href={workbenchURL}>审片台</a></nav>
    </header>
    <main id="review-main" className="montage-main">
      {!data ? <div className="montage-loading"><h1>{error ? '无法打开审片台' : '正在打开项目'}</h1>
        <p role={error ? 'alert' : 'status'}>{error || '读取本机制作文件。'}</p>
        {error && <button className="quiet-button" onClick={reload}>重试</button>} <a href="/"><ArrowLeft size={15}/> 返回项目库</a></div> : <>
        <div className="montage-heading">
          <div className="montage-heading-copy"><h1 title={headerTitle}>{headerTitle}</h1>
            <p>{scene ? scenes.length + ' 镜 · ' : ''}{data.renders.length} 个成片{editLabel ? ' · '+editLabel : ''}</p></div>
          {data.plans.length > 0 && <label className="montage-version"><span>剪辑版本</span><select value={data.plan ?? ''} disabled={busy}
            onChange={event => { const next=event.target.value; setTarget(''); setRenderPath(''); void run(async () => {await refresh(next, scene?.id);}); }}>
            {data.plans.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>}
        </div>
        {(changedOutside || !data.isCurrentPlan) && <div className="montage-message" role="status">
          <span>{changedOutside ? '检测到项目更新。读取后仍可继续核对目前的输入。' : '正在浏览旧剪辑计划。'}</span>
          <button type="button" disabled={busy} onClick={changedOutside ? reload : () => {
            setRenderPath(''); void run(async () => {await refresh(null,scene?.id);});
          }}><RefreshCw size={15}/> {changedOutside ? '读取新版本' : '切回当前版本'}</button>
        </div>}
        <div className="montage-grid">
          <section className="montage-view" aria-label="画面与分镜">
            <div className="montage-screen">
              {viewMedia?.kind === 'video' ? <video key={viewMedia.url+(render?'':scene?.id)} controls playsInline preload="metadata"
                aria-label={render ? '成片播放' : scene?.label} poster={viewMedia.poster ?? undefined} src={viewMedia.url}
                onLoadedMetadata={event=>{
                  const offset=render ? 0 : scene?.sourceIn;
                  if (offset && offset<event.currentTarget.duration) event.currentTarget.currentTime=offset;
                }} />
                : <Poster key={viewMedia?.path || 'blank'} media={viewMedia ?? null} priority/>}
            </div>
            <div className="montage-caption">
              <div className="montage-caption-text"><Clapperboard size={17} aria-hidden="true"/>
                <span>{render ? (isOldRender ? '旧成片' : '已归档成片') : scene?.label ?? '项目预览'}</span>
                {!render && scene && <span className="time">{clock(scene.start)} → {clock(scene.end)}</span>}
              </div>
              {data.renders.length > 0 && <label className="montage-render">
                <span className="montage-visually-hidden">预览来源</span><select value={render?.path ?? ''}
                  onChange={event => setRenderPath(event.target.value)}>
                  {scene && <option value="">当前分镜</option>}
                  {data.renders.map(item => <option key={item.path} value={item.path}>{prettyFile(item.path)}</option>)}
                </select></label>}
            </div>
            {isOldRender && <p className="montage-review-note">所示成片早于当前修订。编辑和审批针对选定的剪辑版本。</p>}
            {scene && <section className="montage-sequence" aria-labelledby="sequence-heading">
              <div className="montage-sequence-heading"><h2 id="sequence-heading">分镜 <small>{idx+1}/{scenes.length}</small></h2>
                <div className="montage-sequence-controls">
                  <button type="button" className="icon-button" aria-label="上一镜" disabled={idx===0} onClick={() => selectShot(idx-1)}><ChevronLeft size={18}/></button>
                  <button type="button" className="icon-button" aria-label="下一镜" disabled={idx===scenes.length-1} onClick={() => selectShot(idx+1)}><ChevronRight size={18}/></button>
                  <button type="button" className="quiet-button" aria-expanded={jumpOpen} aria-controls="jump-scenes"
                    onClick={() => setJumpOpen(!jumpOpen)}>找镜头</button>
                  <button type="button" ref={editButton} className="quiet-button" onClick={() => openPanel('分镜',true)}><Pencil size={15}/> 改这一镜</button>
                </div>
              </div>
              {target && <div className="montage-switch" role="status">
                <span>本镜有未提交的修改。</span>
                <button type="button" className="solid-button" disabled={busy||conflicts.length>0||changedOutside} onClick={() => saveDraft(target)}>保存并切换</button>
                <button type="button" className="quiet-button" onClick={() => chooseShot(target)}>暂存本机并切换</button>
                <button type="button" className="quiet-button" onClick={() => setTarget('')}>留在当前镜头</button>
              </div>}
              {jumpOpen && <div id="jump-scenes" className="montage-jump">
                <label htmlFor="shot-search">按镜号、章节或画面搜索</label>
                <input id="shot-search" type="search" value={shotQuery} onChange={event=>setShotQuery(event.target.value)}/>
                <ul>{matches.map(({shot,index,chapter})=><li key={shot.id}><button type="button" onClick={() => selectShot(index)}>
                  {index+1}. {shot.label} <span>{chapter || clock(shot.start)}</span></button></li>)}</ul>
                {!matches.length && <p role="status">没有匹配的镜头。</p>}
              </div>}
              <ol ref={strip} className="montage-filmstrip" aria-label="分镜列表"
                onKeyDown={event => {
                  const targetIndex = {ArrowLeft:idx-1, ArrowRight:idx+1, Home:0, End:scenes.length-1}[event.key];
                  if (targetIndex === undefined) return;
                  event.preventDefault(); selectShot(targetIndex, true);
                }}>
                {scenes.map((shot, index) => <li key={shot.id}><button type="button" aria-pressed={idx===index}
                  tabIndex={idx===index ? 0 : -1} aria-label={shot.label + ' ' + clock(shot.start)} onClick={() => selectShot(index)} title={shot.description || shot.label}>
                  <span className="montage-thumb"><Poster key={shot.media?.path ?? shot.id} media={shot.media} label="待制作"/></span>
                  <span className="montage-thumb-caption"><strong>{String(index + 1).padStart(2,'0')}</strong><span>{clock(shot.start)}</span></span>
                </button></li>)}
              </ol>
            </section>}
            <div className="montage-mobile-actions">
              <button type="button" className="quiet-button" onClick={() => openPanel('脚本',true)}>审脚本</button>
              <button type="button" className="quiet-button" onClick={() => openPanel('旁白',true)}>试听旁白</button>
            </div>
          </section>
          <aside ref={panel} className="montage-inspector" aria-label="审片设置" data-mobile-open={mobileOpen}>
            <div className="montage-panel-tabs">
              <div className="montage-tabs" role="tablist" aria-label="审片内容">
              {tabs.map((item,index) => <button type="button" key={item} role="tab" id={'review-tab-'+index}
                aria-selected={tab===item} aria-controls="review-panel" tabIndex={tab===item ? 0 : -1}
                onKeyDown={event => {
                  const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length-1 :
                    offset ? (index+offset+tabs.length)%tabs.length : -1;
                  if (next < 0) return;
                  event.preventDefault(); openPanel(tabs[next]); document.getElementById('review-tab-'+next)?.focus();
                }} onClick={() => openPanel(item)}>{item}</button>)}
              </div>
              <button type="button" className="montage-close-panel icon-button" aria-label="关闭编辑面板"
                onClick={() => {setMobileOpen(false);editButton.current?.focus();}}> <X size={16}/> </button>
            </div>
            <div className="montage-panel" id="review-panel" role="tabpanel" aria-labelledby={'review-tab-'+tabs.indexOf(tab)}>
              {tab==='分镜' && (scene ? <>
                <div className="montage-panel-heading"><h2>{scene.label}</h2>
                  <span>{data.stale.includes('scene_plan') ? '待复审' : stageLabel[data.approval.scene_plan ?? ''] ?? ''}</span></div>
                {data.review.sceneId===scene.id && data.review.next && !data.review.consumedAt && <p className="montage-review-note">
                  {data.review.state==='adopted' ? '候选已采用，待更新合成。' : '修订已应用，待制作。'}</p>}
                {conflicts.length>0 && <div className="montage-review-note" role="status">原文与本机草稿有重叠修改。
                  <button type="button" className="quiet-button" onClick={() => setConfirmEdit(true)}>核对差异</button></div>}
                <form onSubmit={event => {event.preventDefault();saveDraft();}}>
                  <label htmlFor="description">画面描述</label>
                  <textarea id="description" required maxLength={6000} rows={4} placeholder="填写这一镜的画面修改说明" value={form.description}
                    onChange={event => setField('description',event.target.value)}/>
                  {data.kind==='storyboard' && <details className="montage-extra"><summary>旁白和画面备注</summary>
                    <label htmlFor="shot-notes">画面备注</label><textarea id="shot-notes" maxLength={6000} rows={2} value={form.notes} onChange={event=>setField('notes',event.target.value)}/>
                    <label htmlFor="shot-narration">旁白</label><textarea id="shot-narration" maxLength={12000} rows={3}
                      value={form.narration} readOnly={!scene.sectionId} onChange={event=>setField('narration',event.target.value)}/>
                    {!scene.sectionId && <p>此镜未绑定可单独编辑的旁白段落。</p>}
                  </details>}
                  <div className="montage-form-actions montage-save-bar">
                    {unsaved && <button type="button" className="quiet-button" disabled={busy} onClick={() => {persist(undefined);setError('');}}>还原</button>}
                    <button type="submit" className="solid-button" disabled={!unsaved||busy||conflicts.length>0||changedOutside}>保存草稿</button>
                  </div>
                </form>
                {data.drafts.length>0 && <details className="montage-extra" open={pendingDrafts.length>0 || undefined}>
                  <summary>待应用草稿（{data.drafts.length}）</summary>
                  <ul className="montage-drafts">{data.drafts.map(item => <li key={item.id}>
                    <button type="button" className="line-button" onClick={() => {
                      if (item.sceneId!==scene.id) chooseShot(item.sceneId);
                      setDraft(item);
                    }}>{scenes.find(shot=>shot.id===item.sceneId)?.label ?? item.sceneId} · {item.base===data.tag ? '待应用' : '基于旧版'}
                      <ArrowUpRight size={15}/><span>{item.changes.description?.after || item.changes.narration?.after || item.changes.notes?.after}</span>
                    </button></li>)}</ul>
                </details>}
                {data.approval.scene_plan && <>
                  <button type="button" className="line-button" disabled={unsaved||busy||changedOutside||blockingDrafts.length>0||data.approval.scene_plan==='completed'&&!data.stale.includes('scene_plan')}
                    onClick={() => setPendingStage('scene_plan')}><Check size={16}/> 通过当前分镜版本</button>
                  {blockingDrafts.length>0 && <p>先应用或归档待处理草稿。</p>}
                </>}
                <Generation key={key} api={api} plan={data.plan} tag={data.tag} scene={scene}
                  canGenerate={data.isCurrentPlan&&data.approval.scene_plan==='completed'&&!data.stale.includes('scene_plan')&&!unsaved&&!changedOutside&&pendingDrafts.length===0}
                  onAdopted={(adopted:AdoptedShot) => {
                    setRenderPath(''); void run(async () => {
                      await refresh(adopted.adoptedPlan ?? data.plan,scene.id);
                      setNotice('候选已进入当前制作版本。可在制作看板继续检查素材与合成。');
                    });
                  }}/>
              </> : <><h2>项目预览</h2><p>{data.renders.length ? '可在播放器切换归档成片。' : '此项目暂无分镜或成片。'}</p></>)}
              {tab==='脚本' && <>
                <div className="montage-panel-heading"><h2>脚本大纲</h2><span>{stageLabel[data.approval.script ?? ''] ?? ''}</span></div>
                {data.script.length>0 ? <>
                  <label htmlFor="script-section">段落定位</label>
                  <select id="script-section" value={section} onChange={event=>setSection(event.target.value)}>
                    <option value="">查看完整脚本</option>
                    {data.script.map((item,index)=><option key={item.id} value={item.id}>第 {index+1} 段 · {clock(item.start_seconds)} {item.text.slice(0,18)}</option>)}
                  </select>
                  <ol className="montage-script" tabIndex={0} aria-label="脚本段落">{(activeSection ? [activeSection] : data.script).map(item => <li key={item.id}>
                    <span>{clock(item.start_seconds)}</span><p>{item.text}</p></li>)}</ol>
                  <form onSubmit={event=>{event.preventDefault();void run(async()=>{
                    await request(api+'/script-notes',{plan:data.plan,section:section||null,note:sectionNote},data.tag);
                    setSectionNote(''); await refresh(data.plan,scene?.id);setNotice('脚本审阅意见已记录。');
                  });}}>
                    <label htmlFor="script-note">审阅意见</label>
                    <textarea id="script-note" rows={2} required maxLength={2000} value={sectionNote} onChange={event=>setSectionNote(event.target.value)}/>
                    <div className="montage-form-actions"><button type="submit" className="solid-button" disabled={busy||changedOutside}>记录意见</button></div>
                  </form>
                  {data.scriptNotes.filter(item=>item.plan===data.plan&&(!section||item.section===section)).map(item=><p className="montage-review-note" key={item.id}>{item.note}</p>)}
                </> : <p>此项目暂无可审阅的脚本。</p>}
                {data.approval.script && <button type="button" className="line-button"
                  disabled={busy||changedOutside||blockingDrafts.length>0||data.approval.script==='completed'}
                  onClick={() => setPendingStage('script')}><Check size={16}/> 通过当前脚本版本</button>}
              </>}
              {tab==='旁白' && <>
                <div className="montage-panel-heading"><h2>旁白试听</h2></div>
                {voice ? <>
                  <label htmlFor="sample">A · 试听文件</label><select id="sample" value={voice.path} onChange={event=>{setVoicePath(event.target.value);setSampleNote('');}}>
                    {audioCategories.map(group => {
                      const options=data.audio.filter(item=>item.category===group.id);
                      return options.length>0 && <optgroup key={group.id} label={group.label}>{options.map(item=><option key={item.path} value={item.path}>{item.label}</option>)}</optgroup>;
                    })}</select>
                  {(voice.voice || data.voice) && <p>{voice.voice || data.voice}{data.speechModel ? ' · '+data.speechModel : ''}</p>}
                  <audio ref={activeAudio} key={voice.path} controls preload="none" src={voice.url} aria-label="播放旁白 A" onPlay={()=>comparisonAudio.current?.pause()}/>
                  {data.audio.length>1 && <details className="montage-extra"><summary>A/B 对比</summary>
                    <label htmlFor="compare-audio">B · 对照文件</label>
                    <select id="compare-audio" value={compare?.path ?? ''} onChange={event=>setComparePath(event.target.value)}>
                      <option value="">选择文件</option>{data.audio.filter(item=>item.path!==voice.path).map(item=><option key={item.path} value={item.path}>{item.label}</option>)}
                    </select>
                    {compare && <audio ref={comparisonAudio} key={compare.path} controls preload="none" src={compare.url} aria-label="播放旁白 B" onPlay={()=>activeAudio.current?.pause()}/>}
                  </details>}
                  {voice.listening?.length ? <details className="montage-extra"><summary>试听记录（{voice.listening.length}）</summary>
                    <ul className="montage-drafts">{voice.listening.map((item,index)=><li key={index}><p>{item.notes}</p></li>)}</ul>
                  </details> : null}
                  <form onSubmit={vote}><label htmlFor="listening-note">试听意见</label>
                    <input id="listening-note" required maxLength={1000} value={sampleNote} onChange={event=>setSampleNote(event.target.value)}/>
                    <div className="montage-form-actions"><button type="submit" className="solid-button" disabled={busy||soundStamp?.path!==voice.path}>记录试听</button></div></form>
                </> : <p>此项目暂无试听文件。</p>}
                {data.audition && <details className="montage-extra"><summary>生成新样音</summary>
                  <form onSubmit={event=>{
                    event.preventDefault();
                    void run(async()=>{
                      const result=await request<Audition>(api+'/auditions',{text:testLine,direction});
                      setJob(result); writeLocal('openmontage.audition.'+id,result);
                      if (result.state==='done') { if (result.audio) setVoicePath(result.audio); await refresh(data.plan,scene?.id,true); }
                    });
                  }}>
                    <label htmlFor="audition-text">试听台词</label><textarea id="audition-text" required maxLength={360} rows={3}
                      value={testLine} onChange={event=>setTestLine(event.target.value)}/>
                    <label htmlFor="audition-direction">语气要求</label><input id="audition-direction" maxLength={560}
                      value={direction} onChange={event=>setDirection(event.target.value)}/>
                    <div className="montage-form-actions"><button type="submit" className="solid-button" disabled={busy||job?.state==='running'}>生成样音</button></div>
                  </form>
                </details>}
                {job && <p role="status">{pollError || (job.state==='running' ? '样音正在生成…' : job.state==='done' ? '样音已生成' : job.detail || '样音生成失败')}</p>}
              </>}
              <div className="montage-status" aria-live="polite">{notice && <p>{notice}</p>}{error && <p className="montage-error" role="alert">{error}</p>}</div>
            </div>
          </aside>
        </div>
      </>}
    </main>
    {draft && <Confirm title={draftNeedsRebase ? '核对旧版草稿' : '应用单镜修改'}
      action={draftNeedsRebase ? '将修改填回当前版本' : '应用到 OpenMontage'} onAction={submit} busy={busy} onClose={()=>setDraft(null)}
      extra={<button className="quiet-button" disabled={busy} onClick={archive}>归档草稿</button>}>
      {Object.entries(draft.changes).map(([field, change]) => <div className="montage-diff" key={field}>
        <h3>{editFields[field as Field]}</h3><p><span>原稿</span>{change.before || '空白'}</p>
        {draftNeedsRebase && <p><span>当前</span>{source[field as Field] || '空白'}</p>}
        <p><span>改稿</span>{change.after || '空白'}</p>
      </div>)}
      <p>{draftNeedsRebase ? '填回后可继续编辑。旧草稿仍可归档。' : '涉及 '+draft.affectedScenes.length+' 镜。应用后可在制作看板查看待更新阶段。'}</p>
      {error && <p role="alert" className="montage-error">{error}</p>}
    </Confirm>}
    {confirmEdit && <Confirm title="核对本机修改" action="保留我的输入" busy={busy} onClose={()=>setConfirmEdit(false)}
      onAction={()=>{persist({base:source,changes:edit?.changes??{}});setConfirmEdit(false);}}>
      {conflicts.map(field=><div className="montage-diff" key={field}><h3>{editFields[field]}</h3>
        <p><span>当前</span>{source[field] || '空白'}</p><p><span>本机</span>{form[field] || '空白'}</p></div>)}
    </Confirm>}
    {pendingStage && <Confirm title={pendingStage==='script' ? '通过当前脚本' : '通过当前分镜'}
      action="确认通过" onAction={approveStage} busy={busy} onClose={()=>setPendingStage(null)}>
      <p>审核将关联当前项目文件及剪辑版本。</p>
      {error && <p className="montage-error" role="alert">{error}</p>}
    </Confirm>}
  </div>;
}

function sceneChapter(shot: Shot, script?: ScriptSection[]) {
  if (!script?.length) return '';
  const position = shot.sectionId ? script.findIndex(section=>section.id===shot.sectionId) :
    script.reduce((latest,item,index)=>item.start_seconds!=null && item.start_seconds<=(shot.start??0) ? index : latest,-1);
  return position<0 ? '' : '第 '+(position+1)+' 段';
}
