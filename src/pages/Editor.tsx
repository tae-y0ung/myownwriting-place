import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useBeforeUnload, useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatSaved, useStudio, type Draft, type Manuscript } from '../studio/store';
import { action, field, Icon, note, Page, secondary, surface } from '../studio/ui';
import { Missing } from './Library';
import { ProofreadPanel } from '../studio/ProofreadPanel';
import { Storyboard } from '../studio/Storyboard';

type Caret = { start: number; end: number; scroll: number; direction: 'forward' | 'backward' | 'none' };
const referenceOrder = new Intl.Collator('ko-KR', { numeric: true });
const editorPanes = [['edit', '글 편집'], ['storyboard', '스토리보드'], ['plots', '줄거리'], ['characters', '등장인물']] as const;
type EditorPane = typeof editorPanes[number][0];

export default function EditorPage() {
  const { writingId } = useParams();
  const [query] = useSearchParams();
  const { data, draftStorage, loading } = useStudio();
  const manuscript = data.manuscripts.find(w => w.id === writingId);
  if (writingId && !manuscript && !draftStorage.read(writingId)) return loading ? <Page title="글 편집" intro="원고를 불러오는 중이에요." /> : <Missing label="글" to="/writing" />;
  return <Editor key={writingId ?? 'new'} id={writingId ?? 'new'} manuscript={manuscript} initialProject={data.projects.find(p => p.id === query.get('project'))?.id ?? ''} />;
}

function Editor({ id, manuscript, initialProject }: { id: string; manuscript?: Manuscript; initialProject: string }) {
  const { data, user, draftStorage, saveStates, saveWriting, acknowledge, retry, connected, loading } = useStudio();
  const navigate = useNavigate();
  const location = useLocation();
  const original = { title: manuscript?.title ?? '', body: manuscript?.body ?? '', projectId: manuscript?.projectId ?? initialProject };
  const [draft, setDraft] = useState<Draft | undefined>(() => draftStorage.read(id));
  const [baseVersion, setBaseVersion] = useState(() => draftStorage.read(id)?.baseVersion ?? manuscript?.version ?? 0);
  const [draftError, setDraftError] = useState(false);
  const [draftPending, setDraftPending] = useState(false);
  const [composing, setComposing] = useState(false);
  const composingNow = useRef(false);
  const bodyInput = useRef<HTMLTextAreaElement>(null);
  const localWork = useRef<{ value?: Draft; version: number } | null>(null);
  const draftTimer = useRef<number | undefined>(undefined);
  const [pane, setPane] = useState<EditorPane>(() => editorPanes.find(([key]) => key === location.state?.editorPane)?.[0] ?? 'edit');
  const [tab, setTab] = useState<'characters' | 'plots'>('characters');
  const [confirmRestore, setConfirmRestore] = useState(false);
  const text = draft ?? original;
  const dirty = Boolean(draft);
  const project = data.projects.find(p => p.id === text.projectId);
  const names = useMemo(() => project ? data.characters.filter(c => c.projectId === project.id) : [], [project, data.characters]);
  const [feedback, setFeedback] = useState('');
  const savedNavigation = useRef(false);
  const flushDraft = useCallback((report = true) => {
    window.clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
    const work = localWork.current;
    if (!work) return true;
    try {
      if (work.value) draftStorage.write(id, { ...work.value, baseVersion: work.version });
      else draftStorage.remove(id);
      localWork.current = null;
      if (report) { setDraftError(false); setDraftPending(false); }
      return true;
    } catch {
      if (report) { setDraftError(true); setDraftPending(false); }
      return false;
    }
  }, [draftStorage, id]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && !savedNavigation.current && !flushDraft());
  useBeforeUnload(useCallback(e => {
    if (!flushDraft()) { e.preventDefault(); e.returnValue = ''; }
  }, [flushDraft]));
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') flushDraft(); };
    const pageHide = () => { flushDraft(false); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', pageHide);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', pageHide); flushDraft(false); };
  }, [flushDraft]);
  useEffect(() => {
    const caret: Caret | undefined = location.state?.writingCaret;
    const input = bodyInput.current;
    if (!caret || !input) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(caret.start, caret.end, caret.direction);
      input.scrollTop = caret.scroll;
    });
    return () => cancelAnimationFrame(frame);
  }, [location.key, location.state]);
  const saveStatus = saveStates[id];
  const saving = saveStatus?.kind === 'saving';
  const queued = saveStatus?.kind === 'queued';
  const conflict = saveStatus?.kind === 'conflict' || (Boolean(user && draft) && ((manuscript?.version ?? 0) !== baseVersion || (id !== 'new' && !manuscript && !loading)));
  const canSave = Boolean(text.title.trim() && (!manuscript || dirty || !manuscript.savedAt) && !saving && !queued && !conflict && !composing);
  const query = project ? `?project=${project.id}` : '';

  useEffect(() => {
    if (saveStatus?.kind !== 'saved' || !saveStatus.doc || composing) return;
    const saved = saveStatus.doc;
    acknowledge(id);
    if (localWork.current?.value) {
      localWork.current.version = saved.version ?? 0;
      if (!flushDraft()) {
        setBaseVersion(saved.version ?? 0);
        if (saved.id !== id) setFeedback('앞서 쓴 내용은 저장했어요. 이어서 쓴 내용은 복사해 두세요.');
        return;
      }
      if (saved.id !== id) {
        const newer = draftStorage.read(id);
        if (newer) {
          try { draftStorage.write(saved.id, newer); draftStorage.remove(id); }
          catch { setFeedback('앞서 쓴 내용은 저장했어요. 이어서 쓴 내용은 이 화면에 남아 있어요.'); return; }
        }
      }
    }
    if (saved.id !== id) {
      const input = bodyInput.current;
      const writingCaret: Caret | undefined = input && document.activeElement === input ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection, scroll: input.scrollTop } : undefined;
      savedNavigation.current = true;
      navigate(`/writing/${saved.id}`, { replace: id === 'new', state: { writingCaret, editorPane: pane } });
      return;
    }
    const newer = draftStorage.read(id);
    setDraft(newer);
    setBaseVersion(newer?.baseVersion ?? saved.version ?? 0);
    setDraftError(false);
    setFeedback(newer ? '이전 내용은 저장했어요. 새 편집은 임시 저장 중이에요.' : user ? '계정에 저장했어요.' : '이 브라우저에 저장했어요.');
  }, [saveStatus, id, acknowledge, draftStorage, navigate, composing, flushDraft, user, pane]);

  function change(next: Draft) {
    const version = draft ? baseVersion : manuscript?.version ?? 0;
    const unchanged = !saving && !queued && saveStatus?.kind !== 'saved' && next.title === original.title && next.body === original.body && next.projectId === original.projectId;
    setDraft(unchanged ? undefined : next);
    setBaseVersion(version);
    setFeedback('');
    localWork.current = { value: unchanged ? undefined : next, version };
    if (saving || queued || saveStatus?.kind === 'saved') flushDraft();
    else {
      setDraftPending(!unchanged);
      if (draftTimer.current === undefined) draftTimer.current = window.setTimeout(flushDraft, 420);
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (!canSave || composingNow.current) return;
    flushDraft();
    setFeedback('');
    void saveWriting(id, { ...text, projectId: project?.id ?? '' }, dirty ? baseVersion : manuscript?.version ?? 0, false);
  }
  function restore() {
    window.clearTimeout(draftTimer.current); draftTimer.current = undefined; localWork.current = null; setDraftPending(false);
    draftStorage.remove(id);
    setDraft(undefined); setBaseVersion(manuscript?.version ?? 0); setDraftError(false); setConfirmRestore(false); acknowledge(id);
  }
  const knownBody = useDeferredValue(text.body);
  const size = useMemo(() => {
    let count = 0;
    for (const _ of knownBody) count += 1;
    return count;
  }, [knownBody]);
  const saveMessage = saving ? '저장 중…' : draftError ? '임시 저장을 못 했어요. 글 저장을 시도해 주세요.' : queued ? '백업 대기 중 · 연결되면 계정에 저장해요.' : conflict ? '저장 실패 · 다른 기기에서 원고가 변경되었어요.' : saveStatus?.kind === 'error' ? `저장 실패 · ${saveStatus.message}` : feedback || (dirty ? draftPending ? '임시 저장 중…' : '이 브라우저에 임시 저장됨' : manuscript?.savedAt ? user ? '계정에 저장됨' : '이 브라우저에 저장됨' : manuscript?.sample ? '예시 원고' : '아직 저장하지 않았어요');
  return <div className="mx-auto max-w-[1440px] px-3 pb-5 pt-2 sm:px-8 sm:pb-7 sm:pt-4 xl:px-8">
    <div className="writing-toolbar mb-2 border-b border-[#e6e0d2] bg-[#f9f7f1] py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <Link to="/writing" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941]"><span className="rotate-180"><Icon name="arrow" size={15} /></span> 전체 글</Link>
        <div className="ml-auto flex gap-1.5 sm:gap-2">{id !== 'new' && <Link className={`${secondary} whitespace-nowrap max-sm:px-2`} to="/writing/new"><Icon name="plus" size={16} /> 새 글 쓰기</Link>}<button form="manuscript" className={`${action} whitespace-nowrap max-sm:px-2.5`} disabled={!canSave} aria-keyshortcuts="Control+s Meta+s"><Icon name="check" size={16} /> {saving ? '저장 중…' : '글 저장'}</button></div>
      </div><div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-[#676451]"><p role="status">{saveMessage}{manuscript?.savedAt && ` · 마지막 저장 ${formatSaved(manuscript.savedAt)}`}</p><p className="ml-auto text-right tabular-nums"><strong className="font-semibold text-[#39452e]">본문 {size.toLocaleString('ko-KR')}자</strong> <span className="whitespace-nowrap">(공백 포함)</span></p></div>
      <div className="editor-pane-picker mt-2 grid grid-cols-4 gap-1 rounded-xl border border-[#e5dece] bg-[#f2eee3] p-1" role="group" aria-label="글쓰기 화면 선택">
        {editorPanes.map(([key, label]) => <button type="button" key={key} aria-pressed={pane === key} aria-controls={key === 'edit' ? 'manuscript' : `writing-${key}`} className={`min-h-11 min-w-0 rounded-lg px-1 text-xs font-semibold sm:text-sm ${pane === key ? 'bg-[#475239] text-white' : 'text-[#505941] hover:bg-[#e7e7d9]'}`} onClick={() => setPane(key)}>{label}</button>)}
      </div>
    </div>
    {(queued || conflict) && <div className="mb-4 rounded-lg border border-[#dfc2b4] bg-[#faf0e9] p-4"><p className="text-sm text-[#702f23]">{queued ? '저장 요청을 보관했어요. 원고는 이 기기에 남아 있어요.' : '저장된 원고와 이 기기의 임시 원고가 달라요. 어느 쪽도 자동으로 덮어쓰지 않아요.'}</p><div className="mt-2 flex flex-wrap gap-2">{queued ? <button className={secondary} type="button" disabled={!connected} onClick={() => retry(id)}>다시 저장</button> : <><button className={secondary} type="button" disabled={!text.title.trim() || saving} onClick={() => void saveWriting(id, { ...text, projectId: project?.id ?? '' }, baseVersion, false, true)}>임시 원고를 새 글로 저장</button><button className={secondary} type="button" onClick={() => setConfirmRestore(!confirmRestore)}>저장본으로 돌아가기</button></>}{conflict && confirmRestore && <button className={`${secondary} !text-[#8a3428]`} type="button" onClick={restore}>임시 원고 버리기</button>}</div></div>}
    {blocker.state === 'blocked' && <div className="mb-4 rounded-lg border border-[#dfc2b4] bg-[#faf0e9] p-4"><p role="alert" className="text-sm text-[#702f23]">임시 저장에 실패했어요. 이 화면을 벗어나면 저장하지 못한 내용이 사라질 수 있어요.</p><div className="mt-2 flex flex-wrap gap-2"><button className={secondary} type="button" onClick={blocker.reset}>원고로 돌아가기</button><button className={`${secondary} !text-[#8a3428]`} type="button" onClick={blocker.proceed}>저장하지 않고 나가기</button></div></div>}
    {user && manuscript?.version && manuscript.projectId && <Link className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#505941] underline" to={`/characters?project=${manuscript.projectId}&document=${manuscript.id}#name-rename`}><Icon name="users" size={16} /> 원고에서 이름 일괄 변경</Link>}
    <div className="editor-grid grid items-start gap-4" data-pane={pane}>
      <form id="manuscript" className={`${surface} min-w-0 overflow-hidden`} onSubmit={save}
        onCompositionStart={() => { composingNow.current = true; setComposing(true); }} onCompositionEnd={() => { composingNow.current = false; setComposing(false); }}
        onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!e.nativeEvent.isComposing && !composingNow.current) e.currentTarget.requestSubmit(); } }}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[#ece6d8] px-4 py-3 sm:px-6"><h1 className="text-sm font-bold">{id === 'new' ? '새 글 쓰기' : '글 편집'}</h1><label className="flex items-center gap-2 text-sm text-[#676451]">프로젝트 <select className={`${field} !w-auto max-w-[165px] !text-sm sm:max-w-[230px]`} name="project" value={project?.id ?? ''} onChange={e => change({ ...text, projectId: e.target.value })}><option value="">프로젝트 없음</option>{data.projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label></div>
        <div className="px-4 pt-5 sm:px-8 sm:pt-8 2xl:px-11">
          <label className="block"><span className="sr-only">글 제목</span><input name="title" autoComplete="off" required maxLength={200} className="manuscript-input w-full px-1 font-display text-[25px] font-bold sm:text-[33px]" placeholder="제목을 입력하세요…" value={text.title} onChange={e => change({ ...text, title: e.target.value })} /></label>
          <div className="mx-1 mb-4 mt-3 border-t border-[#ece6d8] sm:mt-5" />
          <label className="block"><span className="sr-only">본문</span><textarea ref={bodyInput} name="body" maxLength={1000000} rows={15} spellCheck={false} autoCorrect="off" className="manuscript-input manuscript-body block w-full resize-y px-1 pb-4 text-base leading-[1.9] [overflow-wrap:anywhere] sm:text-[17px]" placeholder="이야기의 첫 문장을 적어 보세요…" value={text.body} onBlur={() => flushDraft()} onChange={e => change({ ...text, body: e.target.value })} /></label>
        </div>
        <footer className="border-t border-[#ece6d8] px-4 py-3 text-xs text-[#676451] sm:px-6">임시 원고는 이 브라우저에만 남아요.</footer>
        <ProofreadPanel input={bodyInput} userId={user?.id} available={connected && !composing} content={text.body} />
      </form>
      <aside id="writing-notes" aria-label="이야기 기록" className={`${surface} min-w-0 overflow-hidden`}>
        <div className="editor-desktop-only"><div className="flex items-center gap-2 border-b border-[#ece6d8] px-4 py-3.5 font-bold"><Icon name="book" size={17} /> 이야기 기록</div>
        <div className="grid grid-cols-2 gap-1 px-3 pt-3" role="group" aria-label="이야기 기록 분류">{([['characters', '등장인물'], ['plots', '줄거리']] as const).map(([value, label]) => <button type="button" aria-pressed={tab === value} key={value} onClick={() => setTab(value)} className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${tab === value ? 'bg-[#e7e9da] text-[#39452e]' : 'text-[#676451] hover:bg-[#f3efe4]'}`}>{label}</button>)}</div></div>
        <div id="writing-characters" data-desktop={tab === 'characters'} className="px-4 py-3">
          <h2 className="mb-2 text-sm font-semibold text-[#444c37]">등장인물 이름{project && <span className="ml-1 font-normal text-[#676451]">{names.length}명</span>}</h2>
          {!project ? <p className={note}>프로젝트를 선택하면 등록된 이름을 볼 수 있어요.</p> : names.length ? <ul className="flex flex-wrap gap-2">{names.map(c => <li key={c.id} className="rounded-md bg-[#f1eee3] px-2.5 py-1 text-sm [overflow-wrap:anywhere]">{c.name}</li>)}</ul> : <p className={note}>아직 등록된 이름이 없어요.</p>}
          <Link to={`/characters${query}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941] hover:underline">등장인물 관리 <Icon name="arrow" size={14} /></Link>
        </div>
        <div id="writing-plots" data-desktop={tab === 'plots'} className="px-4 py-3"><PlotReference key={project?.id ?? 'no-project'} writingId={id} projectId={project?.id} /></div>
        <div id="writing-storyboard"><Storyboard slot={id} saving={saving} documentId={manuscript?.savedAt ? manuscript.id : undefined} /></div>
      </aside>
    </div>
  </div>;
}

function PlotReference({ projectId, writingId }: { projectId?: string; writingId: string }) {
  const { data, ai } = useStudio();
  const [choice, setChoice] = useState('current');
  const others = useMemo(() => projectId ? data.manuscripts.filter(w => w.projectId === projectId && w.id !== writingId).sort((a, b) => referenceOrder.compare(a.title, b.title)) : [], [data.manuscripts, projectId, writingId]);
  const other = others.find(w => `writing:${w.id}` === choice);
  const whole = choice === 'project' ? projectId : undefined;
  const episodeId = other?.id ?? writingId;
  const own = whole ? data.projectSummaries[whole] : data.episodeSummaries[episodeId];
  const result = whole ? ai.projects[whole]?.result : ai.documents[episodeId]?.result;
  const heading = whole ? '프로젝트 전체 줄거리' : other?.title ?? '현재 글의 줄거리';

  return <div className="min-w-0">
    <label className="grid gap-1 text-xs font-semibold text-[#575448]">볼 줄거리
      <select name="plotReference" className={`${field} min-w-0 max-w-full truncate !text-sm`} value={whole || other ? choice : 'current'} onChange={e => setChoice(e.target.value)}>
        <option value="current">현재 글의 줄거리</option>
        {others.length > 0 && <optgroup label="같은 프로젝트의 다른 글">{others.map(w => <option key={w.id} value={`writing:${w.id}`}>{w.title}</option>)}</optgroup>}
        {projectId && <option value="project">프로젝트 전체 줄거리</option>}
      </select>
    </label>
    <div className="mt-3 border-t border-[#e9e4d7] pt-3">
      <h2 className="mb-1 text-sm font-bold [overflow-wrap:anywhere]">{heading}</h2>
      <p className={`${note} whitespace-pre-wrap [overflow-wrap:anywhere]`}>{own || result?.summary || '아직 기록한 줄거리가 없어요.'}</p>
      {!own && result?.summary && <p className="mt-1 text-xs text-[#676451]">{result.current ? 'AI 요약' : '이전 AI 요약'}</p>}
    </div>
    <Link to={projectId ? `/plots?project=${encodeURIComponent(projectId)}` : '/plots'} className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941] hover:underline">줄거리 관리 <Icon name="arrow" size={14} /></Link>
  </div>;
}
