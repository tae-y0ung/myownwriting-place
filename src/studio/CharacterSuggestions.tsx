import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { explain, remote } from './remote';
import { useStudio } from './store';
import { note, secondary } from './ui';

type Candidate = { name: string; needsReview: boolean; source: { id: string; title: string } };
const suggestionKey = (project: string) => `mow.hidden-suggestions.v1.${project}`;

function readHidden(key: string): string[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(items)) return items.filter((item): item is string => typeof item === 'string');
  } catch { /* Storage can be unavailable. */ }
  return [];
}

export function CharacterSuggestions({ project, suggestions, register }: { project: string; suggestions: Map<string, Candidate>; register: (name: string) => Promise<void> }) {
  const { user, connected, busy } = useStudio();
  const userId = user?.id;
  const key = suggestionKey(project);
  const [hidden, setHidden] = useState<string[] | undefined>(() => userId ? undefined : readHidden(key));
  const [reload, setReload] = useState(0);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [last, setLast] = useState<{ key: string; name: string; hidden: boolean }>();

  useEffect(() => {
    if (!userId || !connected) return;
    const controller = new AbortController();
    void remote.hiddenSuggestions(userId, project, controller.signal).then(items => {
      if (!controller.signal.aborted) { setHidden(items); setError(''); }
    }).catch(e => { if (!controller.signal.aborted) setError(explain(e)); });
    return () => controller.abort();
  }, [project, userId, connected, reload]);

  async function change(candidateKey: string, name: string, hide: boolean) {
    if (working || !hidden || (userId && !connected)) return;
    setWorking(true); setError('');
    try {
      if (userId) setHidden(await remote.setSuggestionHidden(userId, project, candidateKey, hide));
      else {
        const current = new Set(readHidden(key));
        if (hide) current.add(candidateKey); else current.delete(candidateKey);
        const next = [...current];
        localStorage.setItem(key, JSON.stringify(next)); setHidden(next);
      }
      setLast({ key: candidateKey, name, hidden: hide });
    } catch (e) { setError(userId ? explain(e) : '이 브라우저에 변경을 저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setWorking(false); }
  }

  const hiddenKeys = new Set(hidden);
  const visible = [...suggestions].filter(([candidate]) => !hiddenKeys.has(candidate));
  const disabled = busy || working || Boolean(userId && !connected);
  return <section className="border-t border-[#e9e4d7] p-5" aria-labelledby="character-suggestions">
    <h2 id="character-suggestions" className="mb-1 text-lg font-bold">AI가 찾은 이름</h2>
    <p className={note}>원고를 확인한 뒤 인물을 추가하거나, 필요 없는 추천을 지울 수 있어요.</p>
    {last && <div className="mt-2 flex flex-wrap items-center gap-2"><p role="status" className={note}>{last.hidden ? `‘${last.name}’ 추천을 지웠어요.` : `‘${last.name}’ 추천을 다시 표시해요.`}</p>{last.hidden && <button type="button" className={secondary} disabled={disabled} onClick={() => void change(last.key, last.name, false)}>되돌리기</button>}</div>}
    {error && <p role="alert" className="mt-2 text-sm text-[#8a3428]">{error}</p>}
    {!hidden ? userId && !connected ? <p className={note}>연결되면 추천 목록을 불러와요.</p> : error ? <button type="button" className={`${secondary} mt-2`} onClick={() => { setError(''); setReload(n => n + 1); }}>추천 다시 불러오기</button> : <p role="status" className={note}>추천 목록을 불러오는 중이에요…</p>
      : visible.length ? <ul className="mt-2 divide-y divide-[#e9e4d7]">{visible.map(([candidateKey, candidate]) => <li key={candidateKey} className="flex flex-wrap items-center justify-between gap-2 py-2 [content-visibility:auto]">
        <div className="min-w-0"><strong className="[overflow-wrap:anywhere]">{candidate.name}</strong> <span className={note}>{candidate.needsReview ? '확인 필요' : '등장인물 제안'}</span><br /><Link to={`/writing/${candidate.source.id}`} className={`${note} inline-flex min-h-11 items-center underline`}>{candidate.source.title}</Link></div>
        <div className="flex flex-wrap gap-2"><button type="button" className={secondary} disabled={disabled} aria-label={`${candidate.name} 이름 확인 후 추가`} onClick={() => void register(candidate.name)}>확인 후 추가</button><button type="button" className={`${secondary} !text-[#8a3428]`} disabled={disabled} aria-label={`${candidate.name} 추천 지우기`} onClick={() => void change(candidateKey, candidate.name, true)}>추천 지우기</button></div>
      </li>)}</ul> : <p className={`mt-2 ${note}`}>표시할 추천이 없어요.</p>}
  </section>;
}
