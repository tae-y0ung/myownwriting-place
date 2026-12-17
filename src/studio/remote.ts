import type { Analysis, History, Manuscript, StudioData } from './store';

export type Profile = { id: string; email: string; createdAt: string; penName?: string };
export type StoryboardNote = { body: string; version: number };
export type AiResult = { id: string; summary: string; names: { name: string; needsReview: boolean }[]; current: boolean; updatedAt: string };
export type AiStatus = { state: 'idle' | 'queued' | 'running' | 'ready' | 'failed'; error: string | null; result: AiResult | null };
export type AiOverview = { automatic: boolean; documents: Record<string, AiStatus>; projects: Record<string, AiStatus> };
export type AnalysisRun = { state: AiStatus['state'] | 'off' | 'empty'; cached?: boolean; error?: string };
export type ProofSuggestion = { before: string; after: string; kind: '맞춤법' | '띄어쓰기' };
export type RenameScope = 'current' | 'selected' | 'project';
export type RenameInput = { projectId: string; scope: RenameScope; documentIds: string[]; oldName: string; newName: string };
export type RenameExample = { before: string; after: string };
type RenameChange = { id: string; title: string; titleCount: number; bodyCount: number };
export type RenamePreview = { fingerprint: string; count: number; documents: (RenameChange & { titleExamples: RenameExample[]; bodyExamples: RenameExample[] })[] };
export type RenameBatch = { id: string; oldName: string; newName: string; scope: RenameScope; changedAt: string; restoredAt: string | null; changes: RenameChange[] };
export type RemoteDocument = { id: string; project_id: string | null; title: string; body: string; last_saved_at: string; version: number };
type RemoteSummary = { id: string; project_id: string | null; document_id: string | null; summary: string; analysis_version: number; names: string[]; state: Analysis['state'] };
type RemoteHistory = { id: string; project_id: string; old_name: string; new_name: string; changes: History['changes']; changed_at: string };
type RemoteWorkspace = {
  projects: { id: string; title: string; description: string }[];
  manuscripts: RemoteDocument[];
  characters: { id: string; project_id: string; name: string }[];
  summaries: RemoteSummary[];
  history: RemoteHistory[];
};

export class WorkspaceError extends Error {
  constructor(readonly code: string) { super(code); }
}

const messages: Record<string, string> = {
  unavailable: '연결이 불안정해요. 잠시 뒤 다시 시도해 주세요.',
  session: '로그인이 만료됐어요. 다시 로그인해 주세요.', account: '다른 계정으로 바뀌었어요. 화면을 새로고침해 주세요.',
  credentials: '이메일이나 비밀번호를 확인해 주세요.', invalid: '입력 내용을 확인한 뒤 다시 시도해 주세요.',
  'email-unverified': '이전에 가입을 마치지 않은 계정이에요. 작업실 소유자에게 문의해 주세요.',
  'signup-password': '비밀번호는 10자 이상이어야 해요. 너무 길거나 쉽게 추측할 수 있는 비밀번호는 피해주세요.',
  'signup-existing': '이미 가입된 이메일이에요. 로그인해 주세요.',
  'pen-name': '필명은 줄바꿈 없이 40자 이하로 입력해 주세요.',
  conflict: '다른 기기에서 변경됐어요. 최신 내용을 확인한 뒤 다시 시도해 주세요.',
  duplicate: '이미 같은 이름이 있어요.', missing: '이미 삭제되었거나 찾을 수 없어요.',
  rate: '요청이 많아요. 잠시 뒤 다시 시도해 주세요.', forbidden: '이 계정으로는 접근할 수 없어요.',
  length: '글 제목은 200자, 본문은 100만 자까지 저장할 수 있어요.',
  'analysis-length': 'AI 분석은 내용이 있는 12만 자 이하 원고에서 사용할 수 있어요.',
  'analysis-failed': 'AI 분석을 완료하지 못했어요. 원고는 그대로 저장되어 있어요.',
  'analysis-unavailable': '지금은 AI에 연결할 수 없어요. 원고는 그대로 저장되어 있어요.',
  'proofread-failed': '검사를 완료하지 못했어요. 원고는 바뀌지 않았어요. 잠시 뒤 다시 시도해 주세요.',
  'proofread-length': '본문에서 2,000자 이하로 선택해 주세요.',
  'rename-length': '변경하면 일부 제목이나 본문이 저장 한도를 넘어가요. 변경할 이름을 줄여 다시 시도해 주세요. 어떤 글도 바뀌지 않았어요.',
};
export const codeOf = (e: unknown) => e instanceof WorkspaceError ? e.code : 'unavailable';
export const explain = (e: unknown) => messages[codeOf(e)] ?? messages.unavailable;

async function call(path: string, body?: object, userId?: string, signal?: AbortSignal) {
  try {
    return await fetch(`/api/mow/${path}`, {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal,
      headers: { ...(body ? { 'content-type': 'application/json', 'x-mow-request': '1' } : {}), ...(userId ? { 'x-mow-account': userId } : {}) },
      body: body && JSON.stringify(body),
    });
  } catch { throw new WorkspaceError('unavailable'); }
}

let refreshing: Promise<Response> | undefined;
function refresh(): Promise<Response> {
  if (refreshing) return refreshing;
  const attempt = async (): Promise<Response> => {
    if (!navigator.locks) return call('auth/refresh', {});
    return await navigator.locks.request('mow-session-refresh', async () => {
      const existing = await call('auth/me');
      return existing.ok ? existing : call('auth/refresh', {});
    });
  };
  refreshing = attempt().finally(() => { refreshing = undefined; });
  return refreshing;
}

async function request<T>(path: string, body?: object, options: { userId?: string; noRefresh?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  let r = await call(path, body, options.userId, options.signal);
  if (r.status === 401 && !options.noRefresh) {
    const renewed = await refresh();
    if (renewed.ok) r = await call(path, body, options.userId, options.signal);
    else if (renewed.status >= 500) throw new WorkspaceError('unavailable');
  }
  if (!r.ok) {
    const error = await r.json().catch(() => null) as { code?: string } | null;
    throw new WorkspaceError(error?.code ?? (r.status >= 500 ? 'unavailable' : 'invalid'));
  }
  return r.json() as Promise<T>;
}

export function mapDocument(doc: RemoteDocument): Manuscript {
  return { id: doc.id, projectId: doc.project_id ?? '', title: doc.title, body: doc.body, savedAt: doc.last_saved_at, version: doc.version };
}
function mapWorkspace(r: RemoteWorkspace): StudioData {
  const projectSummaries: StudioData['projectSummaries'] = {};
  const episodeSummaries: StudioData['episodeSummaries'] = {};
  const analyses: StudioData['analyses'] = {};
  for (const s of r.summaries) {
    if (s.document_id && s.analysis_version) analyses[s.document_id] = { id: s.id, version: s.analysis_version, summary: s.summary, names: s.names, state: s.state };
    else if (s.document_id) episodeSummaries[s.document_id] = s.summary;
    else if (s.project_id) projectSummaries[s.project_id] = s.summary;
  }
  return {
    projects: r.projects, manuscripts: r.manuscripts.map(mapDocument),
    characters: r.characters.map(c => ({ id: c.id, name: c.name, projectId: c.project_id })),
    projectSummaries, episodeSummaries, analyses,
    history: r.history.map(h => ({ id: h.id, projectId: h.project_id, oldName: h.old_name, newName: h.new_name, changes: h.changes, changedAt: h.changed_at })),
  };
}

export const remote = {
  signup: (email: string, password: string, penName: string) => request<{ user: Profile }>('auth/signup', { email, password, penName }, { noRefresh: true }),
  setPenName: (userId: string, penName: string) => request<{ user: Profile }>('auth/pen-name', { penName }, { userId }),
  proofread: (userId: string, text: string, signal: AbortSignal) => request<{ suggestions: ProofSuggestion[] }>('proofread', { text }, { userId, signal }),
  profile: () => request<{ user: Profile | null }>('auth/me'),
  login: (email: string, password: string) => request<{ user: Profile }>('auth/login', { email, password }, { noRefresh: true }),
  logout: () => request('auth/logout', {}, { noRefresh: true }),
  workspace: async (userId: string, signal?: AbortSignal) => mapWorkspace(await request<RemoteWorkspace>('workspace', undefined, { userId, signal })),
  write: async (userId: string, command: object) => mapWorkspace(await request<RemoteWorkspace>('write', command, { userId })),
  document: async (userId: string, payload: object) => mapDocument(await request<RemoteDocument>('document', payload, { userId })),
  storyboard: (userId: string, id: string, signal?: AbortSignal) => request<StoryboardNote>(`storyboard/${encodeURIComponent(id)}`, undefined, { userId, signal }),
  saveStoryboard: (userId: string, id: string, note: StoryboardNote, signal?: AbortSignal) => request<StoryboardNote>(`storyboard/${encodeURIComponent(id)}`, note, { userId, signal }),
  workspaceNote: (userId: string, kind: 'project' | 'character', id: string, signal?: AbortSignal) => request<StoryboardNote>(`workspace-note/${kind}/${encodeURIComponent(id)}`, undefined, { userId, signal }),
  saveWorkspaceNote: (userId: string, kind: 'project' | 'character', id: string, note: StoryboardNote) => request<StoryboardNote>(`workspace-note/${kind}/${encodeURIComponent(id)}`, note, { userId }),
  hiddenSuggestions: (userId: string, id: string, signal?: AbortSignal) => request<string[]>(`suggestions/${encodeURIComponent(id)}`, undefined, { userId, signal }),
  setSuggestionHidden: (userId: string, id: string, name: string, hidden: boolean) => request<string[]>(`suggestions/${encodeURIComponent(id)}`, { name, hidden }, { userId }),
  aiOverview: (userId: string, signal?: AbortSignal) => request<AiOverview>('analysis/overview', undefined, { userId, signal }),
  aiPreference: (userId: string, enabled: boolean) => request<boolean>('analysis/preference', { enabled }, { userId }),
  analyze: (userId: string, payload: { id: string; version?: number; manual: boolean; retry: boolean }, project: boolean) =>
    request<AnalysisRun>(project ? 'analysis/project' : 'analyze', payload, { userId }),
  renamePreview: (userId: string, input: RenameInput & { focus?: string; offset?: number }) => request<RenamePreview>('rename/preview', input, { userId }),
  renameApply: (userId: string, input: RenameInput & { fingerprint: string; operation: string }) => request<{ id: string }>('rename/apply', input, { userId }),
  renameRestore: (userId: string, id: string) => request<boolean>('rename/restore', { id }, { userId }),
  renameHistory: (userId: string, projectId: string, signal?: AbortSignal) => request<RenameBatch[]>(`rename/history?project=${encodeURIComponent(projectId)}`, undefined, { userId, signal }),
};
