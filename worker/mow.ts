import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { sha256, type Bindings } from './lib';
import { runAnalysis, type AnalysisClaim } from './mow-analysis';
import { proofread } from './mow-proofread';

type C = Context<{ Bindings: Bindings }>;
const mow = new Hono<{ Bindings: Bindings }>();
const accessCookie = '__Secure-mow-access';
const refreshCookie = '__Secure-mow-refresh';
// Partition session cookies by top-level site for the embedded preview. The
// non-simple request header above is required for all mutations (no cross-origin CORS).
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'None', partitioned: true, path: '/api/mow' } as const;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
type AuthUser = { id: string; email?: string; created_at: string; user_metadata?: { mow_pen_name?: unknown } };
type AuthResult = { access_token: string; refresh_token: string; expires_in: number; user: AuthUser };

mow.use('*', async (c, next) => {
  if (!c.env.MOW_SUPABASE_URL || !c.env.MOW_SUPABASE_PUBLIC_KEY) return c.json({ code: 'unavailable' }, 503);
  if (c.req.method === 'POST' && (c.req.header('x-mow-request') !== '1' || !c.req.header('content-type')?.startsWith('application/json'))) {
    return c.json({ code: 'invalid' }, 403);
  }
  await next();
});
mow.use('*', bodyLimit({ maxSize: 4_500_000, onError: c => c.json({ code: 'length' }, 413) }));

async function supabase(c: C, path: string, options: { token?: string; data?: object; timeout?: number; method?: 'PUT' } = {}) {
  const headers = new Headers({ apikey: c.env.MOW_SUPABASE_PUBLIC_KEY ?? '' });
  if (options.token) headers.set('authorization', `Bearer ${options.token}`);
  if (options.data) headers.set('content-type', 'application/json');
  try {
    return await fetch(`${c.env.MOW_SUPABASE_URL}${path}`, {
      headers, method: options.method ?? (options.data ? 'POST' : 'GET'), body: options.data && JSON.stringify(options.data),
      signal: AbortSignal.timeout(options.timeout ?? 18000),
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}

async function authTokens(c: C, mode: 'password' | 'refresh_token', body: object) {
  const r = await supabase(c, `/auth/v1/token?grant_type=${mode}`, { data: body });
  if (r.status === 429) return c.json({ code: 'rate' }, 429);
  if (r.status >= 500) return c.json({ code: 'unavailable' }, 503);
  if (!r.ok) {
    const failure = await r.json<{ error_code?: string }>().catch(() => null);
    return c.json({ code: mode === 'password' ? failure?.error_code === 'email_not_confirmed' ? 'email-unverified' : 'credentials' : 'session' }, 401);
  }
  return startSession(c, await r.json<AuthResult>());
}

function startSession(c: C, result: Partial<AuthResult>) {
  if (!result.access_token || !result.refresh_token || !result.user?.id || !result.expires_in) return c.json({ code: 'unavailable' }, 503);
  setCookie(c, accessCookie, result.access_token, { ...cookieOptions, maxAge: result.expires_in });
  setCookie(c, refreshCookie, result.refresh_token, { ...cookieOptions, maxAge: 60 * 60 * 24 * 30 });
  return c.json({ user: profile(result.user) });
}

const penNameValue = (value: unknown) => {
  if (typeof value !== 'string') return null;
  const name = value.trim().normalize('NFC');
  return name.length <= 40 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name) ? name : null;
};
const profile = (user: AuthUser) => ({ id: user.id, email: user.email ?? '', createdAt: user.created_at, penName: penNameValue(user.user_metadata?.mow_pen_name) ?? '' });

// Account hint prevents an open tab from writing through another account's newer cookies.
// Supabase still validates the complete JWT and authorizes every row independently.
mow.use('/workspace', ensureAccount);
mow.use('/write', ensureAccount);
mow.use('/document', ensureAccount);
mow.use('/storyboard/*', ensureAccount);
mow.use('/workspace-note/*', ensureAccount);
mow.use('/suggestions/*', ensureAccount);
mow.use('/analyze', ensureAccount);
mow.use('/analysis/*', ensureAccount);
mow.use('/rename/*', ensureAccount);
mow.use('/proofread', ensureAccount);
mow.use('/auth/pen-name', ensureAccount);
async function ensureAccount(c: C, next: () => Promise<void>) {
  const token = getCookie(c, accessCookie);
  const hint = c.req.header('x-mow-account');
  if (!token) return c.json({ code: 'session' }, 401);
  if (!hint) return c.json({ code: 'account' }, 409);
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    if (JSON.parse(atob(part)).sub !== hint) return c.json({ code: 'account' }, 409);
  } catch { return c.json({ code: 'session' }, 401); }
  await next();
}
mow.post('/auth/login', async c => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!email || email.length > 320 || !password || password.length > 512) return c.json({ code: 'invalid' }, 400);
  return authTokens(c, 'password', { email, password });
});

async function consumeSignupQuota(c: C, key: string, limit: number, seconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const item = await c.env.DB.prepare(`insert into rate_limit(key,count,window_start) values (?,1,?)
    on conflict(key) do update set
      count = case when rate_limit.window_start <= ? then 1 else rate_limit.count + 1 end,
      window_start = case when rate_limit.window_start <= ? then excluded.window_start else rate_limit.window_start end
    where rate_limit.window_start <= ? or rate_limit.count < ? returning count`)
    .bind(key, now, now - seconds, now - seconds, now - seconds, limit).first();
  return Boolean(item);
}

mow.post('/auth/signup', bodyLimit({ maxSize: 4096, onError: c => c.json({ code: 'invalid' }, 413) }), async c => {
  const input = await c.req.json<{ email?: unknown; password?: unknown; penName?: unknown }>().catch(() => null);
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input?.password === 'string' ? input.password : '';
  const penName = penNameValue(input?.penName === undefined ? '' : input.penName);
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ code: 'invalid' }, 400);
  if (password.length < 10 || password.length > 72 || new TextEncoder().encode(password).length > 72 || !password.trim()) return c.json({ code: 'signup-password' }, 422);
  if (penName === null) return c.json({ code: 'pen-name' }, 422);
  const ip = await sha256(c.req.header('cf-connecting-ip') ?? 'local');
  if (!await consumeSignupQuota(c, `mow-signup:ip:${ip}`, 8, 3600) || !await consumeSignupQuota(c, 'mow-signup:total', 75, 86400)) return c.json({ code: 'rate' }, 429);
  const response = await supabase(c, '/auth/v1/signup', { data: { email, password, ...(penName ? { data: { mow_pen_name: penName } } : {}) } });
  if (response.ok) return startSession(c, await response.json<Partial<AuthResult>>().catch(() => ({})));
  const problem = await response.json<{ error_code?: string }>().catch(() => null);
  const code = problem?.error_code;
  if (response.status === 429) return c.json({ code: 'rate' }, 429);
  if (code === 'user_already_exists' || code === 'email_exists') return c.json({ code: 'signup-existing' }, 409);
  if (code === 'weak_password') return c.json({ code: 'signup-password' }, 422);
  if (code === 'email_address_invalid' || code === 'validation_failed') return c.json({ code: 'invalid' }, 400);
  return c.json({ code: 'unavailable' }, 503);
});

mow.post('/auth/refresh', async c => {
  const token = getCookie(c, refreshCookie);
  return token ? authTokens(c, 'refresh_token', { refresh_token: token }) : c.json({ code: 'session' }, 401);
});
mow.get('/auth/me', async c => {
  const token = getCookie(c, accessCookie);
  if (!token) return getCookie(c, refreshCookie) ? c.json({ code: 'session' }, 401) : c.json({ user: null });
  const r = await supabase(c, '/auth/v1/user', { token });
  if (!r.ok) return r.status >= 500 ? c.json({ code: 'unavailable' }, 503) : c.json({ code: 'session' }, 401);
  return c.json({ user: profile(await r.json<AuthUser>()) });
});
mow.post('/auth/pen-name', bodyLimit({ maxSize: 1024, onError: c => c.json({ code: 'pen-name' }, 413) }), async c => {
  const input = await c.req.json<{ penName?: unknown }>().catch(() => null);
  const penName = penNameValue(input?.penName);
  if (penName === null) return c.json({ code: 'pen-name' }, 422);
  const r = await supabase(c, '/auth/v1/user', { token: getCookie(c, accessCookie), method: 'PUT', data: { data: { mow_pen_name: penName } } });
  if (!r.ok) {
    await r.body?.cancel();
    if (r.status === 429) return c.json({ code: 'rate' }, 429);
    if (r.status === 401 || r.status === 403) return c.json({ code: 'session' }, 401);
    return c.json({ code: 'unavailable' }, 503);
  }
  return c.json({ user: profile(await r.json<AuthUser>()) });
});
mow.post('/auth/logout', async c => {
  const token = getCookie(c, accessCookie);
  if (token) {
    const r = await supabase(c, '/auth/v1/logout?scope=local', { token, data: {} });
    if (r.status >= 500) return c.json({ code: 'unavailable' }, 503);
  }
  setCookie(c, accessCookie, '', { ...cookieOptions, maxAge: 0 });
  setCookie(c, refreshCookie, '', { ...cookieOptions, maxAge: 0 });
  return c.json({ ok: true });
});

async function rpc(c: C, token: string, name: string, args: object) {
  return supabase(c, `/rest/v1/rpc/mow_${name}`, { token, data: args });
}

async function rpcResult(c: C, r: Response) {
  if (r.ok) return new Response(r.body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (r.status === 401) return c.json({ code: 'session' }, 401);
  if (r.status === 403) return c.json({ code: 'forbidden' }, 403);
  const error = await r.json<{ message?: string; code?: string }>().catch(() => null);
  if (error?.message === 'MOW_CONFLICT') return c.json({ code: 'conflict' }, 409);
  if (error?.message === 'MOW_LENGTH') return c.json({ code: 'analysis-length' }, 422);
  if (error?.message === 'MOW_RENAME_LENGTH') return c.json({ code: 'rename-length' }, 422);
  if (error?.message === 'MOW_MISSING') return c.json({ code: 'missing' }, 404);
  if (error?.code === '23505') return c.json({ code: 'duplicate' }, 409);
  if (r.status >= 500) return c.json({ code: 'unavailable' }, 503);
  return c.json({ code: 'invalid' }, 400);
}

mow.get('/workspace', async c => {
  const token = getCookie(c, accessCookie);
  return token ? rpcResult(c, await rpc(c, token, 'workspace', {})) : c.json({ code: 'session' }, 401);
});
mow.post('/write', async c => {
  const token = getCookie(c, accessCookie);
  if (!token) return c.json({ code: 'session' }, 401);
  const command = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!command || typeof command.kind !== 'string' || (command.kind === 'renameCharacter' && command.bulk !== false)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, token, 'write', { p_command: command }));
});

const uuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
async function renamePlan(c: C, apply: boolean) {
  const input = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!input || !uuid(input.projectId) || !['current','selected','project'].includes(String(input.scope))
    || !Array.isArray(input.documentIds) || !input.documentIds.every(uuid) || new Set(input.documentIds).size !== input.documentIds.length
    || typeof input.oldName !== 'string' || typeof input.newName !== 'string' || input.oldName.length > 160 || input.newName.length > 160
    || (apply && (!uuid(input.operation) || typeof input.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(input.fingerprint)))
    || (!apply && input.focus !== undefined && (!uuid(input.focus) || !Number.isSafeInteger(input.offset) || Number(input.offset)<0 || Number(input.offset)>1_000_000))) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'rename_plan', {
    p_project: input.projectId, p_scope: input.scope, p_documents: input.documentIds,
    p_old: input.oldName, p_new: input.newName,
    ...(apply ? { p_expected: input.fingerprint, p_operation: input.operation } : input.focus ? { p_focus: input.focus, p_offset: input.offset } : {}),
  }));
}
mow.post('/rename/preview', c => renamePlan(c, false));
mow.post('/rename/apply', c => renamePlan(c, true));
mow.post('/rename/restore', async c => {
  const input = await c.req.json<{ id?: string }>().catch(() => null);
  if (!uuid(input?.id)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'rename_restore', { p_id: input.id }));
});
mow.get('/rename/history', async c => {
  const project = c.req.query('project');
  if (!uuid(project)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'rename_history', { p_project: project }));
});
mow.post('/document', async c => {
  const token = getCookie(c, accessCookie);
  if (!token) return c.json({ code: 'session' }, 401);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body.id !== 'string' || !uuidPattern.test(body.id) || typeof body.mutation !== 'string' || !uuidPattern.test(body.mutation)
    || (body.projectId !== '' && (typeof body.projectId !== 'string' || !uuidPattern.test(body.projectId)))
    || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 200 || typeof body.body !== 'string' || body.body.length > 1_000_000
    || typeof body.version !== 'number' || !Number.isInteger(body.version) || body.version < 0 || body.version > 2_147_483_646) return c.json({ code: 'length' }, 400);
  return rpcResult(c, await rpc(c, token, 'save_document', {
    p_id: body.id, p_project: body.projectId || null, p_title: body.title.trim(), p_body: body.body, p_version: body.version, p_mutation: body.mutation,
  }));
});

mow.get('/storyboard/:id', async c => {
  const id = c.req.param('id');
  if (!uuid(id)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'storyboard', { p_id: id }));
});
mow.post('/storyboard/:id', bodyLimit({ maxSize: 125_000, onError: c => c.json({ code: 'length' }, 413) }), async c => {
  const id = c.req.param('id');
  const input = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!uuid(id) || !input || typeof input.body !== 'string' || input.body.length > 20_000 || input.body.includes('\0')
    || typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 0 || input.version > 2_147_483_646) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'storyboard', { p_id: id, p_body: input.body, p_version: input.version }));
});

const workspaceNote = async (c: C, write: boolean) => {
  const kind = c.req.param('kind'), id = c.req.param('id');
  if ((kind !== 'project' && kind !== 'character') || !uuid(id)) return c.json({ code: 'invalid' }, 400);
  const args: { p_kind: string; p_id: string; p_body?: string; p_version?: number } = { p_kind: kind, p_id: id };
  if (write) {
    const input = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!input || typeof input.body !== 'string' || input.body.length > 20_000 || input.body.includes('\0')
      || typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version < 0 || input.version > 2_147_483_646) return c.json({ code: 'invalid' }, 400);
    args.p_body = input.body; args.p_version = input.version;
  }
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'workspace_note', args));
};
mow.get('/workspace-note/:kind/:id', c => workspaceNote(c, false));
mow.post('/workspace-note/:kind/:id', bodyLimit({ maxSize: 125_000, onError: c => c.json({ code: 'length' }, 413) }), c => workspaceNote(c, true));

mow.get('/suggestions/:project', async c => {
  const project = c.req.param('project');
  if (!uuid(project)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'suggestions', { p_project: project }));
});
mow.post('/suggestions/:project', bodyLimit({ maxSize: 2048, onError: c => c.json({ code: 'length' }, 413) }), async c => {
  const project = c.req.param('project');
  const input = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!uuid(project) || typeof input?.name !== 'string' || typeof input.hidden !== 'boolean') return c.json({ code: 'invalid' }, 400);
  const name = input.name.trim().toLowerCase().normalize('NFC');
  if (!name || name.length > 160 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'suggestions', { p_project: project, p_name: name, p_hidden: input.hidden }));
});

mow.get('/analysis/overview', async c => rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'ai_overview', {})));
mow.post('/analysis/preference', async c => {
  const body = await c.req.json<{ enabled?: boolean }>().catch(() => null);
  if (typeof body?.enabled !== 'boolean') return c.json({ code: 'invalid' }, 400);
  return rpcResult(c, await rpc(c, getCookie(c, accessCookie)!, 'ai_preference', { p_enabled: body.enabled }));
});

async function analyzeSaved(c: C, project: boolean) {
  const token = getCookie(c, accessCookie);
  if (!token) return c.json({ code: 'session' }, 401);
  const body = await c.req.json<{ id?: string; version?: number; manual?: boolean; retry?: boolean }>().catch(() => null);
  if (typeof body?.id !== 'string' || !uuidPattern.test(body.id) || (!project && (!Number.isInteger(body.version) || Number(body.version) < 1))) return c.json({ code: 'invalid' }, 400);
  const claimResponse = await rpc(c, token, project ? 'ai_project_start' : 'ai_document_start', {
    p_id: body.id, ...(project ? {} : { p_version: body.version }), p_manual: body.manual === true, p_retry: body.retry === true,
  });
  if (!claimResponse.ok) return rpcResult(c, claimResponse);
  const claim = await claimResponse.json<({ state: 'claimed' } & AnalysisClaim) | { state: 'ready' | 'running' | 'off' | 'idle' | 'empty' | 'failed'; cached?: boolean }>();
  if (claim.state !== 'claimed') return c.json({ state: claim.state, cached: claim.cached === true });
  const configured = c.env.BAZE_API_BASE && c.env.BAZE_API_KEY;
  const result = configured ? await runAnalysis(c.env, claim).catch(() => null) : null;
  const code = result ? null : configured ? 'analysis-failed' : 'analysis-unavailable';
  const write = await rpc(c, token, 'ai_finish', { p_id: claim.id, p_attempt: claim.attempt, p_names: result?.names ?? [], p_summary: result?.summary ?? '', p_error: code });
  if (!write.ok) return rpcResult(c, write);
  if (!(await write.json<boolean>())) return c.json({ state: 'running' });
  if (code) return c.json({ code }, 422);
  return c.json({ state: 'ready' });
}
mow.post('/analyze', c => analyzeSaved(c, false));
mow.post('/analysis/project', c => analyzeSaved(c, true));

mow.post('/proofread', bodyLimit({ maxSize: 20_000, onError: c => c.json({ code: 'proofread-length' }, 413) }), async c => {
  const body = await c.req.json<{ text?: unknown }>().catch(() => null);
  if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > 2000) return c.json({ code: 'proofread-length' }, 422);
  const session = await supabase(c, '/auth/v1/user', { token: getCookie(c, accessCookie) });
  if (!session.ok) return session.status >= 500 ? c.json({ code: 'unavailable' }, 503) : c.json({ code: 'session' }, 401);
  const suggestions = await proofread(c.env, body.text).catch(() => null);
  if (!suggestions) return c.json({ code: 'proofread-failed' }, 502);
  return c.json({ suggestions }, 200, { 'cache-control': 'no-store' });
});

export { mow };
