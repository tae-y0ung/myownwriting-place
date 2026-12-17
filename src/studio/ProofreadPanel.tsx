import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router';
import { explain, remote, type ProofSuggestion } from './remote';
import { action, note, secondary } from './ui';

type Check = { excerpt: string; start: number; end: number };
export function ProofreadPanel({ input, userId, available, content }: { input: RefObject<HTMLTextAreaElement | null>; userId?: string; available: boolean; content: string }) {
  const [check, setCheck] = useState<Check>();
  const [result, setResult] = useState<ProofSuggestion[] | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  const current = !check || content.slice(check.start, check.end) === check.excerpt;

  function prepare() {
    const body = input.current;
    if (!body) return;
    const start = body.selectionStart === body.selectionEnd ? 0 : body.selectionStart;
    const end = body.selectionStart === body.selectionEnd ? body.value.length : body.selectionEnd;
    if (end - start > 2000) { setError('긴 원고는 본문에서 검사할 부분을 2,000자 이하로 선택해 주세요.'); return; }
    const excerpt = body.value.slice(start, end);
    if (!excerpt.trim()) { setError('검사할 본문을 입력하거나 선택해 주세요.'); return; }
    setError(''); setCheck({ start, end, excerpt });
  }

  async function run() {
    if (!userId || !check || request.current || !current) return;
    const controller = new AbortController();
    request.current = controller; setBusy(true); setError('');
    try {
      const value = await remote.proofread(userId, check.excerpt, controller.signal);
      if (!controller.signal.aborted) setResult(value.suggestions);
    } catch (e) { if (!controller.signal.aborted) setError(explain(e)); }
    finally { if (!controller.signal.aborted) { request.current = null; setBusy(false); } }
  }

  return <section className="border-t border-[#ece6d8] px-4 py-3 sm:px-6" aria-label="AI 맞춤법 검사">
    {!userId ? <p className={note}><Link to="/settings" className="font-semibold underline">로그인</Link>하면 AI 맞춤법 검사를 사용할 수 있어요.</p> : <>
      {!check ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button className={secondary} type="button" onClick={prepare} disabled={!available}>AI 맞춤법 검사</button><p className={note}>선택한 구간만, 선택하지 않으면 본문 전체를 검사해요. 최대 2,000자예요.</p></div> : <>
        <p className={note}>검사할 본문 {check.excerpt.length.toLocaleString('ko-KR')}자를 외부 AI에 보내요. 맞춤법과 띄어쓰기 후보만 보여 주며 원고는 바뀌지 않아요. 제안은 틀릴 수 있어요.</p>
        {!current && <p role="status" className={`mt-1 ${note}`}>검사할 구간이 달라졌어요. 닫고 다시 선택해 주세요.</p>}
        {busy && <p role="status" className={`mt-1 ${note}`}>맞춤법과 띄어쓰기를 살펴보고 있어요…</p>}
        {result && <div className="mt-2" aria-live="polite"><h2 className="font-semibold">{result.length ? `교정 후보 ${result.length}개` : '교정 후보를 찾지 못했어요.'}</h2>{result.length > 0 && <ul className="mt-1 divide-y divide-[#e6e0d2]">{result.map(item => <li key={item.before} className="py-2 text-sm [overflow-wrap:anywhere]"><span className="mr-2 text-[#676451]">{item.kind}</span><span className="whitespace-pre-wrap">{item.before}</span> <span aria-hidden="true">→</span> <span className="sr-only">교정 제안:</span><strong className="whitespace-pre-wrap">{item.after}</strong></li>)}</ul>}</div>}
        <div className="mt-2 flex flex-wrap gap-2">{!result && <button className={action} type="button" onClick={() => void run()} disabled={!available || !current || busy}>{error ? '검사 다시 시도' : '선택한 범위 검사하기'}</button>}<button type="button" className={secondary} onClick={() => { request.current?.abort(); request.current = null; setCheck(undefined); setResult(undefined); setError(''); setBusy(false); }}>{busy ? '검사 닫기' : '닫기'}</button></div>
      </>}
      {error && <p role="alert" className="mt-2 text-sm text-[#873e31]">{error}</p>}
    </>}
  </section>;
}
