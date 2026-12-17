import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { explain, remote, WorkspaceError } from './remote';
import { useStudio, type Manuscript, type Project } from './store';
import { Icon, note, secondary, surface } from './ui';

export function ProjectDownload({ project, writings }: { project: Project; writings: Manuscript[] }) {
  const { user, connected } = useStudio();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const saved = writings.filter(w => w.savedAt && !w.sample);

  async function download() {
    if (active.current || !saved.length) return;
    const controller = new AbortController();
    const signal = controller.signal;
    active.current = controller;
    setBusy(true); setError(''); setMessage('');
    try {
      let source = project;
      let episodes = saved;
      let penName = user?.penName ?? '';
      if (user && connected) {
        const [latest, identity] = await Promise.all([remote.workspace(user.id, signal), remote.profile()]);
        if (identity.user?.id !== user.id) throw new WorkspaceError('account');
        const ownerProject = latest.projects.find(p => p.id === project.id);
        if (!ownerProject) throw new WorkspaceError('missing');
        source = ownerProject;
        episodes = latest.manuscripts.filter(w => w.projectId === source.id && w.savedAt);
        penName = identity.user.penName ?? '';
      }
      if (!episodes.length) { setMessage('내려받을 저장본이 없어요. 먼저 글을 저장해 주세요.'); return; }
      if (episodes.reduce((total, w) => total + w.body.length, 0) > 20000000) {
        setError('전체 원고가 너무 커서 브라우저에서 한 번에 문서로 만들 수 없어요.'); return;
      }
      const { projectDocumentZip } = await import('./project-documents');
      const { blob, name } = await projectDocumentZip(source, episodes, penName, signal);
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = name;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage(`원고 ${episodes.length.toLocaleString('ko-KR')}편의 ZIP 다운로드를 시작했어요.`);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof WorkspaceError ? explain(e) : '문서를 만들지 못했어요. 다시 시도해 주세요.');
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return <section className={`${surface} mb-5 flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5`} aria-labelledby="project-download-heading">
    <div className="min-w-0 flex-1 basis-56">
      <h2 id="project-download-heading" className="text-sm font-semibold">원고 내려받기</h2>
      <p className={`mt-1 ${note}`}>저장한 글을 한 편씩 Word 문서(.docx)로 만들어 ZIP 하나로 받아요. 임시 원고는 포함하지 않아요.</p>
      {user && <p className={`mt-1 ${note}`}>{user.penName ? <><span className="[overflow-wrap:anywhere]">파일 이름에 넣을 필명: {user.penName}</span> · <Link className="font-semibold underline" to="/settings#pen-name">변경</Link></> : <>필명 없이 내려받아요. <Link className="font-semibold underline" to="/settings#pen-name">필명 설정</Link></>}</p>}
      {user && !connected && <p className={note}>오프라인에서는 이 기기에 남아 있는 마지막 저장본을 사용해요.</p>}
      {!saved.length && <p className={`mt-1 ${note}`}>내려받으려면 프로젝트에 글을 먼저 저장해 주세요.</p>}
      {message && <p className={`mt-1 ${note}`} role="status">{message}</p>}
      {error && <p className="mt-1 text-sm text-[#8a3428]" role="alert">{error}</p>}
    </div>
    <button type="button" disabled={busy || !saved.length} className={secondary} onClick={() => void download()}><Icon name="file" size={16} /> {busy ? '문서 만드는 중…' : '회차별 DOCX 내려받기'}</button>
  </section>;
}
