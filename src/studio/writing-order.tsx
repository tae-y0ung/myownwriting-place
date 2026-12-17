import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useStudio, type Manuscript } from './store';
import { field, note, secondary } from './ui';

const orders = [
  ['recent', '최근 저장순'], ['oldest', '오래된 저장순'],
  ['title', '제목 가나다순'], ['title-desc', '제목 역순 (ㅎ→ㄱ)'], ['manual', '내 순서'],
] as const;
type Order = typeof orders[number][0];
const titles = new Intl.Collator('ko-KR', { numeric: true });
const currentOrder = (params: URLSearchParams) => orders.find(([id]) => id === params.get('sort'))?.[0] ?? 'recent';

function sortBy(items: Manuscript[], order: Order) {
  const byTitle = (a: Manuscript, b: Manuscript) => titles.compare(a.title, b.title);
  if (order === 'title' || order === 'title-desc') return [...items].sort(order === 'title' ? byTitle : (a, b) => byTitle(b, a));
  const dates = new Map(items.map(item => [item.id, Date.parse(item.savedAt)]));
  return [...items].sort((a, b) => {
    const first = dates.get(a.id) ?? NaN;
    const second = dates.get(b.id) ?? NaN;
    if (Number.isNaN(first)) return Number.isNaN(second) ? 0 : 1;
    if (Number.isNaN(second)) return -1;
    return order === 'oldest' ? first - second : second - first;
  });
}

function readOrder(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : [];
  } catch { return []; }
}

export function useWritingOrder(visible: Manuscript[]) {
  const { user, data } = useStudio();
  const [params] = useSearchParams();
  const order = currentOrder(params);
  const key = `mow.writing-order.v1.${user?.id ?? 'local'}`;
  const [saved, setSaved] = useState(() => readOrder(key));
  const [message, setMessage] = useState('');
  const manual = order === 'manual';
  const byId = new Map(visible.map(w => [w.id, w]));
  const global = manual ? [...new Set([...saved, ...sortBy(data.manuscripts, 'recent').map(w => w.id)])] : [];
  const rows = manual ? global.flatMap(id => { const w = byId.get(id); return w ? [w] : []; }) : sortBy(visible, order);

  function move(index: number, offset: -1 | 1) {
    const item = rows[index];
    const neighbor = rows[index + offset];
    if (!manual || !item || !neighbor) return;
    // Swap only the visible neighbors. Other projects keep their positions.
    const next = global.map(id => id === item.id ? neighbor.id : id === neighbor.id ? item.id : id);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(next);
      setMessage(`‘${item.title}’을 ${index + offset + 1}번째로 옮겼어요.`);
    } catch { setMessage('이 브라우저에 순서를 저장하지 못했어요.'); }
  }

  return { rows, manual, move, message };
}

export function WritingOrderPicker() {
  const [params, setParams] = useSearchParams();
  return <label className="grid max-w-full gap-1 text-xs font-semibold text-[#575448]">글 정렬
    <select className={field} name="sort" value={currentOrder(params)} onChange={e => {
      const next = new URLSearchParams(params);
      if (e.target.value === 'recent') next.delete('sort'); else next.set('sort', e.target.value);
      setParams(next, { preventScrollReset: true });
    }}>{orders.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
  </label>;
}

export function OrderHint({ message }: { message: string }) {
  return <div className="mb-3"><p className={note}>위로·아래로 눌러 표시 순서를 바꿀 수 있어요. 이 브라우저에 저장돼요.</p><p className="sr-only" role="status">{message}</p>{message.includes('저장하지 못했어요') && <p className="text-sm text-[#8a3428]">{message}</p>}</div>;
}

export function MoveWriting({ title, index, count, move }: { title: string; index: number; count: number; move: (offset: -1 | 1) => void }) {
  return <div role="group" aria-label={`${title} 순서 이동`} className="flex shrink-0 gap-1">
    <button className={`${secondary} min-w-11 !px-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-55`} type="button" aria-label={`${title} 위로`} aria-disabled={index === 0} onClick={() => move(-1)}>위로</button>
    <button className={`${secondary} min-w-11 !px-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-55`} type="button" aria-label={`${title} 아래로`} aria-disabled={index === count - 1} onClick={() => move(1)}>아래로</button>
  </div>;
}
