import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatSaved, useStudio, type Manuscript, type Project } from '../studio/store';
import { explain } from '../studio/remote';
import { action, Empty, field, Icon, note, Page, secondary, surface } from '../studio/ui';
import { ProjectDownload } from '../studio/ProjectDownload';
import { ProjectStoryboard } from '../studio/Storyboard';
import { removeLocalStoryboard } from '../studio/note-storage';
import { MoveWriting, OrderHint, useWritingOrder, WritingOrderPicker } from '../studio/writing-order';

export function WritingRows({ items, actions }: { items: Manuscript[]; actions?: (item: Manuscript, index: number) => ReactNode }) {
  const { data } = useStudio();
  return <div className={`${surface} divide-y divide-[#e9e4d7]`}>{items.length ? items.map((item, index) => <div key={item.id} className="flex min-w-0 items-center"> <Link className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-4 py-4 hover:bg-[#f8f5ec] sm:px-5" to={`/writing/${item.id}`}><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#f0ecdf] text-[#66654e]"><Icon name="file" /></span><span className="min-w-0 flex-1"><strong className="block truncate text-[15px]">{item.title}</strong><span className="block truncate text-xs text-[#676451]">{!item.savedAt && <span className="sm:hidden">예시 · </span>}{data.projects.find(p => p.id === item.projectId)?.title ?? '프로젝트 없음'}</span></span><span className="hidden shrink-0 text-xs text-[#676451] sm:inline">{formatSaved(item.savedAt)}</span><span className="text-[#676451]"><Icon name="chevron" size={15} /></span></Link>{actions && <div className="pr-2 sm:pr-4">{actions(item, index)}</div>}</div>) : <Empty>이 목록에 표시할 글이 없어요.</Empty>}</div>;
}

function OrderedWritingRows({ items }: { items: Manuscript[] }) {
  const { rows, manual, message, move } = useWritingOrder(items);
  return <>{manual && <OrderHint message={message} />}<WritingRows items={rows} actions={manual ? (w, index) => <MoveWriting title={w.title} index={index} count={rows.length} move={offset => move(index, offset)} /> : undefined} /></>;
}

export function WritingList() {
  const { data } = useStudio();
  const [params, setParams] = useSearchParams();
  const scope = params.get('project') ?? '';
  const [search, setSearch] = useState('');
  const needle = search.trim().toLocaleLowerCase('ko');
  const rows = data.manuscripts.filter(w => (!scope || (scope === 'unfiled' ? !w.projectId : w.projectId === scope)) && (!needle || w.title.toLocaleLowerCase('ko').includes(needle)));
  return <Page title="전체 글" intro="저장한 글을 찾고, 다시 열어 이어 쓰세요."><div className="mb-4 flex flex-wrap items-end gap-3">
    <label className="grid min-w-40 flex-1 gap-1 text-xs font-semibold text-[#575448] sm:max-w-xs">글 제목 검색<input type="search" autoComplete="off" className={field} placeholder="제목으로 검색…" value={search} onChange={e => setSearch(e.target.value)} /></label>
    <label className="grid min-w-0 max-w-full gap-1 text-xs font-semibold text-[#575448]">프로젝트 필터<select className={`${field} max-w-52`} value={scope} onChange={e => {
      const next = new URLSearchParams(params);
      if (e.target.value) next.set('project', e.target.value); else next.delete('project');
      setParams(next, { preventScrollReset: true });
    }}><option value="">모든 프로젝트</option><option value="unfiled">프로젝트 없음</option>{data.projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
    <WritingOrderPicker />
  </div><OrderedWritingRows items={rows} /></Page>;
}

const projectOrders = [['recent', '최근 만든 순'], ['oldest', '오래된 순'], ['title', '이름 가나다순'], ['title-desc', '이름 역순 (ㅎ→ㄱ)']] as const;
const projectNames = new Intl.Collator('ko-KR', { numeric: true });
const projectBadge = 'grid size-11 shrink-0 place-items-center rounded-lg bg-[#e9eadc] text-[#555e42]';

function ProjectLink({ project, count, variant, projectsSearch }: { project: Project; count: number; variant: 'cards' | 'list'; projectsSearch: string }) {
  const details = `${project.sample ? '예시 프로젝트 · ' : ''}글 ${count.toLocaleString('ko-KR')}편`;
  const target = `/projects/${encodeURIComponent(project.id)}`;
  const state = { projectsSearch };
  if (variant === 'list') return <Link to={target} state={state} className="flex min-w-0 items-center gap-3 rounded-lg px-4 py-3.5 hover:bg-[#f8f5ec] sm:px-5">
    <span className={projectBadge}><Icon name="book" /></span>
    <span className="min-w-0 flex-1"><strong className="block truncate text-[15px]">{project.title}</strong><span className="block truncate text-xs text-[#676451]">{project.description || '설명이 없어요.'}</span><span className="mt-1 block text-xs text-[#676451] sm:hidden">{details}</span></span>
    <span className="hidden shrink-0 text-xs text-[#676451] sm:block">{details}</span><Icon name="chevron" size={15} />
  </Link>;
  return <Link to={target} state={state} className={`${surface} flex h-full min-w-0 flex-col items-start p-5 hover:bg-[#f8f5ec]`}>
    <span className={projectBadge}><Icon name="book" /></span><strong className="mt-3 max-w-full text-lg [overflow-wrap:anywhere]">{project.title}</strong><p className={`mb-4 mt-1 [overflow-wrap:anywhere] ${note}`}>{project.description || '설명이 없어요.'}</p>
    <span className="mt-auto flex w-full items-center justify-between gap-2 border-t border-[#e9e4d7] pt-3 text-xs text-[#676451]"><span>{details}</span><Icon name="arrow" size={16} /></span>
  </Link>;
}

export function ProjectsPage() {
  const { data, loading } = useStudio();
  const { search } = useLocation();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const order = projectOrders.find(([value]) => params.get('sort') === value)?.[0] ?? 'recent';
  const view = params.get('view') === 'list' ? 'list' : 'cards';
  const counts = new Map<string, number>();
  for (const writing of data.manuscripts) counts.set(writing.projectId, (counts.get(writing.projectId) ?? 0) + 1);
  // Saved projects arrive in creation order and local projects are appended in that same order.
  const real = data.projects.filter(p => !p.sample);
  const examples = data.projects.filter(p => p.sample);
  const projects = order === 'title' || order === 'title-desc' ? [...data.projects].sort((a, b) => (order === 'title' ? 1 : -1) * projectNames.compare(a.title, b.title)) : [...(order === 'recent' ? real.reverse() : real), ...examples];

  function setOption(key: 'sort' | 'view', value: string) {
    const next = new URLSearchParams(params);
    if (value === 'recent' || value === 'cards') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true, preventScrollReset: true });
  }

  return <Page title="내 프로젝트" intro="이야기마다 원고, 등장인물, 줄거리를 따로 모아 두세요." tools={<div className="flex flex-wrap items-end gap-3">
    <label className="grid gap-1 text-xs font-semibold text-[#575448]">프로젝트 정렬<select className={`${field} !min-h-[50px] !text-sm`} name="projectSort" value={order} onChange={e => setOption('sort', e.target.value)}>{projectOrders.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <div className="grid gap-1 text-xs font-semibold text-[#575448]"><span id="project-view-label">보기 방식</span><div className="flex gap-0.5 rounded-lg border border-[#ded8ca] bg-[#f1eee3] p-0.5" role="group" aria-labelledby="project-view-label">
      {([['cards', '상자형', 'panel'], ['list', '목록형', 'lines']] as const).map(([value, label, icon]) => <button key={value} type="button" className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold ${view === value ? 'bg-[#475239] text-white' : 'text-[#505941] hover:bg-[#e5e7d8]'}`} aria-pressed={view === value} onClick={() => setOption('view', value)}><Icon name={icon} size={15} />{label}</button>)}
    </div></div>
  </div>}>
    <div id="new-project-form" hidden={!creating}>{creating && <ProjectForm close={() => { setCreating(false); createButton.current?.focus(); }} />}</div>
    <ul aria-label="프로젝트 목록" className={view === 'cards' ? 'grid gap-4 sm:grid-cols-2' : `${surface} divide-y divide-[#e9e4d7]`}>
      <li className="min-w-0"><button ref={createButton} type="button" aria-expanded={creating} aria-controls="new-project-form" aria-label="새 프로젝트 만들기" onClick={() => setCreating(!creating)} className={view === 'cards' ? `${surface} flex h-full min-h-40 w-full flex-col items-start p-5 text-left hover:bg-[#f8f5ec]` : 'flex w-full items-center gap-3 rounded-lg px-4 py-3.5 text-left hover:bg-[#f8f5ec] sm:px-5'}>
        <span className={projectBadge}><Icon name="plus" /></span><span className={view === 'cards' ? 'mt-3' : 'min-w-0 flex-1'}><strong className={view === 'cards' ? 'block text-lg' : 'block text-[15px]'}>새 프로젝트 만들기</strong><span className={`mt-1 block ${note}`}>새 이야기를 담을 공간을 열어요.</span></span>{view === 'list' && <Icon name="chevron" size={15} />}
      </button></li>
      {projects.map(project => <li key={project.id} className="min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_5rem]"><ProjectLink project={project} count={counts.get(project.id) ?? 0} variant={view} projectsSearch={search} /></li>)}
    </ul>
    {!loading && !projects.length && <p className={`mt-4 ${note}`}>아직 만든 프로젝트가 없어요.</p>}
  </Page>;
}

function ProjectForm({ project, close }: { project?: Project; close: () => void }) {
  const { update, busy } = useStudio();
  const navigate = useNavigate();
  const { search } = useLocation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [title, setTitle] = useState(project?.title ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  useEffect(() => { if (!project) heading.current?.focus(); }, [project]);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const entry = { ...project, id: project?.id ?? crypto.randomUUID(), title: title.trim(), description: description.trim() };
    if (!await update({ kind: project ? 'editProject' : 'createProject', ...entry }, d => ({ ...d, projects: project ? d.projects.map(p => p.id === project.id ? entry : p) : [...d.projects, entry] }))) return;
    close();
    if (!project) navigate(`/projects/${entry.id}`, { state: { projectsSearch: search } });
  }
  return <form onSubmit={save} className={`${surface} mb-5 grid max-w-2xl gap-4 p-5`}><h2 ref={heading} tabIndex={-1} className="font-bold">{project ? '프로젝트 정보 수정' : '새 프로젝트 만들기'}</h2><label className="grid gap-1 text-sm font-medium">프로젝트 제목 *<input name="title" autoComplete="off" required maxLength={120} className={field} value={title} onChange={e => setTitle(e.target.value)} /></label><label className="grid gap-1 text-sm font-medium">프로젝트 설명<textarea name="description" autoComplete="off" maxLength={1000} className={field} rows={3} value={description} onChange={e => setDescription(e.target.value)} /></label><div className="flex flex-wrap gap-2"><button className={action} disabled={!title.trim() || busy}>{busy ? '저장 중…' : project ? '변경 저장' : '프로젝트 만들기'}</button><button className={secondary} type="button" onClick={close}>취소</button></div></form>;
}

export function ProjectDetail() {
  const { projectId } = useParams();
  const { data, user, update, draftStorage, busy, loading } = useStudio();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const project = data.projects.find(p => p.id === projectId);
  if (!project) return loading ? <Page title="프로젝트" intro="프로젝트를 불러오는 중이에요." /> : <Missing label="프로젝트" to="/projects" />;
  const writings = data.manuscripts.filter(w => w.projectId === project.id);
  async function remove() {
    if (!projectId) return;
    const ids = new Set(writings.map(w => w.id));
    const keep = <T,>(entries: Record<string, T>) => Object.fromEntries(Object.entries(entries).filter(([id]) => !ids.has(id)));
    if (!await update({ kind: 'deleteProject', id: projectId, documentCount: ids.size }, d => ({ ...d, projects: d.projects.filter(p => p.id !== projectId), manuscripts: d.manuscripts.filter(w => !ids.has(w.id)), characters: d.characters.filter(c => c.projectId !== projectId), projectSummaries: Object.fromEntries(Object.entries(d.projectSummaries).filter(([id]) => id !== projectId)), episodeSummaries: keep(d.episodeSummaries), analyses: keep(d.analyses), history: d.history.filter(h => h.projectId !== projectId) }))) return;
    ids.forEach(id => { draftStorage.remove(id); removeLocalStoryboard(id, user?.id); });
    removeLocalStoryboard(`project:${projectId}`, user?.id);
    data.characters.filter(c => c.projectId === projectId).forEach(c => removeLocalStoryboard(`character:${c.id}`, user?.id));
    if (draftStorage.read('new')?.projectId === projectId) { draftStorage.remove('new'); removeLocalStoryboard('new', user?.id); }
    navigate({ pathname: '/projects', search: typeof state?.projectsSearch === 'string' ? state.projectsSearch : '' });
  }
  return <Page title={project.title} intro={project.description || '이 프로젝트의 원고와 이야기 기록을 모아 보는 곳이에요.'} tools={<Link className={action} to={`/writing/new?project=${project.id}`}><Icon name="plus" size={16} /> 이 프로젝트에 글 쓰기</Link>}>
    <div className="mb-5 flex flex-wrap gap-2"><Link className={secondary} to={`/characters?project=${project.id}`} state={state}>등장인물</Link><Link className={secondary} to={`/plots?project=${project.id}`} state={state}>줄거리</Link><button className={secondary} type="button" onClick={() => { setEditing(!editing); setConfirmDelete(false); }}>정보 수정</button><button className={`${secondary} !text-[#8a3428]`} type="button" onClick={() => { setConfirmDelete(!confirmDelete); setEditing(false); }}>프로젝트 삭제</button></div>
    {editing && <ProjectForm project={project} close={() => setEditing(false)} />}
    {confirmDelete && <section className="mb-5 rounded-lg border border-[#dfc2b4] bg-[#faf0e9] p-4" aria-label="프로젝트 삭제 확인"><p className="text-sm text-[#702f23]">이 프로젝트의 글 {writings.length}편과 관련 임시 저장, 스토리보드, 등장인물, 줄거리, 이름 변경 이력이 함께 삭제돼요. 되돌릴 수 없어요.</p><div className="mt-3 flex gap-2"><button className={`${action} !bg-[#8a3428]`} type="button" disabled={busy} onClick={() => void remove()}>{busy ? '삭제 중…' : '프로젝트와 글 삭제'}</button><button className={secondary} type="button" onClick={() => setConfirmDelete(false)}>취소</button></div></section>}
    <ProjectStoryboard key={`notebook:${project.id}`} id={project.id} />
    <ProjectDownload key={project.id} project={project} writings={writings} />
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><h2 className="py-2 text-lg font-bold">프로젝트의 글</h2><WritingOrderPicker /></div><OrderedWritingRows items={writings} />
  </Page>;
}

export function Missing({ label, to }: { label: string; to: string }) {
  return <Page title={`${label}을 찾을 수 없어요`} intro="이미 삭제되었거나 주소가 바뀌었을 수 있어요."><Link className={secondary} to={to}>목록으로 돌아가기</Link></Page>;
}

function PenNameForm() {
  const { user, connected, savePenName } = useStudio();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const value = draft ?? user?.penName ?? '';
  const changed = value.trim().normalize('NFC') !== (user?.penName ?? '');
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!changed || saving || !connected) return;
    setSaving(true); setMessage(''); setError('');
    try { await savePenName(value); setDraft(undefined); setMessage(value.trim() ? '필명을 저장했어요.' : '필명을 지웠어요.'); }
    catch (e) { setError(explain(e)); }
    finally { setSaving(false); }
  }
  return <form id="pen-name" className="mt-4 max-w-md space-y-2 border-t border-[#e9e4d7] pt-4" onSubmit={save}>
    <label className="grid gap-1 text-sm font-medium">필명 (선택)<input name="penName" autoComplete="nickname" className={field} maxLength={40} value={value} disabled={saving || !connected} aria-describedby="pen-name-help" onChange={e => { setDraft(e.target.value); setMessage(''); setError(''); }} /></label>
    <p id="pen-name-help" className={note}>내려받는 원고의 파일 이름에 넣을 이름이에요. 비워 두면 필명 없이 받아요.</p>
    <button type="submit" className={secondary} disabled={!changed || saving || !connected}>{saving ? '저장 중…' : '필명 저장'}</button>
    {message && <p className={note} role="status">{message}</p>}
    {error && <p className="text-sm text-[#8a3428]" role="alert">{error}</p>}
  </form>;
}

export function Settings() {
  const { user, checking, connected, authError, pending, login, logout, ai, aiLoaded, setAutomatic } = useStudio();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [aiSaving, setAiSaving] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  async function toggleAnalysis(enabled: boolean) {
    setAiSaving(true); setAiMessage('');
    try { await setAutomatic(enabled); setAiMessage(enabled ? '자동 분석을 켰어요.' : '자동 분석을 껐어요.'); }
    catch (e) { setAiMessage(explain(e)); }
    finally { setAiSaving(false); }
  }
  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setLoading(true); setError('');
    try { await login(String(form.get('email')), String(form.get('password'))); }
    catch (e) { setError(explain(e)); }
    finally { setLoading(false); }
  }
  async function signOut() {
    setLoading(true); setError('');
    try { await logout(); }
    catch (e) { setError(explain(e)); }
    finally { setLoading(false); }
  }
  return <Page title="설정" intro="작업실의 계정, 기기 동기화, AI 분석을 관리하세요."><div className="grid max-w-3xl gap-4">
    <section className={`${surface} p-5 sm:p-6`}><h2 className="mb-2 flex items-center gap-2 font-bold"><Icon name="users" /> 계정 및 기기 동기화</h2>
      {checking ? <p role="status" className={note}>로그인 상태를 확인하고 있어요…</p> : user ? <><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="break-all text-sm font-semibold">{user.email}</p><p className={note}>{connected ? '같은 계정으로 다른 기기에서도 작업을 이어 갈 수 있어요.' : '오프라인이에요. 임시 원고는 이 브라우저에 남아요.'}</p></div><button type="button" className={secondary} disabled={loading} onClick={() => void signOut()}>{loading ? '로그아웃 중…' : '로그아웃'}</button></div>{pending > 0 && <p className={`mt-2 ${note}`} role="status">저장을 기다리는 원고 {pending}편이 있어요.</p>}</> : <>
        <p className={note}>계정으로 로그인하면 어떤 기기에서든 같은 작업실을 열 수 있어요.</p>
        <form onSubmit={signIn} className="mt-4 grid max-w-md gap-3"><label className="grid gap-1 text-sm font-medium">이메일<input name="email" type="email" required autoComplete="username" className={field} /></label><label className="grid gap-1 text-sm font-medium">비밀번호<input name="password" type="password" required autoComplete="current-password" className={field} /></label><div className="flex flex-wrap items-center gap-2"><button type="submit" className={action} disabled={loading}>{loading ? '로그인 중…' : '로그인'}</button><Link className={secondary} to="/signup">회원가입</Link></div></form>
      </>}
      {(error || authError) && <p role="alert" className="mt-3 text-sm text-[#8a3428]">{error || authError}</p>}
      {user && !checking && <PenNameForm key={user.id} />}
    </section>
    <section className={`${surface} p-5 sm:p-6`}><h2 className="mb-1 flex items-center gap-2 font-bold"><Icon name="file" /> 저장 위치</h2><p className={note}>{user ? '저장한 기록은 계정에 보관돼요. 작성 중에는 이 브라우저에 임시 저장하고, 연결이 끊긴 상태에서 요청한 저장은 연결이 돌아오면 다시 시도해요.' : '로그인하지 않고 쓴 글은 이 브라우저에만 저장돼요. 로그인해도 기존 브라우저 원고와 예시 자료는 계정으로 자동 이동하지 않아요.'}</p></section>
    <section className={`${surface} p-5 sm:p-6`}><h2 className="mb-1 flex items-center gap-2 font-bold"><Icon name="pen" /> AI 글 분석</h2>
      <p id="automatic-help" className={note}>자동 분석을 켜면 저장에 성공한 본문과 회차별 요약을 외부 AI에 보내요. 작업실이 열려 있을 때 분석하며, 원고와 직접 작성한 줄거리는 바꾸지 않아요. 원고는 12만 자까지 분석할 수 있어요.</p>
      {user ? <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" name="automatic-analysis" aria-describedby="automatic-help" checked={ai.automatic} disabled={!aiLoaded || !connected || aiSaving} onChange={e => void toggleAnalysis(e.target.checked)} className="size-5 accent-[#505941]" /> 글 저장 후 자동 분석</label> : <p className={`mt-2 ${note}`}>로그인하면 자동 분석을 켤 수 있어요.</p>}
      <p className={note} role="status">{aiMessage}</p>
    </section>
  </div></Page>;
}
