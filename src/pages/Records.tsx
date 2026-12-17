import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatSaved, useStudio, type History, type Manuscript } from '../studio/store';
import { explain, WorkspaceError, type AiResult } from '../studio/remote';
import { RenamePanel } from '../studio/RenamePanel';
import { CharacterMemo } from '../studio/Storyboard';
import { CharacterSuggestions } from '../studio/CharacterSuggestions';
import { removeLocalStoryboard } from '../studio/note-storage';
import { action, Empty, field, Icon, note, Page, secondary, surface } from '../studio/ui';
import { MoveWriting, OrderHint, useWritingOrder, WritingOrderPicker } from '../studio/writing-order';

// Only strip a recognized Korean surname when two Hangul syllables remain.
const koreanSurname = /^(?:남궁|황보|제갈|선우|독고|서문|사공|동방|[김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민나진지엄채원천방공현변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉])\s?([가-힣]{2})$/u;
const cleanName = (value: string) => value.trim().normalize('NFC');
const givenName = (value: string) => { const name = cleanName(value); return koreanSurname.exec(name)?.[1] ?? name; };
const nameKey = (value: string) => givenName(value).toLocaleLowerCase('ko');

function useProjectScope() {
  const [params, setParams] = useSearchParams();
  const { data } = useStudio();
  const project = data.projects.find(p => p.id === params.get('project')) ?? data.projects[0];
  const picker = data.projects.length > 0 && <label className="grid gap-1 text-sm font-medium">프로젝트<select className={`${field} max-w-64`} value={project?.id ?? ''} onChange={e => { const next = new URLSearchParams(params); next.set('project', e.target.value); next.delete('document'); setParams(next); }}>{data.projects.map(p => <option key={p.id} value={p.id}>{p.title}{p.sample ? ' (예시)' : ''}</option>)}</select></label>;
  return { project, picker, params };
}

export function CharactersPage() {
  const { project, picker, params } = useProjectScope();
  const currentId = params.get('document') ?? undefined;
  return <Page title="등장인물 관리" intro="등장인물의 이름과 성격, 배경 이야기를 프로젝트별로 정리하세요." tools={picker}>
    {project ? <><RenamePanel key={`${project.id}:${currentId ?? ''}`} projectId={project.id} currentId={currentId} /><Names key={project.id} projectId={project.id} /></> : <NoProject />}
  </Page>;
}

function Names({ projectId }: { projectId: string }) {
  const { data, user, update, busy, ai } = useStudio();
  const characters = data.characters.filter(c => c.projectId === projectId);
  const writings = data.manuscripts.filter(w => w.projectId === projectId);
  const [newName, setNewName] = useState('');
  const [editor, setEditor] = useState<{ id: string; value: string }>();
  const [message, setMessage] = useState('');
  const [deleting, setDeleting] = useState('');
  const [memoFor, setMemoFor] = useState('');
  const exists = (name: string, except?: string) => {
    const key = nameKey(name);
    return characters.some(c => c.id !== except && nameKey(c.name) === key);
  };
  async function add(e: FormEvent) {
    e.preventDefault();
    await register(newName);
  }
  async function register(input: string) {
    const name = givenName(input);
    if (!name) return;
    if (exists(name)) { setMessage(`‘${name}’은 이미 등록된 이름이에요.`); return; }
    const id = crypto.randomUUID();
    if (await update({ kind: 'addCharacter', id, projectId, name }, d => ({ ...d, characters: [...d.characters, { id, projectId, name }] }))) { setNewName(''); setMessage(`‘${name}’으로 등록했어요.`); }
  }
  const suggestions = new Map<string, { name: string; needsReview: boolean; source: typeof writings[number] }>();
  for (const writing of writings) {
    const result = ai.documents[writing.id]?.result;
    if (!result?.current) continue;
    for (const candidate of result.names) {
      const key = nameKey(candidate.name);
      if (!exists(candidate.name) && (!suggestions.has(key) || (suggestions.get(key)?.needsReview && !candidate.needsReview))) suggestions.set(key, { ...candidate, source: writing });
    }
  }
  const oldName = characters.find(c => c.id === editor?.id)?.name ?? '';
  async function rename(e: FormEvent) {
    e.preventDefault();
    if (!editor || !oldName) return;
    const name = givenName(editor.value);
    if (!name || name === oldName) return;
    if (exists(name, editor.id)) { setMessage('이미 등록된 이름이에요.'); return; }
    const now = new Date().toISOString();
    const entry: History = { id: crypto.randomUUID(), projectId, oldName, newName: name, changedAt: now, changes: [] };
    if (await update({ kind: 'renameCharacter', id: editor.id, projectId, name, oldName, bulk: false }, d => ({ ...d, history: [entry, ...d.history], characters: d.characters.map(c => c.id === editor.id ? { ...c, name } : c) }))) {
      setMessage('목록에서 이름을 바꿨어요.'); setEditor(undefined);
    }
  }
  return <><div className={`${surface} max-w-3xl`}>
    <form onSubmit={add} className="flex flex-wrap items-end gap-2 p-5"><label className="grid min-w-40 flex-1 gap-1 text-sm font-medium">등장인물 이름<input name="name" autoComplete="off" className={field} placeholder="추가할 이름…" maxLength={80} required value={newName} onChange={e => { setNewName(e.target.value); setMessage(''); }} /></label><button className={action} disabled={!newName.trim() || busy}><Icon name="plus" size={16} /> 이름 추가</button></form>
    <p className="px-5 pb-3 text-sm leading-relaxed text-[#676451]">한국 이름은 성을 알아볼 수 있으면 빼고 등록해요. 예: 김도영 → 도영</p>
    <p className={message ? 'px-5 pb-4 text-sm text-[#4d583d]' : 'sr-only'} role="status">{message}</p>
    <details className="border-t border-[#e9e4d7]"><summary className="min-h-11 cursor-pointer px-5 py-3 text-sm font-semibold text-[#444c37]">등록된 등장인물 <span className="ml-1 font-normal text-[#676451]">{characters.length}명</span></summary>
    {characters.length ? <ul className="divide-y divide-[#e9e4d7] border-t border-[#e9e4d7]">{characters.map(c => <li className="px-5 py-3 [content-visibility:auto]" key={c.id}><div className="flex flex-wrap items-center justify-between gap-2"><span className="inline-flex items-center gap-2 font-semibold break-all"><Icon name="users" size={16} />{c.name}</span><div className="flex flex-wrap gap-2"><button type="button" className={secondary} aria-expanded={memoFor === c.id} aria-controls={`memo-${c.id}`} aria-label={`${c.name} 인물 메모`} onClick={() => { setDeleting(''); setMemoFor(memoFor === c.id ? '' : c.id); }}>인물 메모</button><button type="button" className={secondary} onClick={() => { setDeleting(''); setMessage(''); setEditor({ id: c.id, value: c.name }); }}>목록 이름 수정</button><button type="button" className={`${secondary} !text-[#8a3428]`} onClick={() => { setEditor(undefined); setDeleting(c.id); }}>삭제</button></div></div>
      <div id={`memo-${c.id}`} hidden={memoFor !== c.id}>{memoFor === c.id && <div className="mt-3 rounded-lg bg-[#f3efe4] p-3"><CharacterMemo id={c.id} /></div>}</div>
      {deleting === c.id && <div className="mt-2 flex flex-wrap items-center gap-2"><p className={note}>목록에서 이름과 인물 메모를 삭제해요. 원고는 그대로 남아요.</p><button type="button" className={`${action} !bg-[#8a3428]`} disabled={busy} onClick={async () => { if (await update({ kind: 'removeCharacter', id: c.id, projectId }, d => ({ ...d, characters: d.characters.filter(ch => ch.id !== c.id) }))) { removeLocalStoryboard(`character:${c.id}`, user?.id); setDeleting(''); setMessage('목록에서 이름을 삭제했어요.'); } }}>목록에서 삭제</button><button type="button" className={secondary} onClick={() => setDeleting('')}>취소</button></div>}
      {editor?.id === c.id && <form className="mt-3 grid gap-2 rounded-lg bg-[#f3efe4] p-3" onSubmit={rename}>
        <label className="grid gap-1 text-sm font-medium">새 이름<input name="newName" autoComplete="off" className={field} maxLength={80} required value={editor.value} onChange={e => { setEditor({ ...editor, value: e.target.value }); setMessage(''); }} /></label>
        <div className="flex flex-wrap gap-2"><button className={action} disabled={busy || !cleanName(editor.value) || cleanName(editor.value) === oldName || givenName(editor.value) === oldName}>이름 저장</button><button type="button" className={secondary} onClick={() => setEditor(undefined)}>취소</button></div>
      </form>}
    </li>)}</ul> : <Empty>등록된 이름이 없어요. 원고에 나오는 이름을 직접 추가해 보세요.</Empty>}
    </details>
    {suggestions.size > 0 && <CharacterSuggestions project={projectId} suggestions={suggestions} register={register} />}
  </div><section className={`${surface} mt-5 max-w-3xl p-5`}><h2 className="mb-3 text-lg font-bold">이름 변경 이력</h2>{data.history.some(h => h.projectId === projectId) ? <ul className="divide-y divide-[#e9e4d7]">{data.history.filter(h => h.projectId === projectId).map(h => <li key={h.id}><details className="py-2"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold break-all">{h.oldName} → {h.newName} <span className="ml-1 font-normal text-[#676451]">글 {h.changes.length}편 · {formatSaved(h.changedAt)}</span></summary>{h.changes.length ? <ul className="list-disc space-y-1 pl-6 text-sm">{h.changes.map(item => <li key={item.id}><Link to={`/writing/${item.id}`} className="font-semibold underline">{item.title}</Link> <span className={note}>· 제목 {item.titleCount}곳, 본문 {item.bodyCount}곳</span></li>)}</ul> : <p className={note}>목록의 이름만 변경했어요.</p>}</details></li>)}</ul> : <p className={note}>아직 이름을 바꾼 기록이 없어요.</p>}</section></>;
}

function NoProject() {
  return <div className={surface}><Empty>프로젝트를 먼저 만들어 주세요. <Link className="font-semibold underline" to="/projects">내 프로젝트로 이동</Link></Empty></div>;
}

function SummaryForm({ label, current, save, result }: { label: string; current: string; save: (value: string) => Promise<boolean>; result?: AiResult | null }) {
  const [draft, setDraft] = useState<string>();
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const editing = draft !== undefined;
  const text = current || result?.summary || '';
  const aiLabel = result?.current ? 'AI 줄거리' : '이전 AI 줄거리';
  const bodyStyle = 'whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-[1.75] text-[#3d4033]';
  const changed = editing && draft.trim() !== current;

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (editing ? textarea.current : editButton.current)?.focus();
  }, [editing]);

  function edit(value: string) {
    moveFocus.current = true;
    setStatus('');
    setDraft(value);
  }

  function close(message = '') {
    moveFocus.current = true;
    setDraft(undefined);
    setStatus(message);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving || !changed) return;
    setSaving(true);
    try {
      if (await save(draft.trim())) close('줄거리를 저장했어요.');
    } finally { setSaving(false); }
  }

  return <div className="grid min-w-0 gap-2">
    {editing ? <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-2 text-sm font-semibold">{label}<textarea ref={textarea} name="summary" autoComplete="off" maxLength={20000} className={`${field} leading-[1.75]`} rows={6} placeholder="줄거리를 적어 보세요…" value={draft} readOnly={saving} onChange={e => setDraft(e.target.value)} /></label>
      <div className="flex flex-wrap items-center gap-2"><button className={action} disabled={saving || !changed}>{saving ? '저장 중…' : '줄거리 저장'}</button><button type="button" className={secondary} disabled={saving} onClick={() => close()}>취소</button></div>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"><p className="text-sm font-semibold">{label}</p>{!current && result && <span className={note}>{aiLabel}</span>}</div>
        <button ref={editButton} type="button" className={secondary} onClick={() => edit(text)}>{text ? '줄거리 수정' : '줄거리 쓰기'}</button>
      </div>
      {text ? <p className={bodyStyle}>{text}</p> : <p className={note}>아직 기록한 줄거리가 없어요.</p>}
      {current && result?.summary && result.summary !== current && <details className="mt-2 border-t border-[#e9e4d7] pt-1">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-[#505941]">{aiLabel} 원본</summary>
        <p className={`${bodyStyle} mb-2`}>{result.summary}</p>
        <button type="button" className={secondary} onClick={() => edit(result.summary)}>AI 원본으로 수정</button>
      </details>}
    </>}
    <p role="status" className={status ? note : 'sr-only'}>{status}</p>
  </div>;
}

type BatchProgress = { total: number; done: number; ready: number; unchanged: number; running: number; current: string; stopped: boolean; errors: { id: string; title: string; message: string }[] };

function EpisodeAnalysis({ writings }: { writings: Manuscript[] }) {
  const { analyzeWriting, connected, user } = useStudio();
  const [progress, setProgress] = useState<BatchProgress>();
  const [active, setActive] = useState(false);
  const [stopping, setStopping] = useState(false);
  const batch = useRef<AbortController | null>(null);
  useEffect(() => () => batch.current?.abort(), []);

  const { eligible, empty, tooLong } = useMemo(() => {
    const filled = writings.filter(w => w.version && w.body.trim());
    const eligible = filled.filter(w => {
      if (w.body.length <= 120000) return true;
      let count = 0;
      for (const _ of w.body) if (++count > 120000) return false;
      return true;
    });
    return { eligible, empty: writings.length - filled.length, tooLong: filled.length - eligible.length };
  }, [writings]);

  async function start() {
    if (!connected || !eligible.length || batch.current) return;
    const controller = new AbortController();
    batch.current = controller;
    const result: BatchProgress = { total: eligible.length, done: 0, ready: 0, unchanged: 0, running: 0, current: '', stopped: false, errors: [] };
    const show = () => setProgress({ ...result, errors: [...result.errors] });
    setActive(true); setStopping(false);
    try {
      for (const writing of eligible) {
        if (controller.signal.aborted || !navigator.onLine) { result.stopped = true; break; }
        result.current = writing.title;
        show();
        const outcome = await analyzeWriting(writing, true);
        result.done += 1;
        if (outcome.state === 'ready') {
          if (outcome.cached) result.unchanged += 1;
          else result.ready += 1;
        } else if (outcome.state === 'running') result.running += 1;
        else {
          const code = outcome.error ?? 'analysis-failed';
          result.errors.push({ id: writing.id, title: writing.title, message: explain(new WorkspaceError(code)) });
          if (['analysis-unavailable', 'unavailable', 'session', 'account', 'rate'].includes(code)) { result.stopped = true; break; }
        }
      }
    } finally {
      result.current = '';
      result.stopped ||= controller.signal.aborted && result.done < result.total;
      batch.current = null;
      show(); setActive(false); setStopping(false);
    }
  }

  return <div className={`${surface} mb-4 max-w-3xl space-y-3 p-4 sm:p-5`}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="font-semibold">회차별 AI 분석</h3><p className={`mt-1 ${note}`}>{user ? '저장한 본문을 외부 AI에 한 편씩 보내요. 내용이 같은 회차는 이전 결과를 써요.' : '로그인하면 프로젝트의 회차를 한꺼번에 분석할 수 있어요.'}</p></div>
      {user && <div className="flex flex-wrap gap-2"><button type="button" className={action} disabled={active || !connected || !eligible.length} onClick={() => void start()}>{active ? '회차 분석 중…' : 'AI로 회차 한꺼번에 분석'}</button>{active && <button type="button" className={secondary} disabled={stopping} onClick={() => { batch.current?.abort(); setStopping(true); }}>{stopping ? '멈추는 중…' : '다음 회차부터 중지'}</button>}</div>}
    </div>
    {user && <p className={note}>{eligible.length}편 분석 대상{empty > 0 && ` · 저장된 본문 없음 ${empty}편 제외`}{tooLong > 0 && ` · 12만 자 초과 ${tooLong}편 제외`}{active && ' · 분석 중에는 이 화면을 열어 두세요.'}{!connected && ' · 연결되면 분석할 수 있어요.'}</p>}
    {progress && <div className="space-y-2 border-t border-[#e9e4d7] pt-3">
      {active && <progress aria-label="회차 분석 진행률" className="h-2 w-full accent-[#505941]" value={progress.done} max={progress.total} />}
      <p role="status" className={`${note} break-words`}>{active ? `${progress.done}/${progress.total}편 처리 · ${progress.current} 분석 중` : `${progress.stopped ? '분석을 멈췄어요.' : '회차 처리를 마쳤어요.'} 새 분석 ${progress.ready}편 · 기존 결과 ${progress.unchanged}편${progress.running ? ` · 이미 분석 중 ${progress.running}편` : ''}${progress.errors.length ? ` · 완료하지 못함 ${progress.errors.length}편` : ''}${progress.done < progress.total ? ` · 시작하지 않음 ${progress.total - progress.done}편` : ''}`}</p>
      {!active && progress.errors.length > 0 && <details className={note}><summary className="min-h-11 cursor-pointer py-2 font-semibold">완료하지 못한 회차 보기</summary><ul className="list-disc space-y-1 pl-5">{progress.errors.map(item => <li key={item.id} className="break-words"><Link className="font-semibold underline" to={`/writing/${item.id}`}>{item.title}</Link> · {item.message}</li>)}</ul><p className="mt-2">다시 실행하면 이미 완료된 회차는 기존 결과를 써요.</p></details>}
    </div>}
  </div>;
}

export function PlotsPage() {
  const { project, picker } = useProjectScope();
  const { data, update, ai, analysisStates, analyzeProject, connected, user } = useStudio();
  const projectId = project?.id;
  const writings = useMemo(() => data.manuscripts.filter(w => w.projectId === projectId), [data.manuscripts, projectId]);
  const { rows, manual, message, move } = useWritingOrder(writings);
  if (!project) return <Page title="줄거리 관리" intro="전체 이야기와 회차별 흐름을 기록하세요."><NoProject /></Page>;
  const status = ai.projects[project.id];
  const projectRun = analysisStates[project.id];
  const running = status?.state === 'running' || projectRun?.kind === 'running';
  const failed = status?.state === 'failed' || (status?.state !== 'ready' && projectRun?.kind === 'failed');
  return <Page title="줄거리 관리" intro="전체 이야기와 회차별 흐름을 기록하세요." tools={picker}>
    <div className={`${surface} mb-6 max-w-3xl p-5`}><SummaryForm key={project.id} label="프로젝트 전체 줄거리" current={data.projectSummaries[project.id] ?? ''} result={status?.result} save={value => update({ kind: 'saveSummary', id: null, projectId: project.id, summary: value }, d => ({ ...d, projectSummaries: { ...d.projectSummaries, [project.id]: value } }))} />
      {user && <p role="status" className={`mt-2 ${note}`}>{running ? '전체 줄거리를 만드는 중이에요…' : failed ? projectRun?.message || '전체 줄거리를 갱신하지 못했어요.' : status?.state === 'queued' && ai.automatic ? '회차 분석이 끝나면 전체 줄거리를 갱신해요.' : ''}</p>}
      {user && !running && (failed || (!ai.automatic && status?.state === 'queued')) && <div className="mt-2"><p className={note}>회차별 줄거리를 외부 AI에 보내 전체 줄거리를 만들어요.</p><button type="button" className={`${secondary} mt-2`} disabled={!connected} onClick={() => void analyzeProject(project.id, failed)}>{failed ? '전체 줄거리 분석 재시도' : 'AI로 전체 줄거리 만들기'}</button></div>}
    </div>
    <div className="mb-3 flex max-w-3xl flex-wrap items-end justify-between gap-3"><h2 className="py-2 text-lg font-bold">회차별 줄거리</h2><WritingOrderPicker /></div>
    <EpisodeAnalysis key={project.id} writings={writings} />
    {manual && <OrderHint message={message} />}
    <div className="grid max-w-3xl gap-4">{rows.length ? rows.map((w, index) => <section key={w.id} className={`${surface} min-w-0 p-5`}><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 font-bold"><Link className="[overflow-wrap:anywhere] hover:underline" to={`/writing/${w.id}`}>{w.title}</Link></h3>{manual && <MoveWriting title={w.title} index={index} count={rows.length} move={offset => move(index, offset)} />}</div><SummaryForm label="이 글의 줄거리" current={data.episodeSummaries[w.id] ?? ''} result={ai.documents[w.id]?.result} save={value => update({ kind: 'saveSummary', id: w.id, projectId: project.id, summary: value }, d => ({ ...d, episodeSummaries: { ...d.episodeSummaries, [w.id]: value } }))} /></section>) : <div className={surface}><Empty>프로젝트에 글을 저장하면 회차별로 줄거리를 정리할 수 있어요.</Empty></div>}</div>
  </Page>;
}
