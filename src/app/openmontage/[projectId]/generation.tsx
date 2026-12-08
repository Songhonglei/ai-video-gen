'use client';

import { useEffect, useState } from 'react';
import { request } from './requests';

export type AdoptedShot = {adoptedPlan?: string};
type Job = AdoptedShot & {
  id: string; model: string; state: string; error?: string; preview?: {url:string; poster?:string};
  attempts: number; queuePosition?: number; actualSeconds?:number; adoptedAt?:string; takeReviewed?:string;
  settings?: {mode:string; resolution:string; aspect:string; duration:number};
};

const names: Record<string,string> = {planned:'待提交', submitting:'正在提交', submitted:'已提交',
  queued:'排队中', running:'生成中', completed:'正在收取候选', collected:'候选待采用',
  unknown:'等待 ComfyUI 确认', not_submitted:'提交失败', failed:'生成失败', submission_unknown:'提交结果待核对'};
type Prompt = {text:string; source:string; mode?:string; resolution?:string; aspect?:string};

const terminal = new Set(['failed', 'collected', 'not_submitted', 'submission_unknown', 'planned']);

export function Generation({api, plan, tag, scene, canGenerate, onAdopted}: {
  api:string; plan:string|null; tag:string; scene:{id:string; start:number|null; end:number|null};
  canGenerate:boolean; onAdopted:(job:AdoptedShot)=>void;
}) {
  const url = api+'/shot-jobs';
  const seconds = Math.max(0,(scene.end??0)-(scene.start??0));
  const [duration,setDuration] = useState(Math.min(15,Math.max(1,Math.ceil(seconds*24/17)*17/24)).toFixed(2));
  const [prompt,setPrompt] = useState('');
  const [promptSource,setPromptSource] = useState('');
  const [mode,setMode] = useState('');
  const [resolution,setResolution] = useState('544P');
  const [aspect,setAspect] = useState('16:9');
  const [jobs,setJobs] = useState<Job[]>([]);
  const [health,setHealth] = useState<{available:boolean;detail:string}>();
  const [active,setActive] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [pollError,setPollError] = useState('');
  const ongoing = jobs.find(job=>!terminal.has(job.state) && !job.adoptedAt);
  const ongoingId = ongoing?.id;

  function received(update:Job) {
    setJobs(previous=>[update,...previous.filter(job=>job.id!==update.id)]);
  }

  useEffect(()=>{
    let mounted = true;
    const query = new URLSearchParams({scene:scene.id,...(plan ? {plan} : {})});
    request<{jobs:Job[]; prompt:Prompt}>(url+'?'+query).then(response=>{
      if (!mounted) return;
      setJobs(response.jobs);
      setPrompt(response.prompt.text);
      setPromptSource(response.prompt.source);
      if (['base','turbo'].includes(response.prompt.mode ?? '')) setMode(response.prompt.mode ?? '');
      if (['544P','768P'].includes(response.prompt.resolution ?? '')) setResolution(response.prompt.resolution ?? '544P');
      if (['16:9','9:16','1:1'].includes(response.prompt.aspect ?? '')) setAspect(response.prompt.aspect ?? '16:9');
    }).catch(()=>{if (mounted) setError('暂时无法读取镜头任务。');});
    return ()=>{mounted=false;};
  },[url,plan,scene.id]);

  useEffect(()=>{
    if (!active) return;
    let mounted = true;
    request<{available:boolean; detail:string}>('/api/openmontage/generation')
      .then(status=>{if (mounted) setHealth(status);})
      .catch(()=>{if (mounted) setHealth({available:false,detail:'暂时无法检查本地服务'});});
    return ()=>{mounted=false;};
  },[active]);

  useEffect(()=>{
    if (!ongoingId) return;
    let mounted = true;
    let timer: number;
    const poll = async () => {
      try {
        const next = await request<Job>(url+'/'+ongoingId);
        if (!mounted) return;
        received(next);
        setPollError('');
        if (!terminal.has(next.state) && !next.adoptedAt) timer=window.setTimeout(poll,2500);
      } catch {
        if (mounted) {
          setPollError('任务仍在本地，正在重试读取进度。');
          timer=window.setTimeout(poll,5000);
        }
      }
    };
    timer=window.setTimeout(poll,1000);
    return ()=>{mounted=false;window.clearTimeout(timer);};
  },[url,ongoingId]);

  async function action(path:string, data:unknown, adopted=false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<Job>(path,data,tag);
      received(result);
      if (adopted) onAdopted(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '任务操作失败');
    } finally {setBusy(false);}
  }

  return <details className="montage-extra montage-generation" onToggle={event=>setActive(event.currentTarget.open)}>
    <summary>生成这一镜{ongoing ? ' · '+(names[ongoing.state] || ongoing.state) : ''}</summary>
    <p className="montage-model">MiniMax-H3 Metal · 本机 ComfyUI</p>
    <p role="status">{health?.detail || '正在检查本机生成服务…'}</p>
    {!canGenerate && <p>请先处理草稿并通过当前分镜版本。</p>}
    <form onSubmit={event=>{
      event.preventDefault();
      void action(url,{plan,sceneId:scene.id,mode,duration:Number(duration),resolution,aspect,prompt});
    }}>
      <label htmlFor="generation-prompt">生成提示词{promptSource ? ' · '+promptSource : ''}</label>
      <textarea id="generation-prompt" rows={4} maxLength={12000} required value={prompt} onChange={event=>setPrompt(event.target.value)}/>
      <div className="montage-generation-fields">
        <label>生成模式<select required value={mode} onChange={event=>setMode(event.target.value)}>
          <option value="">选择模式</option><option value="base">Base · 8 步</option><option value="turbo">Turbo · 6 步</option>
        </select></label>
        <label>时长（秒）<input type="number" required min=".25" max="15" step="any" value={duration}
          onChange={event=>setDuration(event.target.value)}/></label>
        <label>分辨率<select value={resolution} onChange={event=>setResolution(event.target.value)}>
          <option>544P</option><option>768P</option></select></label>
        <label>比例<select value={aspect} onChange={event=>setAspect(event.target.value)}>
          <option>16:9</option><option>9:16</option><option>1:1</option></select></label>
      </div>
      <p>原生有声，混音沿用项目原有流程。</p>
      {seconds>15 && <p>当前镜头超过模型单次时长，可生成候选，采用前需回制作流程处理时长。</p>}
      <div className="montage-form-actions"><button type="submit" className="solid-button"
        disabled={!canGenerate||!health?.available||!mode||!prompt.trim()||busy||!!ongoing}>加入生成队列</button></div>
    </form>
    {pollError && <p role="status">{pollError}</p>}{error && <p role="alert" className="montage-error">{error}</p>}
    {jobs.length>0 && <ul className="montage-jobs">{jobs.map(job=><li key={job.id}>
      <p role="status"><strong>{job.adoptedAt?'已采用':job.takeReviewed==='stale'?'候选文件已变更':names[job.state] || job.state}</strong>
        {job.queuePosition!=null && job.state==='queued' ? ' · 队列第 '+job.queuePosition+' 位' : ''}
        {job.actualSeconds!=null ? ' · '+job.actualSeconds.toFixed(2)+' 秒' : ''}
        {job.settings ? ' · '+job.settings.mode+' / '+job.settings.resolution : ''}</p>
      {job.error && <p className="montage-error">{job.error}</p>}
      {job.state==='submission_unknown' && <p>请在 ComfyUI 确认历史记录后再继续，避免重复生成。</p>}
      {job.preview && <video key={job.preview.url} controls playsInline preload="metadata" aria-label="播放候选镜头"
        src={job.preview.url} poster={job.preview.poster}/>}
      {job.preview && !job.adoptedAt && job.takeReviewed!=='stale' &&
        <button type="button" className="line-button" disabled={busy||!canGenerate}
          onClick={()=>void action(url+'/'+job.id+'/adopt',{},true)}>采用候选</button>}
      {['failed','not_submitted','planned'].includes(job.state) &&
        <button type="button" className="line-button" disabled={busy||!canGenerate||!health?.available}
          onClick={()=>void action(url+'/'+job.id+'/retry',{})}>重试这一镜</button>}
    </li>)}</ul>}
  </details>;
}
