'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { studioPath } from '@/lib/studio-path';
import type { ProjectSummary, ProjectType } from '@/types';
import './creation.css';

const modes = [
  {id:'image', title:'图片轮播', body:'生成逐镜画面，配合旁白与字幕导出视频。'},
  {id:'html', title:'HTML 动画', body:'为各镜生成网页动画，适合科技讲解和动态可视化。'},
] as const;

export default function HomePage() {
  const router = useRouter();
  const integrated = Boolean(process.env.NEXT_PUBLIC_STUDIO_BASE);
  const [projects,setProjects] = useState<ProjectSummary[] | null>(null);
  const [mode,setMode] = useState<ProjectType>('image');
  const [title,setTitle] = useState('');
  const [busy,setBusy] = useState(false);
  const [readError,setReadError] = useState('');
  const [error,setError] = useState('');

  useEffect(()=>{
    const abort=new AbortController();
    fetch(studioPath('/api/projects'),{signal:abort.signal,cache:'no-store'})
      .then(async response=>{if (!response.ok) throw new Error();setProjects(await response.json());})
      .catch(()=>{if (!abort.signal.aborted) setReadError('暂时无法读取独立创作项目。');});
    return ()=>abort.abort();
  },[]);

  async function create(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError('');
    try {
      const response=await fetch(studioPath('/api/projects'),{
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({type:mode,title:title.trim()||undefined}),
      });
      const project=await response.json();
      if (!response.ok) throw new Error(project.error || '创建失败。');
      router.push('/projects/'+project.uuid);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败。');setBusy(false);
    }
  }

  return <div className="creation">
    <header className="creation-nav">
      <a className="creation-brand" href={integrated?'/':undefined}>OpenMontage <span>/ 片场</span></a>
      {integrated && <nav aria-label="主导航"><a href="/">项目库</a><a href="/?view=series">系列</a>
        <Link href="/" aria-current="page">独立创作</Link></nav>}
    </header>
    <main className="creation-main">
      <h1>独立创作</h1>
      <div className="creation-grid">
        <section aria-labelledby="create-project">
          <h2 id="create-project">新建视频</h2>
          <form onSubmit={create}>
            <label htmlFor="creation-title">片名</label>
            <input id="creation-title" value={title} maxLength={120} onChange={event=>setTitle(event.target.value)} placeholder="可以稍后填写"/>
            <fieldset><legend>制作方式</legend>
              {modes.map(item=><label key={item.id} className="creation-mode">
                <input type="radio" name="mode" value={item.id} checked={mode===item.id} onChange={()=>setMode(item.id)}/>
                <span><strong>{item.title}</strong><small>{item.body}</small></span>
              </label>)}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="creation-primary" disabled={busy}>{busy?'正在创建…':'创建项目'}</button>
          </form>
        </section>
        <section aria-labelledby="recent-projects">
          <h2 id="recent-projects">已有项目</h2>
          {readError ? <p role="alert">{readError}</p> : !projects ? <p role="status">正在读取项目…</p> :
            projects.length===0 ? <p>创建第一个项目后，它会显示在这里。</p> :
              <ul className="creation-projects">{projects.map(project=><li key={project.uuid}>
                <Link href={'/projects/'+project.uuid}><span><strong>{project.title}</strong>
                  <small>{project.type==='image'?'图片轮播':'HTML 动画'} · {project.hasOutline?'已有大纲':'待写大纲'}</small>
                </span><ArrowUpRight aria-hidden="true" size={17}/></Link>
              </li>)}</ul>}
        </section>
      </div>
    </main>
  </div>;
}
