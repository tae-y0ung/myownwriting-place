import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { codeOf, explain, remote, WorkspaceError, type AiOverview, type AnalysisRun, type Profile } from './remote';
import { attachStoryboard, stageStoryboard } from './note-storage';

export type Project = { id: string; title: string; description: string; sample?: boolean };
export type Manuscript = { id: string; projectId: string; title: string; body: string; savedAt: string; version?: number; sample?: boolean };
export type Draft = Pick<Manuscript, 'projectId' | 'title' | 'body'>;
export type Character = { id: string; projectId: string; name: string };
export type Analysis = { id: string; version: number; names: string[]; summary: string; state: 'ready' | 'running' | 'failed' };
export type History = { id: string; projectId: string; oldName: string; newName: string; changedAt: string; changes: { id: string; title: string; titleCount: number; bodyCount: number; beforeVersion?: number; afterVersion?: number }[] };
export type StudioData = {
  projects: Project[]; manuscripts: Manuscript[]; characters: Character[];
  projectSummaries: Record<string, string>; episodeSummaries: Record<string, string>;
  analyses: Record<string, Analysis>; history: History[];
};

const key = 'mow.workspace.v1';
const sample: StudioData = {
  projects: [
    { id: 'summer', title: '여름의 끝에서', description: '한 통의 편지에서 시작되는, 작은 바닷마을로의 여행.', sample: true },
    { id: 'fragments', title: '짧은 이야기들', description: '잊고 싶지 않은 장면과 문장들을 모아 둔 노트.', sample: true },
  ],
  manuscripts: [
    { id: 'demo-1', projectId: 'summer', title: '1화. 비가 내리는 정류장', body: '비는 버스가 떠난 뒤에야 세차게 내렸다. 서윤은 정류장 벤치에 앉아, 우산 대신 가방 속에서 낡은 편지 한 장을 꺼냈다.\n\n봉투에는 이름도 주소도 없었다. 다만 작은 글씨로, 여름이 끝나기 전이라는 말이 적혀 있었다.', savedAt: '', sample: true },
    { id: 'demo-2', projectId: 'summer', title: '2화. 봉투 안의 지도', body: '도하는 봉투를 뒤집고는 조심스레 접힌 종이를 꺼냈다. 지도 구석에는 오래된 등대가 작게 그려져 있었다.\n\n“여기부터 가 보면 어때?” 그가 서윤에게 물었다.', savedAt: '', sample: true },
    { id: 'demo-3', projectId: 'fragments', title: '밤의 창가에서', body: '창가에 남은 작은 불빛이 골목 끝까지 번졌다.', savedAt: '', sample: true },
  ],
  characters: [{ id: 'sample-seoyun', projectId: 'summer', name: '서윤' }, { id: 'sample-doha', projectId: 'summer', name: '도하' }],
  projectSummaries: { summer: '서윤은 오래된 편지와 지도를 따라 바닷마을로 향한다.' },
  episodeSummaries: { 'demo-1': '빗속 정류장에서 서윤이 오래된 편지를 펼친다.', 'demo-2': '도하와 서윤은 지도에 표시된 등대를 찾아가기로 한다.' },
  analyses: {}, history: [],
};

type Command =
  | { kind: 'createProject' | 'editProject'; id: string; title: string; description: string }
  | { kind: 'deleteProject'; id: string; documentCount: number }
  | { kind: 'addCharacter' | 'removeCharacter'; id: string; projectId: string; name?: string }
  | { kind: 'renameCharacter'; id: string; projectId: string; name: string; oldName: string; bulk: false }
  | { kind: 'saveSummary'; id: string | null; projectId: string | null; summary: string };
type DraftRecord = Draft & { baseVersion?: number };
type Job = Draft & { id: string; version: number; mutation: string; analyze: boolean; slot: string };
type SaveState = { kind: 'saving' | 'queued' | 'saved' | 'error' | 'conflict'; message?: string; doc?: Manuscript };
type AnalysisState = { kind: 'running' | 'failed'; message?: string };
const blankAi: AiOverview = { automatic: false, documents: {}, projects: {} };
type Account = { user: Profile | null; checking: boolean; authError: string; login: (email: string, password: string) => Promise<void>; signup: (email: string, password: string, penName: string) => Promise<void>; savePenName: (penName: string) => Promise<void>; logout: () => Promise<void> };

const empty: StudioData = { projects: [], manuscripts: [], characters: [], projectSummaries: {}, episodeSummaries: {}, analyses: {}, history: [] };
const lastAccount = 'mow.active-account.v1';
function read<T>(item: string): T | undefined { try { return JSON.parse(localStorage.getItem(item) ?? 'null') ?? undefined; } catch { return undefined; } }
function write(item: string, value: unknown) { localStorage.setItem(item, JSON.stringify(value)); }
function remove(item: string) { try { localStorage.removeItem(item); } catch { /* Do not discard in-memory state. */ } }
const storageKey = (userId?: string) => userId ? `mow.account.v1.${userId}` : key;
const sameDraft = (a: Draft, b: Draft) => a.title.trim() === b.title.trim() && a.body === b.body && a.projectId === b.projectId;
const jobKey = (scope: string, slot: string) => `${scope}.pending.${slot}`;
function readJobs(scope: string) {
  const jobs: Record<string, Job> = {};
  try {
    const prefix = jobKey(scope, '');
    for (const item of Object.keys(localStorage)) {
      if (!item.startsWith(prefix)) continue;
      const job = read<Job>(item);
      if (job) jobs[job.slot] = job;
    }
  } catch { /* Online saves still work when local storage is unavailable. */ }
  return jobs;
}

function localDrafts(scope: string) {
  return {
    read: (id: string) => read<DraftRecord>(`${scope}.draft.${id}`),
    write: (id: string, draft: DraftRecord) => write(`${scope}.draft.${id}`, draft),
    remove: (id: string) => remove(`${scope}.draft.${id}`),
  };
}

type Store = Account & {
  data: StudioData; error: string; loading: boolean; online: boolean; connected: boolean; busy: boolean; pending: number;
  update: (command: Command, change: (data: StudioData) => StudioData) => Promise<boolean>;
  draftStorage: ReturnType<typeof localDrafts>; saveStates: Record<string, SaveState>; analysisStates: Record<string, AnalysisState>;
  saveWriting: (slot: string, draft: Draft, version: number, analyze: boolean, copy?: boolean) => Promise<void>;
  retry: (slot: string) => void; acknowledge: (slot: string) => void;
  ai: AiOverview; aiLoaded: boolean; setAutomatic: (enabled: boolean) => Promise<void>;
  analyzeWriting: (doc: Manuscript, retry?: boolean) => Promise<AnalysisRun>;
  analyzeProject: (id: string, retry?: boolean) => Promise<AnalysisRun>;
  refresh: () => Promise<void>;
};
const Studio = createContext<Store | null>(null);
export function StudioProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(() => read<Profile>(lastAccount) ?? null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState('');
  useEffect(() => {
    let active = true;
    let generation = 0;
    const check = () => {
      const run = ++generation;
      void remote.profile().then(({ user: confirmed }) => {
        if (!active || run !== generation) return;
        setUser(confirmed); setAuthError('');
        if (!confirmed) remove(lastAccount);
        else try { write(lastAccount, confirmed); } catch { /* Offline identity is optional. */ }
      }).catch(e => {
        if (!active || run !== generation) return;
        if (codeOf(e) === 'session') { setUser(null); remove(lastAccount); }
        else setAuthError(explain(e));
      }).finally(() => { if (active && run === generation) setChecking(false); });
    };
    const syncAccount = (e: StorageEvent) => {
      if (e.key !== lastAccount) return;
      if (!e.newValue) { ++generation; setUser(null); setChecking(false); setAuthError(''); return; }
      setUser(null); setChecking(true); check();
    };
    check();
    window.addEventListener('storage', syncAccount);
    return () => { active = false; window.removeEventListener('storage', syncAccount); };
  }, []);
  function openAccount(signedIn: Profile) {
    try { write(lastAccount, signedIn); } catch { /* This session can still save online. */ }
    setUser(signedIn); setAuthError('');
  }
  async function logout() {
    await remote.logout();
    if (user) remove(`${storageKey(user.id)}.cache`);
    remove(lastAccount); setUser(null); setAuthError('');
  }
  return <Workspace key={user?.id ?? 'local'} account={{ user, checking, authError, logout,
    login: async (email, password) => openAccount((await remote.login(email, password)).user),
    signup: async (email, password, penName) => openAccount((await remote.signup(email, password, penName)).user),
    savePenName: async name => {
      if (!user) throw new WorkspaceError('session');
      const { user: updated } = await remote.setPenName(user.id, name);
      if (read<Profile>(lastAccount)?.id === updated.id) {
        try { write(lastAccount, updated); } catch { /* Offline identity is optional. */ }
      }
      setUser(previous => previous?.id === updated.id ? updated : previous);
    },
  }}>{children}</Workspace>;
}

function Workspace({ account, children }: { account: Account; children: ReactNode }) {
  const userId = account.user?.id;
  const scope = storageKey(userId);
  const draftStorage = useMemo(() => localDrafts(scope), [scope]);
  const [data, setData] = useState<StudioData>(() => {
    const previous = read<StudioData>(userId ? `${scope}.cache` : scope);
    return previous ? { ...previous, history: previous.history ?? [] } : userId ? empty : sample;
  });
  const current = useRef(data);
  const [error, setError] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(Boolean(userId && !read(`${scope}.cache`)));
  const [busy, setBusy] = useState(false);
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>(() => Object.fromEntries(Object.keys(readJobs(scope)).map(slot => [slot, { kind: 'queued' }])));
  const [analysisStates, setAnalysisStates] = useState<Record<string, AnalysisState>>({});
  const [ai, setAi] = useState(blankAi);
  const [aiLoaded, setAiLoaded] = useState(false);
  const aiRevision = useRef(0);
  const aiPreferenceBusy = useRef(false);
  const deferred = useRef(0);
  const [pending, setPending] = useState(() => Object.keys(readJobs(scope)).length);
  const alive = useRef(false);
  const epoch = useRef(0);
  const lock = useRef(false);
  const activeJobs = useRef(new Set<string>());
  const activeAnalyses = useRef(new Set<string>());
  const jobMemory = useRef<Record<string, Job>>({});
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const apply = useCallback((next: StudioData) => {
    if (!alive.current) return;
    if (userId) { try { write(`${scope}.cache`, next); } catch { /* Remote save still succeeded. */ } }
    current.current = next;
    setData(next);
  }, [scope, userId]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!userId || lock.current || activeJobs.current.size) return;
    const revision = ++epoch.current;
    try {
      const fresh = await remote.workspace(userId, signal);
      if (!signal?.aborted && alive.current && epoch.current === revision) { apply(fresh); setError(''); }
    } catch (e) {
      if (alive.current && !signal?.aborted && epoch.current === revision) setError(explain(e));
    } finally { if (alive.current && !signal?.aborted) setLoading(false); }
  }, [userId, apply]);

  async function update(command: Command, change: (previous: StudioData) => StudioData) {
    if (lock.current) return false;
    lock.current = true;
    epoch.current++;
    setBusy(true);
    try {
      if (userId && !navigator.onLine) throw new WorkspaceError('unavailable');
      const next = userId ? await remote.write(userId, command) : change(current.current);
      if (!alive.current) return false;
      if (!userId) write(scope, next);
      apply(next);
      setError('');
      return true;
    } catch (e) {
      if (alive.current) setError(userId ? explain(e) : '저장하지 못했어요. 브라우저의 저장 공간을 확인해 주세요.');
      return false;
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  }

  const refreshAi = useCallback(async (signal?: AbortSignal) => {
    if (!userId || !navigator.onLine || aiPreferenceBusy.current) return;
    const revision = ++aiRevision.current;
    try {
      const overview = await remote.aiOverview(userId, signal);
      if (alive.current && !signal?.aborted && aiRevision.current === revision) { setAi(previous => JSON.stringify(previous) === JSON.stringify(overview) ? previous : overview); setAiLoaded(true); }
      return overview;
    } catch { /* Keep previous results when disconnected. */ }
  }, [userId]);

  async function setAutomatic(enabled: boolean) {
    if (!userId || aiPreferenceBusy.current) return;
    aiRevision.current++;
    aiPreferenceBusy.current = true;
    try {
      const automatic = await remote.aiPreference(userId, enabled);
      if (alive.current) setAi(previous => ({ ...previous, automatic }));
    } finally { aiPreferenceBusy.current = false; }
    void refreshAi();
  }

  const runAi = useCallback(async (id: string, version: number | undefined, manual: boolean, retry = false): Promise<AnalysisRun> => {
    if (!userId || !alive.current) return { state: 'failed', error: 'session' };
    if (!navigator.onLine) return { state: 'failed', error: 'unavailable' };
    const tag = version ? `${id}:${version}` : id;
    if (activeAnalyses.current.has(tag)) return { state: 'running' };
    activeAnalyses.current.add(tag);
    setAnalysisStates(previous => ({ ...previous, [tag]: { kind: 'running' } }));
    try {
      const result = await remote.analyze(userId, { id, version, manual, retry }, !version);
      await refreshAi();
      if (alive.current) setAnalysisStates(previous => { const next = { ...previous }; delete next[tag]; return next; });
      return result;
    } catch (e) {
      deferred.current = Date.now() + (codeOf(e) === 'unavailable' ? 30000 : 0);
      await refreshAi();
      if (codeOf(e) === 'conflict') await refresh();
      if (alive.current) setAnalysisStates(previous => ({ ...previous, [tag]: { kind: 'failed', message: explain(e) } }));
      return { state: 'failed', error: codeOf(e) };
    } finally { activeAnalyses.current.delete(tag); }
  }, [userId, refresh, refreshAi]);

  const analyzeWriting = useCallback(async (doc: Manuscript, retry = false) => {
    return doc.version ? runAi(doc.id, doc.version, true, retry) : { state: 'idle' } as const;
  }, [runAi]);

  useEffect(() => {
    if (!userId || account.checking || !online) return;
    const controller = new AbortController();
    let polling = false;
    const syncAi = async () => {
      if (polling || document.visibilityState !== 'visible') return;
      polling = true;
      try {
        const overview = await refreshAi(controller.signal);
        if (controller.signal.aborted || !overview?.automatic || aiPreferenceBusy.current || activeAnalyses.current.size || Date.now() < deferred.current) return;
        const doc = current.current.manuscripts.find(item => item.version && overview.documents[item.id]?.state === 'queued');
        if (doc?.version) void runAi(doc.id, doc.version, false);
        else if (!Object.values(overview.documents).some(status => status.state === 'running' || status.state === 'queued')) {
          const project = Object.entries(overview.projects).find(([, status]) => status.state === 'queued');
          if (project) void runAi(project[0], undefined, false);
        }
      } finally { polling = false; }
    };
    void syncAi();
    const timer = window.setInterval(syncAi, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [userId, account.checking, online, refreshAi, runAi]);

  const queue = useCallback(() => ({ ...readJobs(scope), ...jobMemory.current }), [scope]);
  const process = useCallback(async (job: Job) => {
    if (!userId || activeJobs.current.has(job.slot)) return;
    const draftRepo = localDrafts(scope);
    const status = (next: SaveState) => { if (alive.current) setSaveStates(state => ({ ...state, [job.slot]: next })); };
    const drop = () => {
      const all = queue();
      if (all[job.slot]?.mutation === job.mutation) delete jobMemory.current[job.slot];
      const item = jobKey(scope, job.slot);
      if (read<Job>(item)?.mutation === job.mutation) remove(item);
      if (alive.current) setPending(Object.keys(queue()).length);
    };
    if (!navigator.onLine) { status({ kind: 'queued' }); return; }
    epoch.current++;
    activeJobs.current.add(job.slot);
    status({ kind: 'saving' });
    let saved: Manuscript | undefined;
    try {
      const result = await remote.document(userId, job);
      saved = result;
      if (job.version === 0 && job.slot === 'new') await attachStoryboard(job.slot, result.id, userId);
      drop();
      const latest = draftRepo.read(job.slot);
      if (latest && sameDraft(latest, job)) draftRepo.remove(job.slot);
      else if (latest && latest.baseVersion === job.version) {
        try {
          draftRepo.write(result.id, { ...latest, baseVersion: result.version });
          if (job.slot !== result.id) draftRepo.remove(job.slot);
        } catch { /* Keep the newer draft in its original slot. */ }
      }
      if (alive.current) {
        const currentRow = current.current.manuscripts.find(d => d.id === result.id);
        if ((currentRow?.version ?? 0) <= (result.version ?? 0)) apply({ ...current.current, manuscripts: [result, ...current.current.manuscripts.filter(d => d.id !== result.id)] });
      }
      status({ kind: 'saved', doc: result });
    } catch (e) {
      const code = codeOf(e);
      if (code === 'unavailable') status({ kind: 'queued' });
      else { drop(); status({ kind: code === 'conflict' ? 'conflict' : 'error', message: explain(e) }); }
    } finally { activeJobs.current.delete(job.slot); }
    await refresh();
    if (saved && job.analyze && alive.current) await analyzeWriting(saved);
    else if (saved) void refreshAi();
  }, [userId, scope, queue, apply, refresh, refreshAi, analyzeWriting]);

  useEffect(() => {
    const controller = new AbortController();
    const sync = () => {
      setOnline(navigator.onLine);
      if (!navigator.onLine || !userId || account.checking) return;
      const jobs = Object.values(queue());
      if (jobs.length) for (const job of jobs) void process(job);
      else void refresh(controller.signal);
    };
    const offline = () => setOnline(false);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', sync);
    const visibility = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', visibility);
    const timer = window.setInterval(visibility, 30000);
    return () => {
      controller.abort(); window.clearInterval(timer);
      window.removeEventListener('online', sync); window.removeEventListener('offline', offline); window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [userId, account.checking, process, queue, refresh]);

  async function saveWriting(slot: string, draft: Draft, version: number, analyze: boolean, copy = false) {
    if (activeJobs.current.has(slot)) return;
    if (!userId) {
      const entry = { ...draft, title: draft.title.trim(), id: slot === 'new' || copy ? crypto.randomUUID() : slot, savedAt: new Date().toISOString() };
      try {
        const next = { ...current.current, manuscripts: [entry, ...current.current.manuscripts.filter(w => w.id !== entry.id)] };
        write(scope, next);
        if (!copy) stageStoryboard(slot, entry.id);
        apply(next); draftStorage.remove(slot);
        setSaveStates(state => ({ ...state, [slot]: { kind: 'saved', doc: entry } }));
      } catch { setSaveStates(state => ({ ...state, [slot]: { kind: 'error', message: '저장하지 못했어요. 브라우저의 저장 공간을 확인해 주세요.' } })); }
      return;
    }
    const jobs = queue();
    if (jobs[slot]) { await process(jobs[slot]); return; }
    const job = { ...draft, id: slot === 'new' || copy ? crypto.randomUUID() : slot, version: copy ? 0 : version, mutation: crypto.randomUUID(), analyze, slot };
    jobs[slot] = job;
    try { write(jobKey(scope, slot), job); }
    catch {
      if (!navigator.onLine) { setSaveStates(state => ({ ...state, [slot]: { kind: 'error', message: '이 브라우저에 재시도 요청을 보관하지 못했어요. 연결 후 다시 저장해 주세요.' } })); return; }
      jobMemory.current[slot] = job;
    }
    setPending(Object.keys(jobs).length);
    await process(job);
  }

  return <Studio.Provider value={{ ...account, data, error, loading, online, connected: Boolean(userId && online), busy, pending, update, draftStorage,
    saveStates, analysisStates, saveWriting, analyzeWriting, refresh, ai, aiLoaded, setAutomatic,
    analyzeProject: (id, retry) => runAi(id, undefined, true, retry),
    retry: slot => { const job = queue()[slot]; if (job) void process(job); },
    acknowledge: slot => setSaveStates(previous => { const next = { ...previous }; delete next[slot]; return next; }),
  }}>{children}</Studio.Provider>;
}
export function useStudio() {
  const store = useContext(Studio);
  if (!store) throw new Error('StudioProvider is missing');
  return store;
}

export const sortedWriting = (data: StudioData) => [...data.manuscripts].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
export const formatSaved = (value: string) => value ? dateTime.format(new Date(value)) : '예시 원고';
