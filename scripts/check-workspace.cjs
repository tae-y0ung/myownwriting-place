// Disposable accounts only. Exercises the real app from separate browser contexts.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = 'http://localhost:5173';
const api = `${root}/api/mow`;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const text = (page, name) => page.getByRole('textbox', { name, exact: true });
const open = (page, path) => page.goto(`${root}${path}`, { waitUntil: 'domcontentloaded' });
const sample = '한민서는 옛 등대에서 푸른 나침반을 찾았다. 우진은 나침반을 마을 기록관에 맡겼다. ';

async function main() {
  const config = readFileSync('wrangler.jsonc', 'utf8');
  const host = config.match(/"MOW_SUPABASE_URL": "([^"]+)"/)[1];
  const publicKey = config.match(/"MOW_SUPABASE_PUBLIC_KEY": "([^"]+)"/)[1];
  const ref = new URL(host).hostname.split('.')[0];
  const management = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } });
  assert(management.ok);
  const key = (await management.json()).find(item => item.name === 'service_role').api_key;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const endpoint = `${host}/auth/v1/admin/users`;
  const users = [];
  async function provisionLegacyAccount() {
    const email = `mow-review-${randomUUID()}@example.com`, password = randomBytes(24).toString('hex');
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ email, password, email_confirm: true }) });
    assert(response.ok, `provision: ${response.status}`);
    const { id } = await response.json();
    const user = { id, email, password };
    users.push(user);
    return user;
  }
  async function signup(page, checkMismatch = false) {
    const email = `mow-review-${randomUUID()}@example.com`, password = randomBytes(24).toString('hex');
    await open(page, '/settings');
    await page.getByRole('link', { name: '회원가입', exact: true }).click();
    await page.waitForURL(`${root}/signup`);
    await page.getByLabel('이메일').fill(email);
    await page.locator('input[name=password]').fill(password);
    if (checkMismatch) {
      await page.getByLabel('비밀번호 확인').fill(`${password}x`);
      await button(page, '가입하고 시작하기').click();
      await page.getByRole('alert').getByText('비밀번호와 비밀번호 확인을 똑같이 입력해 주세요.').waitFor();
    }
    await page.getByLabel('비밀번호 확인').fill(password);
    const signupResponse = page.waitForResponse(r => r.url() === `${api}/auth/signup`);
    await button(page, '가입하고 시작하기').click();
    const response = await signupResponse;
    assert(response.ok(), `signup: ${response.status()}`);
    const { user } = await response.json();
    const account = { id: user.id, email, password };
    users.push(account);
    assert.equal(user.email, email);
    await page.waitForURL(`${root}/`);
    assert.equal((await (await page.request.get(`${api}/auth/me`)).json()).user.id, user.id);
    const workspace = await request(page, account, 'workspace');
    assert(workspace.ok());
    assert.deepEqual((await workspace.json()).manuscripts, []);
    return account;
  }
  async function login(page, user) {
    await open(page, '/settings');
    await page.getByLabel('이메일').fill(user.email);
    await page.getByLabel('비밀번호').fill(user.password);
    await button(page, '로그인').click();
    await button(page, '로그아웃').waitFor();
  }
  const request = (page, user, path, data) => page.request.fetch(`${api}/${path}`, {
    method: data ? 'POST' : 'GET', data, headers: { 'x-mow-account': user.id, ...(data ? { 'x-mow-request': '1' } : {}) },
  });
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(22000);
    const owner = await signup(page, true);
    const other = await browser.newPage();
    const outsider = await signup(other);
    const anon = await browser.newPage();
    const duplicate = await anon.request.post(`${api}/auth/signup`, { headers: { 'x-mow-request': '1' }, data: { email: owner.email, password: outsider.password } });
    assert.equal(duplicate.status(), 409);
    assert.equal((await duplicate.json()).code, 'signup-existing');
    const legacy = await provisionLegacyAccount();
    await login(await browser.newPage(), legacy);
    console.log('PASS: real signup opens a private workspace without email, duplicate rejected, existing account signs in');
    await open(page, '/settings');
    await page.getByRole('checkbox', { name: '글 저장 후 자동 분석' }).click();
    await page.getByText('자동 분석을 켰어요.', { exact: true }).waitFor();
    await page.getByRole('link', { name: '내 프로젝트', exact: true }).click();
    await button(page, '새 프로젝트 만들기').click();
    await page.getByRole('textbox', { name: '프로젝트 제목' }).fill('창작 작업실 점검');
    await button(page, '프로젝트 만들기').click();
    await page.getByRole('heading', { name: '창작 작업실 점검', exact: true }).waitFor();
    const project = page.url().split('/').pop();
    await page.getByRole('link', { name: '이 프로젝트에 글 쓰기' }).click();
    const draft = text(page, '본문');
    await text(page, '글 제목').fill('등대의 나침반');
    const long = `${sample}\n\n`.repeat(470);
    await draft.focus();
    await page.keyboard.insertText(long);
    await draft.evaluate(el => { el.focus(); el.setSelectionRange(28, 28); });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.imeSetComposition', { text: '한글', selectionStart: 2, selectionEnd: 2 });
    assert(!(await button(page, '글 저장').isEnabled()));
    await cdp.send('Input.insertText', { text: '한글' });
    const withIme = long.slice(0,28) + '한글' + long.slice(28);
    assert.equal(await draft.inputValue(), withIme);
    await page.getByText('이 브라우저에 임시 저장됨', { exact: true }).waitFor();
    const events = [];
    page.on('request', r => { if (r.url() === `${api}/analyze`) events.push('analyze'); });
    assert.deepEqual(events, []);
    const committed = page.waitForResponse(r => r.url() === `${api}/document` && r.ok());
    await draft.press('Control+s');
    await committed;
    await page.waitForURL(/\/writing\/[a-f0-9-]+$/);
    const path = new URL(page.url()).pathname;
    const id = path.split('/').pop();
    await draft.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'body');
    assert.equal(await draft.inputValue(), withIme);
    assert.deepEqual(await draft.evaluate(el => [document.activeElement === el, el.selectionStart]), [true, 30]);
    const analysisDeadline = Date.now() + 135000;
    let outcome;
    do {
      outcome = (await (await request(page, owner, 'analysis/overview')).json()).documents[id];
      if (outcome?.state === 'ready' || outcome?.state === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, 1200));
    } while (Date.now() < analysisDeadline);
    assert.equal(outcome?.state, 'ready');
    assert(events.includes('analyze'));
    const snapshot = async p => (await (await request(p, owner, 'workspace')).json()).manuscripts.find(m => m.id === id);
    assert.equal((await snapshot(page)).body, withIme);
    const result = (await (await request(page, owner, 'analysis/overview')).json()).documents[id].result;
    const names = result.names.map(x => x.name);
    assert(names.includes('한민서') && names.includes('우진') && !names.some(name => /등대|나침반|기록관/.test(name)));
    assert.match(result.summary, /등대/); assert.match(result.summary, /나침반/); assert.match(result.summary, /기록관/);
    const plot = page.getByRole('link', { name: '줄거리 관리', exact: true });
    await plot.click();
    await page.getByText('AI가 작성한 줄거리', { exact: true }).first().waitFor({ timeout: 105000 });
    console.log(`PASS: project, ${withIme.length} characters, Korean composition, cursor, automatic AI, names and plot grounding`);

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    phone.setDefaultTimeout(22000);
    await login(phone, owner);
    assert.deepEqual((await (await request(phone, owner, 'analysis/overview')).json()).documents[id].result, result);
    await open(phone, path);
    const phoneDraft = text(phone, '본문');
    await phoneDraft.waitFor();
    assert.equal(await phoneDraft.inputValue(), withIme);
    const gate = await request(phone, owner, 'analysis/preference', { enabled: false }); assert(gate.ok());
    await phone.screenshot({ path: '/tmp/opencode/mow-final-phone.png' });
    await button(phone, '메뉴 열기').click();
    await phone.getByRole('navigation', { name: '주 메뉴' }).waitFor();
    await button(phone, '메뉴 닫기').click();
    await phone.getByRole('navigation', { name: '주 메뉴' }).waitFor({ state: 'hidden' });
    await phone.context().setOffline(true);
    const offline = withIme + '\n연결 없이 쓴 문장';
    await phoneDraft.focus();
    await phoneDraft.press('Control+End');
    await phone.keyboard.insertText('\n연결 없이 쓴 문장');
    await phone.getByRole('link', { name: '전체 글', exact: true }).last().click();
    await phone.getByText('등대의 나침반', { exact: true }).click();
    assert.equal(await phoneDraft.inputValue(), offline);
    await button(phone, '글 저장').click();
    await phone.getByText(/저장 대기 중 · 연결되면/).waitFor();
    assert.equal((await snapshot(page)).body, withIme);
    await phone.context().setOffline(false);
    await phone.getByText(/저장했어요.*마지막 저장/).waitFor();
    assert.equal((await snapshot(page)).body, offline);
    const tablet = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    await login(tablet, owner);
    await open(tablet, path);
    await text(tablet, '본문').waitFor();
    assert.equal(await text(tablet, '본문').inputValue(), offline);
    console.log('PASS: second device, offline draft survives app navigation, requested save syncs after reconnect');

    await phoneDraft.focus();
    await phoneDraft.press('Control+End');
    await phone.keyboard.insertText('\n학교에 갓어요. 할수 있어요.');
    await phoneDraft.evaluate(el => el.setSelectionRange(el.value.lastIndexOf('\n') + 1, el.value.length));
    await button(phone, 'AI 맞춤법 검사').click();
    const sent = phone.waitForRequest(r => r.url() === `${api}/proofread`);
    await button(phone, '선택한 범위 검사하기').click();
    assert.deepEqual((await sent).postDataJSON(), { text: '학교에 갓어요. 할수 있어요.' });
    await phone.getByRole('heading', { name: /교정 후보 [1-9]/ }).waitFor({ timeout: 38000 });
    const spell = phone.getByRole('region', { name: 'AI 맞춤법 검사' });
    assert.match(await spell.innerText(), /갔어요/);
    assert.match(await spell.innerText(), /할 수/);
    assert.equal(await phoneDraft.inputValue(), offline + '\n학교에 갓어요. 할수 있어요.');
    assert.equal((await snapshot(page)).body, offline);
    await spell.screenshot({ path: '/tmp/opencode/mow-final-proofread.png' });
    console.log('PASS: selected-only AI spelling and spacing suggestions, no draft or saved-text modification');

    const access = (await other.context().cookies()).find(c => c.name === '__Secure-mow-access');
    assert(access?.httpOnly);
    const asOutsider = { apikey: publicKey, Authorization: `Bearer ${access.value}`, 'content-type': 'application/json', Prefer: 'return=representation' };
    const row = `${host}/rest/v1/mow_documents?id=eq.${id}&select=id`;
    const analysisRow = `${host}/rest/v1/mow_ai_runs?document_id=eq.${id}&select=id`;
    const attempts = [
      fetch(row, { headers: asOutsider }),
      fetch(row, { method: 'PATCH', headers: asOutsider, body: JSON.stringify({ title: '다른 계정의 변경 시도' }) }),
      fetch(row, { method: 'DELETE', headers: asOutsider }),
      fetch(analysisRow, { headers: asOutsider }),
      fetch(analysisRow, { method: 'PATCH', headers: asOutsider, body: JSON.stringify({ summary: '다른 계정의 분석 변경 시도' }) }),
    ];
    for (const response of await Promise.all(attempts)) { assert(response.ok); assert.deepEqual(await response.json(), []); }
    const anonRead = await fetch(row, { headers: { apikey: publicKey } });
    assert(!anonRead.ok);
    const analysisDelete = await fetch(analysisRow, { method: 'DELETE', headers: asOutsider });
    if (analysisDelete.ok) assert.deepEqual(await analysisDelete.json(), []);
    else assert.equal(analysisDelete.status, 403);
    const ownList = await request(other, outsider, 'workspace'); assert(ownList.ok());
    assert(!(await ownList.json()).manuscripts.some(doc => doc.id === id));
    const cross = await request(other, outsider, 'rename/preview', { projectId: project, scope: 'project', documentIds: [], oldName: '우진', newName: '도윤' });
    assert.equal(cross.status(), 404);
    const crossWrite = await request(other, outsider, 'document', { id, projectId: project, title: '외부 계정', body: '다른 내용', version: 2, mutation: randomUUID() });
    assert(!crossWrite.ok()); assert.equal((await snapshot(page)).body, offline);
    await open(other, path);
    await other.getByText(/글을 찾을 수 없어요/).first().waitFor();
    assert.equal((await request(anon, outsider, 'proofread', { text: '할수 있어요.' })).status(), 401);
    console.log('PASS: separate account cannot read, modify, or delete another account’s draft or read or modify its AI analysis; anonymous access blocked');
    assert.deepEqual(errors, []);
  } finally {
    try { await browser.close(); } finally {
      for (const user of users) {
        const url = `${endpoint}/${user.id}`;
        const record = await fetch(url, { headers }); assert(record.ok); assert.equal((await record.json()).email, user.email);
        assert((await fetch(url, { method: 'DELETE', headers })).ok, 'QA cleanup');
      }
    }
  }
}
main().catch(error => { console.error(error.stack?.slice(0, 1400) ?? error.message); process.exitCode = 1; });
