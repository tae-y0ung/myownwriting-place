// Local smoke test: supply an isolated QA account in MOW_QA_FILE. Never use a live user's account.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const qa = JSON.parse(readFileSync(process.env.MOW_QA_FILE, 'utf8'));
const origin = 'http://localhost:5173';
const api = `${origin}/api/mow`;
const headers = { 'x-mow-account': qa.id };
const bodyShort = '한민서는 옛 등대에 들어갔다. 우진은 계단에서 편지를 발견해 한민서에게 건넸다. 두 사람은 편지를 마을 기록관에 맡겼다.';

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 940 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(25000);
    const go = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const button = name => page.getByRole('button', { name, exact: true });
    const textbox = name => page.getByRole('textbox', { name, exact: true });
    const overview = async () => {
      const response = await page.request.get(`${api}/analysis/overview`, { headers });
      assert(response.ok(), `overview HTTP ${response.status()}`);
      return response.json();
    };
    await go('/settings');
    await page.getByLabel('이메일').fill(qa.email);
    await page.getByLabel('비밀번호').fill(qa.password);
    await button('로그인').click();
    const toggle = page.getByRole('checkbox', { name: '글 저장 후 자동 분석' });
    await page.locator('input[name="automatic-analysis"]:enabled').waitFor();
    if (!(await toggle.isChecked())) {
      await toggle.click();
      await page.getByText('자동 분석을 켰어요.', { exact: true }).waitFor();
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('input[name="automatic-analysis"]:checked').waitFor();
    const projectName = `등대 이야기 테스트 ${Date.now()}`;
    await page.getByRole('link', { name: '내 프로젝트', exact: true }).click();
    await button('새 프로젝트 만들기').click();
    await page.getByRole('textbox', { name: '프로젝트 제목' }).fill(projectName);
    await button('프로젝트 만들기').click();
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor();
    const project = page.url().split('/').pop();
    await page.getByRole('link', { name: '이 프로젝트에 글 쓰기' }).click();

    const events = [];
    page.on('request', request => { if (request.url() === `${api}/analyze`) events.push('analysis'); });
    page.on('response', async response => {
      if (response.url() === `${api}/document` && response.ok()) events.push('saved');
      if (response.url().startsWith(`${api}/anal`) && response.status() >= 400) console.log('analysis HTTP error:', response.status(), (await response.json().catch(() => null))?.code);
    });
    const title = textbox('글 제목');
    const body = textbox('본문');
    const panel = page.getByRole('region', { name: 'AI 글 분석' });
    const done = () => panel.getByText('저장본 분석을 완료했어요.', { exact: true }).waitFor({ timeout: 115000 });
    const saved = () => page.getByText(/저장했어요.*마지막 저장/).waitFor();
    await title.fill('첫 편지');
    await body.fill(bodyShort);
    assert.deepEqual(events, []);
    await button('글 저장').click();
    await page.waitForURL(/\/writing\/[a-f0-9-]+$/);
    const id = page.url().split('/').pop();
    const writing = `/writing/${id}`;
    await done();
    assert.deepEqual(events, ['saved', 'analysis']);
    assert.match(await panel.innerText(), /한민서|우진/);
    const first = (await overview()).documents[id].result.id;
    console.log('PASS: short draft analyzed only after real saving');

    await title.fill('첫 편지 — 제목만 수정');
    await button('글 저장').click();
    await saved();
    await go(`/plots?project=${project}`);
    const projectForm = textbox('프로젝트 전체 줄거리').locator('xpath=ancestor::form');
    await projectForm.getByText('AI가 작성한 줄거리', { exact: true }).waitFor({ timeout: 85000 });
    assert.equal((await overview()).documents[id].result.id, first);
    assert.deepEqual(events, ['saved', 'analysis', 'saved']);
    const episode = textbox('이 글의 줄거리');
    const episodeForm = episode.locator('xpath=ancestor::form');
    await episodeForm.getByRole('button', { name: 'AI 줄거리 가져와 편집' }).click();
    assert((await episode.inputValue()).length > 10);
    await episode.fill('작성자가 따로 남긴 회차 요약');
    await episodeForm.getByRole('button', { name: '줄거리 저장' }).click();
    await page.getByText('줄거리를 저장했어요.', { exact: true }).waitFor();
    console.log('PASS: title-only save reused result; separate project summary and manual edit');

    await go(`/characters?project=${project}`);
    await page.getByRole('heading', { name: 'AI가 찾은 이름' }).waitFor();
    await page.getByRole('button', { name: /이름 확인 후 추가/ }).first().click();
    await page.getByText('이름을 추가했어요.', { exact: true }).waitFor();
    await go(writing);
    await body.fill(bodyShort + ' 그날은 눈이 왔다.');
    await page.route('**/api/mow/document', route => route.fulfill({ status: 400, json: { code: 'invalid' } }));
    await button('글 저장').click();
    await page.getByText(/저장 실패/).waitFor();
    assert.equal((await overview()).documents[id].result.id, first);
    assert.deepEqual(events, ['saved', 'analysis', 'saved']);
    await page.unroute('**/api/mow/document');

    // Force the persistent failure state, then use the real API for the user's retry.
    await page.route('**/api/mow/analyze', route => route.fulfill({ status: 200, json: { state: 'running' } }));
    await button('글 저장').click();
    await saved();
    const token = (await page.context().cookies()).find(cookie => cookie.name === '__Secure-mow-access').value;
    const config = readFileSync('wrangler.jsonc', 'utf8');
    const key = config.match(/"MOW_SUPABASE_PUBLIC_KEY": "([^"]+)"/)[1];
    const host = config.match(/"MOW_SUPABASE_URL": "([^"]+)"/)[1];
    const rpc = async (name, data) => {
      const response = await fetch(`${host}/rest/v1/rpc/mow_${name}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
      assert(response.ok, `${name} HTTP ${response.status}`);
      return response.json();
    };
    const row = (await rpc('workspace', {})).manuscripts.find(doc => doc.id === id);
    const claim = await rpc('ai_document_start', { p_id: id, p_version: row.version, p_manual: false, p_retry: false });
    assert.equal(claim.state, 'claimed');
    assert.equal((await rpc('ai_document_start', { p_id: id, p_version: row.version })).state, 'running');
    assert(await rpc('ai_finish', { p_id: claim.id, p_attempt: claim.attempt, p_names: [], p_summary: '', p_error: 'analysis-failed' }));
    await page.unroute('**/api/mow/analyze');
    await panel.getByText('이전 AI 분석 결과', { exact: true }).waitFor();
    assert.equal((await overview()).documents[id].state, 'failed');
    await panel.getByRole('button', { name: '저장본 분석 재시도' }).click();
    await done();
    assert.notEqual((await overview()).documents[id].result.id, first);
    console.log('PASS: failed save never reached AI, concurrent claim deduplication, prior result retained, real retry succeeded');

    const long = '한민서는 산길을 따라 걸었다. 우진은 길을 확인하며 등대로 향했다. 두 사람은 바닷바람을 맞았다.\n'.repeat(715) + '\n마침내 한민서와 우진은 등대의 옛 편지를 기록관에 전달했다.';
    assert(long.length > 30000 && long.length < 120000);
    await body.fill(long);
    await button('글 저장').click();
    await saved();
    await panel.getByText('이전 AI 분석 결과', { exact: true }).waitFor();
    await done();
    assert.match((await overview()).documents[id].result.summary, /편지|기록관/);
    assert.equal(await body.inputValue(), long);
    await page.screenshot({ path: process.env.MOW_QA_SCREENSHOT || '/tmp/mow-auto-editor.png' });
    await go(`/plots?project=${project}`);
    await episode.waitFor();
    assert.equal(await episode.inputValue(), '작성자가 따로 남긴 회차 요약');
    await go('/settings');
    await page.locator('input[name="automatic-analysis"]:checked').waitFor();
    await toggle.click();
    await page.getByText('자동 분석을 껐어요.', { exact: true }).waitFor();
    await go(writing);
    await body.fill('자동 분석을 끈 뒤 작성한 원고.');
    await button('글 저장').click();
    await saved();
    assert.equal((await overview()).documents[id].state, 'idle');
    assert.deepEqual(errors, []);
    console.log(`PASS: ${long.length}-character split analysis, manual summary preserved, opt-out respected`);
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
