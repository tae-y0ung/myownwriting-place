import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { codeOf, explain, remote, type RenameBatch, type RenameExample, type RenameInput, type RenamePreview, type RenameScope } from './remote';
import { formatSaved, useStudio } from './store';
import { action, field, Icon, note, secondary, surface } from './ui';

const scopeLabels: Record<RenameScope, string> = { current: '현재 글만 변경', selected: '선택한 글만 변경', project: '프로젝트 전체 글 변경' };
const total = (item: { titleCount: number; bodyCount: number }) => item.titleCount + item.bodyCount;
type Review = { input: RenameInput; preview: RenamePreview; operation: string };

function Examples({ label, values }: { label: string; values: RenameExample[] }) {
  if (!values.length) return null;
  const unique = [...new Map(values.map(value => [JSON.stringify(value), value])).values()];
  return <div className="mt-3"><h4 className="mb-1 text-xs font-bold text-[#505941]">{label}</h4><div className="grid gap-2">{unique.map((value, index) => <div key={index} className="rounded-md bg-[#f7f4ec] px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]"><p><span className="mr-2 font-semibold text-[#783d32]">변경 전</span>{value.before}</p><p><span className="mr-2 font-semibold text-[#405032]">변경 후</span>{value.after}</p></div>)}</div></div>;
}

export function RenamePanel({ projectId, currentId }: { projectId: string; currentId?: string }) {
  const { user, data, connected, draftStorage, pending, refresh } = useStudio();
  const userId = user?.id;
  const writings = data.manuscripts.filter(doc => doc.projectId === projectId && doc.version);
  const current = writings.find(doc => doc.id === currentId);
  const [scope, setScope] = useState<RenameScope>(current ? 'current' : 'project');
  const [oldName, setOldName] = useState('');
  const [newName, setNewName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Review>();
  const [history, setHistory] = useState<RenameBatch[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyBusy, setHistoryBusy] = useState(true);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [restoreId, setRestoreId] = useState<string>();
  const [working, setWorking] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void remote.renameHistory(userId, projectId, controller.signal).then(items => { if (!controller.signal.aborted) { setHistory(items); setHistoryError(''); } })
      .catch(e => { if (!controller.signal.aborted) setHistoryError(explain(e)); })
      .finally(() => { if (!controller.signal.aborted) setHistoryBusy(false); });
    return () => controller.abort();
  }, [userId, projectId, historyVersion]);

  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review?.operation]);

  const localBlock = (ids: string[]) => pending > 0 || ids.some(id => draftStorage.read(id));
  const notify = (text = '') => { setError(''); setMessage(text); };

  async function preview(event: FormEvent) {
    event.preventDefault();
    if (!userId || working) return;
    const names = [oldName, newName].map(name => name.trim().normalize('NFC'));
    if (names.some(name => !/^[\p{L}][\p{L}\p{N} .’'·-]*$/u.test(name)) || names[0] === names[1]) {
      setError('서로 다른 이름을 입력해 주세요. 이름에는 글자, 숫자, 공백, 일부 이름 구두점만 쓸 수 있어요.'); return;
    }
    const documentIds = scope === 'current' && current ? [current.id] : scope === 'selected' ? selected : [];
    const input: RenameInput = { projectId, scope, documentIds, oldName: names[0], newName: names[1] };
    notify(); setWorking('preview');
    try { setReview({ input, preview: await remote.renamePreview(userId, input), operation: crypto.randomUUID() }); }
    catch (e) { setError(explain(e)); }
    finally { setWorking(''); }
  }

  async function more(id: string) {
    if (!userId || !review || working) return;
    const doc = review.preview.documents.find(item => item.id === id);
    if (!doc) return;
    setWorking(id); notify();
    try {
      const result = await remote.renamePreview(userId, { ...review.input, focus: id, offset: doc.bodyExamples.length });
      if (result.fingerprint !== review.preview.fingerprint) throw new Error('changed');
      const extra = result.documents[0]?.bodyExamples ?? [];
      setReview({ ...review, preview: { ...review.preview, documents: review.preview.documents.map(item => item.id === id ? { ...item, bodyExamples: [...item.bodyExamples, ...extra] } : item) } });
    } catch (e) {
      setError(e instanceof Error && e.message === 'changed' ? '대상 글이 바뀌었어요. 미리보기를 닫고 다시 확인해 주세요.' : explain(e));
    } finally { setWorking(''); }
  }

  async function apply() {
    if (!userId || !review || working || !review.preview.count) return;
    const changed = review.preview.documents.filter(item => total(item) > 0);
    if (localBlock(changed.map(item => item.id))) { setError('임시 원고나 저장 대기 중인 글이 있어요. 먼저 저장한 뒤 다시 확인해 주세요.'); return; }
    setWorking('apply'); notify();
    try {
      await remote.renameApply(userId, { ...review.input, fingerprint: review.preview.fingerprint, operation: review.operation });
      setReview(undefined); setHistoryBusy(true); setHistoryVersion(n => n + 1);
      notify(`저장된 글 ${changed.length.toLocaleString('ko-KR')}편에서 ${review.preview.count.toLocaleString('ko-KR')}곳을 변경했어요.`);
      await refresh();
      formHeading.current?.focus();
    } catch (e) {
      if (codeOf(e) === 'conflict') { setReview(undefined); void refresh(); }
      setError(codeOf(e) === 'conflict' ? '미리보기 이후 대상 글이 바뀌었어요. 아무 글도 변경하지 않았어요. 다시 미리보기를 열어 주세요.' : explain(e));
    } finally { setWorking(''); }
  }

  async function restore(batch: RenameBatch) {
    if (!userId || working) return;
    if (localBlock(batch.changes.map(item => item.id))) { setError('임시 원고나 저장 대기 중인 글이 있어요. 먼저 저장해 주세요.'); return; }
    setWorking('restore'); notify();
    try {
      await remote.renameRestore(userId, batch.id);
      setRestoreId(undefined); setHistoryBusy(true); setHistoryVersion(n => n + 1);
      notify(`글 ${batch.changes.length.toLocaleString('ko-KR')}편을 변경 전 상태로 복구했어요.`);
      await refresh();
    } catch (e) {
      const conflict = ['conflict','duplicate'].includes(codeOf(e));
      setError(conflict ? '변경 이후 대상 글이나 등록 이름이 바뀌었어요. 나중에 저장한 내용을 보호하기 위해 아무것도 복구하지 않았어요.' : explain(e));
    } finally { setWorking(''); }
  }

  return <section id="name-rename" className={`${surface} mb-5 max-w-3xl p-5 sm:p-6`} aria-labelledby="name-rename-heading">
    <h2 id="name-rename-heading" tabIndex={-1} ref={formHeading} className="flex scroll-mt-6 items-center gap-2 text-lg font-bold"><Icon name="pen" size={18} /> 원고에서 이름 일괄 변경</h2>
    <p className={`mt-1 ${note}`}>저장된 제목과 본문에서 이름과 조사를 바꿔요. 다른 단어 안에 들어간 이름은 건드리지 않아요.</p>
    {!userId ? <p className={`mt-3 ${note}`}><Link to="/settings" className="font-semibold underline">로그인</Link>한 뒤 프로젝트의 저장된 글에서 사용할 수 있어요.</p> : <>
      {current && <Link to={`/writing/${current.id}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-[#505941] underline">글 편집으로 돌아가기</Link>}
      {!review ? <form onSubmit={preview} className="mt-4 grid gap-4" aria-label="이름 일괄 변경 조건">
        <fieldset disabled={Boolean(working)} className="grid gap-3 sm:grid-cols-2"><legend className="sr-only">변경할 이름</legend>
          <label className="grid gap-1 text-sm font-semibold">기존 이름 *<input name="old-name" required autoComplete="off" maxLength={80} className={field} placeholder="예: 민수…" value={oldName} onChange={e => setOldName(e.target.value)} /></label>
          <label className="grid gap-1 text-sm font-semibold">변경할 이름 *<input name="new-name" required autoComplete="off" maxLength={80} className={field} placeholder="예: 도윤…" value={newName} onChange={e => setNewName(e.target.value)} /></label>
        </fieldset>
        <fieldset disabled={Boolean(working)}><legend className="mb-1 text-sm font-bold">변경 범위</legend><div className="flex flex-wrap gap-x-5">
          {(['current','project','selected'] as const).map(value => <label key={value} className="flex min-h-11 items-center gap-2 text-sm has-disabled:opacity-60"><input name="rename-scope" type="radio" className="size-4 accent-[#505941]" value={value} checked={scope === value} disabled={value === 'current' && !current} onChange={() => setScope(value)} />{scopeLabels[value]}</label>)}
        </div>{current && scope === 'current' && <p className={`${note} break-words`}>{current.title}</p>}{!current && <p className={note}>한 글만 바꾸려면 글 편집 화면에서 이 기능을 열 수도 있어요.</p>}</fieldset>
        {scope === 'selected' && <fieldset disabled={Boolean(working)} className="max-h-56 overflow-y-auto rounded-lg border border-[#e9e4d7] px-3 pb-2"><legend className="px-1 text-sm font-bold">변경할 글 선택</legend>{writings.map(doc => <label key={doc.id} className="flex min-h-11 items-center gap-2 border-b border-[#eee8df] text-sm last:border-0"><input type="checkbox" name="rename-documents" value={doc.id} className="size-4 shrink-0 accent-[#505941]" checked={selected.includes(doc.id)} onChange={e => setSelected(values => e.target.checked ? [...values,doc.id] : values.filter(id => id !== doc.id))} /><span className="min-w-0 [overflow-wrap:anywhere]">{doc.title}</span></label>)}</fieldset>}
        {!writings.length && <p className={note}>이 프로젝트에 저장된 글이 없어요.</p>}
        <button className={`${action} justify-self-start`} disabled={!connected || Boolean(working) || !writings.length || (scope === 'selected' && !selected.length)}>{working === 'preview' ? '미리보기 준비 중…' : '변경 미리보기'}</button>
      </form> : <div className="mt-4 rounded-lg border border-[#d9dfcf] bg-[#fafbf5] p-4" aria-label="변경 미리보기">
        <h3 tabIndex={-1} ref={reviewHeading} className="font-bold [overflow-wrap:anywhere]">{review.input.oldName} → {review.input.newName}</h3>
        <p className={`mt-1 ${note}`}>{scopeLabels[review.input.scope]} · 대상 글 {review.preview.documents.length.toLocaleString('ko-KR')}편 · 예상 변경 {review.preview.count.toLocaleString('ko-KR')}곳</p>
        <p className={`mt-1 ${note}`}>문장은 변경 위치별로 보여 줘요. 긴 문장은 일부만 표시돼요.</p>
        <ul className="mt-2 divide-y divide-[#e3e6da]">{review.preview.documents.map(doc => <li key={doc.id} className="py-2 [overflow-wrap:anywhere]">{total(doc) ? <details open={review.preview.documents.length === 1}><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">{doc.title} <span className={note}>· 제목 {doc.titleCount.toLocaleString('ko-KR')}곳, 본문 {doc.bodyCount.toLocaleString('ko-KR')}곳</span></summary><Examples label="제목" values={doc.titleExamples} /><Examples label="본문" values={doc.bodyExamples} />{doc.bodyExamples.length < doc.bodyCount && <button type="button" className={`${secondary} mt-2`} disabled={Boolean(working)} onClick={() => void more(doc.id)}>{working === doc.id ? '불러오는 중…' : '변경 문장 더 보기'}</button>}</details> : <p className="py-2 text-sm">{doc.title} <span className={note}>· 변경 없음</span></p>}</li>)}</ul>
        {!review.preview.count && <p className={`mt-2 ${note}`}>선택한 범위에 바꿀 수 있는 이름이 없어요.</p>}
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={action} disabled={!review.preview.count || Boolean(working) || !connected} onClick={() => void apply()}>{working === 'apply' ? '원고 변경 중…' : '확인하고 원고 변경'}</button><button type="button" className={secondary} disabled={Boolean(working)} onClick={() => { setReview(undefined); notify('변경을 취소했어요. 원고는 그대로예요.'); formHeading.current?.focus(); }}>변경 취소</button></div>
      </div>}
      <p role="status" className={`mt-2 ${note}`}>{message}</p>{error && <p role="alert" className="mt-2 text-sm leading-relaxed text-[#873e31]">{error}</p>}
      <div className="mt-5 border-t border-[#e9e4d7] pt-4"><h3 className="font-bold">일괄 변경 이력과 복구</h3>
        {historyBusy ? <p role="status" className={note}>변경 이력을 불러오는 중이에요…</p> : historyError ? <div><p role="alert" className={note}>{historyError}</p><button type="button" className={secondary} onClick={() => { setHistoryBusy(true); setHistoryVersion(n => n + 1); }}>이력 다시 불러오기</button></div> : history.length ? <ul className="mt-1 divide-y divide-[#e9e4d7]">{history.map(batch => <li key={batch.id} className="py-2"><details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold [overflow-wrap:anywhere]">{batch.oldName} → {batch.newName} <span className={note}>· {batch.restoredAt ? '복구 완료' : `글 ${batch.changes.length.toLocaleString('ko-KR')}편`} · {formatSaved(batch.changedAt)}</span></summary><p className={note}>{scopeLabels[batch.scope]}</p><ul className="mt-1 space-y-1">{batch.changes.map(doc => <li key={doc.id} className={`[overflow-wrap:anywhere] ${note}`}>{doc.title} · {total(doc).toLocaleString('ko-KR')}곳</li>)}</ul>{batch.restoredAt ? <p className={`mt-1 ${note}`}>{formatSaved(batch.restoredAt)}에 복구했어요.</p> : restoreId === batch.id ? <div className="mt-3"><p className={note}>위 글을 모두 변경 직전 상태로 복구해요. 이후에 다시 저장한 글이 있으면 복구하지 않아요.</p><div className="mt-2 flex flex-wrap gap-2"><button className={action} type="button" disabled={Boolean(working) || !connected || Boolean(review)} onClick={() => void restore(batch)}>{working === 'restore' ? '복구 중…' : '확인하고 원본 복구'}</button><button className={secondary} type="button" disabled={Boolean(working)} onClick={() => setRestoreId(undefined)}>복구 취소</button></div></div> : <button className={`${secondary} mt-2`} type="button" disabled={Boolean(working) || Boolean(review)} onClick={() => { setRestoreId(batch.id); notify(); }}>변경 전으로 복구</button>}</details></li>)}</ul> : <p className={note}>아직 일괄 변경 기록이 없어요.</p>}
      </div>
    </>}
  </section>;
}
