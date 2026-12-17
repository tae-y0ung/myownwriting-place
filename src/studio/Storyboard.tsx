import { memo, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { explain, remote, WorkspaceError, type StoryboardNote } from './remote';
import { emptyNote, noteKey, readNote, unsavedNoteKey } from './note-storage';
import { useStudio } from './store';
import { field, Icon, note, secondary, surface } from './ui';

type NoteKind = 'document' | 'project' | 'character';
const noteSettings = {
  document: { label: '장면과 아이디어', placeholder: '예: 정류장에서 편지를 발견한다…', rows: 6, limit: 20000 },
  project: { label: '프로젝트 메모', placeholder: '예: 여름이 끝나기 전에 편지의 주인을 찾는다…', rows: 4, limit: 20000 },
  character: { label: '인물 메모', placeholder: '성격, 배경 이야기, 다른 인물과의 관계를 적어 보세요…', rows: 4, limit: 20000 },
};

export const Storyboard = memo(function Storyboard({ slot, documentId, saving }: { slot: string; documentId?: string; saving: boolean }) {
  return <section className="border-t border-[#ece6d8] bg-[#f6f3e9] px-4 py-4" aria-label="스토리보드">
    <h2 className="flex items-center gap-2 text-sm font-bold"><Icon name="pen" size={15} /> 스토리보드</h2>
    {documentId ? <NoteEditor key={documentId} kind="document" id={documentId} /> : <TemporaryStoryboard slot={slot} saving={saving} />}
  </section>;
});

function NoteField({ kind, value, onChange, readOnly }: { kind: NoteKind; value: string; onChange: (value: string) => void; readOnly?: boolean }) {
  const { label, placeholder, rows, limit } = noteSettings[kind];
  return <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#575448]">{label}
    <textarea name={`${kind}-note`} autoComplete="off" maxLength={limit} rows={rows} className={`${field} min-w-0 resize-y !text-sm leading-[1.75]`} placeholder={placeholder} value={value} readOnly={readOnly} onChange={e => onChange(e.target.value)} />
  </label>;
}

function TemporaryStoryboard({ slot, saving }: { slot: string; saving: boolean }) {
  const { user } = useStudio();
  const key = unsavedNoteKey(slot, user?.id);
  const [body, setBody] = useState(() => readNote(key)?.body ?? '');
  const [error, setError] = useState(false);
  function edit(next: string) {
    setBody(next);
    try {
      if (next) localStorage.setItem(key, JSON.stringify({ body: next, version: 0 }));
      else localStorage.removeItem(key);
      setError(false);
    } catch { setError(true); }
  }
  return <div className="mt-2 grid gap-2">
    <p className={note}>글을 저장하기 전에는 이 브라우저에 임시로 보관해요. 첫 저장 때 이 글에 메모가 붙어요.</p>
    <NoteField kind="document" value={body} onChange={edit} readOnly={saving} />
    {error && <p role="alert" className="text-xs text-[#8a3428]">임시 메모를 보관하지 못했어요. 화면을 닫기 전에 메모를 복사해 주세요.</p>}
  </div>;
}

export function ProjectStoryboard({ id }: { id: string }) {
  const { data, ai } = useStudio();
  const { state } = useLocation();
  const [view, setView] = useState('note');
  const own = data.projectSummaries[id];
  const result = ai.projects[id]?.result;
  return <section className={`${surface} mb-5 p-4 sm:p-5`} aria-labelledby="project-notebook">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 id="project-notebook" className="flex items-center gap-2 font-bold"><Icon name="pen" size={17} /> 프로젝트 요약</h2>
      <label className="grid gap-1 text-xs font-semibold text-[#575448]">볼 내용<select name="notebook-view" className={`${field} !text-sm`} value={view} onChange={e => setView(e.target.value)}><option value="note">스토리보드</option><option value="plot">프로젝트 전체 줄거리</option></select></label>
    </div>
    <div hidden={view !== 'note'}><NoteEditor kind="project" id={id} /></div>
    {view === 'plot' && <div className="border-t border-[#e9e4d7] pt-3"><h3 className="mb-1 text-sm font-bold">프로젝트 전체 줄거리</h3>
      <p className={`${note} whitespace-pre-wrap [overflow-wrap:anywhere]`}>{own || result?.summary || '아직 전체 줄거리를 기록하지 않았어요.'}</p>
      {!own && result?.summary && <p className={note}>{result.current ? 'AI 줄거리' : '이전 AI 줄거리'}</p>}
      <Link to={`/plots?project=${encodeURIComponent(id)}`} state={state} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941] underline">줄거리 관리 <Icon name="arrow" size={14} /></Link>
    </div>}
  </section>;
}

export function CharacterMemo({ id }: { id: string }) {
  return <NoteEditor id={id} kind="character" />;
}

function NoteEditor({ id, kind }: { id: string; kind: NoteKind }) {
  const { user, connected } = useStudio();
  const userId = user?.id;
  const key = noteKey(kind === 'document' ? id : `${kind}:${id}`, userId);
  const draftKey = `${key}.draft`;
  const [saved, setSaved] = useState<StoryboardNote | undefined>(() => userId ? undefined : readNote(key) ?? emptyNote);
  const [draft, setDraft] = useState(() => readNote(draftKey));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [volatile, setVolatile] = useState(false);
  const [reload, setReload] = useState(0);
  const text = draft?.body ?? saved?.body ?? '';
  const changed = Boolean(draft && (draft.body !== saved?.body));
  const conflict = Boolean(saved && changed && draft && (draft.version < 0 ? saved.version > 0 : saved.version !== draft.version));

  useEffect(() => {
    if (!userId || !connected) return;
    const controller = new AbortController();
    const request = kind === 'document' ? remote.storyboard(userId, id, controller.signal) : remote.workspaceNote(userId, kind, id, controller.signal);
    void request.then(value => {
      if (!controller.signal.aborted) { setSaved(previous => previous && previous.version > value.version ? previous : value); setError(''); }
    }).catch(e => { if (!controller.signal.aborted) setError(explain(e)); });
    return () => controller.abort();
  }, [userId, connected, id, kind, reload]);

  function edit(next?: StoryboardNote) {
    setDraft(next);
    try {
      if (next) localStorage.setItem(draftKey, JSON.stringify(next));
      else localStorage.removeItem(draftKey);
      setVolatile(false);
    } catch { setVolatile(Boolean(next)); }
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !saved || !changed || conflict || (userId && !connected)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (!userId) {
        const latest = readNote(key) ?? emptyNote;
        if (latest.version !== saved.version) { setSaved(latest); return; }
      }
      const payload = { body: text, version: saved.version };
      const next = !userId ? { body: text, version: saved.version + 1 } : kind === 'document' ? await remote.saveStoryboard(userId, id, payload) : await remote.saveWorkspaceNote(userId, kind, id, payload);
      if (!userId) localStorage.setItem(key, JSON.stringify(next));
      setSaved(next); edit();
      setMessage(userId ? '계정에 메모를 저장했어요.' : '이 브라우저에 메모를 저장했어요.');
    } catch (e) {
      if (e instanceof WorkspaceError && e.code === 'conflict') setReload(n => n + 1);
      setError(userId ? explain(e) : '이 브라우저에 메모를 저장하지 못했어요.');
    } finally { setBusy(false); }
  }

  return <form className="mt-2 grid gap-2" onSubmit={save}>
    <p className={note}>{kind === 'project' ? `개별 글과 따로 전체 흐름을 적고 ${userId ? '계정에' : '이 브라우저에'} 보관해요.` : kind === 'document' ? `원고와 따로 ${userId ? '계정에' : '이 브라우저에'} 보관해요.` : `원고를 바꾸지 않고 인물 설정만 ${userId ? '계정에' : '이 브라우저에'} 보관해요.`}</p>
    <NoteField kind={kind} value={text} readOnly={busy} onChange={value => { edit({ body: value, version: draft?.version ?? saved?.version ?? -1 }); setMessage(''); }} />
    {userId && !connected && <p className={note}>연결되면 계정에 저장할 수 있어요. 임시 메모는 이 브라우저에 남아요.</p>}
    {changed && !conflict && !busy && !volatile && (connected || !userId) && saved && !error && <p className={note}>임시 메모를 남겼어요. 완료하려면 메모를 저장해 주세요.</p>}
    {userId && connected && !saved && !error && <p role="status" className={note}>저장된 메모를 불러오는 중이에요…</p>}
    {volatile && <p className="text-xs text-[#8a3428]" role="alert">임시 메모를 이 브라우저에 보관하지 못했어요. 화면을 닫기 전에 저장하거나 복사해 주세요.</p>}
    {error && <div className="grid gap-1"><p className="text-xs text-[#8a3428]" role="alert">{error}</p>{userId && connected && !saved && <button type="button" className={secondary} onClick={() => setReload(n => n + 1)}>메모 다시 불러오기</button>}</div>}
    {conflict && saved && <div className="grid gap-2 border-t border-[#e9e4d7] pt-2">
      <p className={note} role="status">저장된 메모가 임시 메모와 달라요. 비교한 뒤 남길 메모를 선택해 주세요.</p>
      <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">저장된 메모 보기</summary><p className={`${note} whitespace-pre-wrap [overflow-wrap:anywhere]`}>{saved.body || '빈 메모예요.'}</p></details>
      <button type="button" className={secondary} onClick={() => { edit(); setError(''); }}>저장된 메모 사용</button>
      <button type="button" className={secondary} onClick={() => { edit({ body: text, version: saved.version }); setError(''); }}>내 메모 계속 편집</button>
    </div>}
    <button type="submit" className={secondary} disabled={busy || !saved || !changed || conflict || Boolean(userId && !connected)}>{busy ? '메모 저장 중…' : '메모 저장'}</button>
    <p role="status" className={message ? note : 'sr-only'}>{message}</p>
  </form>;
}
