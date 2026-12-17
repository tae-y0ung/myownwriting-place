import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { explain } from '../studio/remote';
import { useStudio } from '../studio/store';
import { action, field, Icon, note, Page, secondary, surface } from '../studio/ui';

export function Signup() {
  const { user, checking, signup } = useStudio();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password !== form.get('confirm')) {
      setError('비밀번호와 비밀번호 확인을 똑같이 입력해 주세요.');
      e.currentTarget.querySelector<HTMLInputElement>('[name=confirm]')?.focus();
      return;
    }
    if (new TextEncoder().encode(password).length > 72) { setError('비밀번호가 너무 길어요. 조금 더 짧게 입력해 주세요.'); return; }
    setBusy(true); setError('');
    try {
      await signup(String(form.get('email') ?? '').trim(), password, String(form.get('penName') ?? ''));
      void navigate('/', { replace: true });
    } catch (e) { setError(explain(e)); }
    finally { setBusy(false); }
  }

  return <Page title="회원가입" intro="이메일과 비밀번호로 나만의 글쓰기 작업실을 시작하세요.">
    <div className="grid max-w-4xl gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
      <section className={`${surface} min-w-0 p-5 sm:p-7`} aria-labelledby="signup-heading">
        <h2 id="signup-heading" className="text-lg font-bold">{user ? '이미 로그인했어요' : '내 계정 만들기'}</h2>
        {checking ? <p className={`mt-2 ${note}`} role="status">로그인 상태를 확인하고 있어요…</p> : user ? <><p className={`my-2 ${note}`}>지금 계정으로 작업실을 계속 사용할 수 있어요.</p><Link to="/" className={secondary}>작업실 열기</Link></> : <>
          <p className={`mt-2 ${note}`}>확인 메일 없이 바로 시작해요. 다른 기기에서도 이 이메일과 비밀번호로 로그인하세요.</p>
          <form className="mt-4 grid gap-3" onSubmit={submit}>
            <fieldset className="grid gap-3" disabled={busy}>
              <legend className="sr-only">가입 정보</legend>
              <label className="grid gap-1 text-sm font-medium">이메일 *<input className={field} name="email" type="email" required autoComplete="username" spellCheck={false} maxLength={254} /></label>
              <label className="grid gap-1 text-sm font-medium">비밀번호 *<input className={field} name="password" type="password" required autoComplete="new-password" minLength={10} maxLength={72} aria-describedby="signup-password-help" /></label>
              <p id="signup-password-help" className={note}>10자 이상으로 정해 주세요. 이메일로 비밀번호를 재설정할 수 없어요.</p>
              <label className="grid gap-1 text-sm font-medium">비밀번호 확인 *<input className={field} name="confirm" type="password" required autoComplete="new-password" minLength={10} maxLength={72} /></label>
              <label className="grid gap-1 text-sm font-medium">필명 (선택)<input className={field} name="penName" autoComplete="nickname" maxLength={40} aria-describedby="signup-pen-help" /></label>
              <p id="signup-pen-help" className={note}>입력한 필명은 내려받는 원고의 파일 이름에 들어가요.</p>
            </fieldset>
            {error && <p className="text-sm leading-relaxed text-[#8a3428]" role="alert">{error}</p>}
            <div className="flex flex-wrap gap-2"><button className={action} type="submit" disabled={busy}>{busy ? '계정 만드는 중…' : '가입하고 시작하기'}</button><Link to="/settings" className={secondary}>로그인하러 가기</Link></div>
          </form>
        </>}
      </section>
      <aside className={`${surface} self-start p-5`}><p className="flex items-center gap-2 font-semibold"><Icon name="book" size={18} /> 가입 후 작업실</p><p className={`mt-2 ${note}`}>저장한 글과 프로젝트는 내 계정에서만 볼 수 있어요. 이 브라우저에만 있던 글은 새 계정으로 자동 이동하지 않아요.</p></aside>
    </div>
  </Page>;
}
