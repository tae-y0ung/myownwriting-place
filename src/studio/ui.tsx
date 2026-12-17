import { Link, matchPath, NavLink, Outlet, useLocation, type To } from 'react-router';
import { useRef, useState, type ReactNode } from 'react';
import { StudioProvider, useStudio } from './store';

const paths = {
  home: 'M3 10 12 3l9 7v10H3z M9 20v-7h6v7', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6', users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0m4-4a4 4 0 0 1 0 8',
  lines: 'M4 6h16M4 12h16M4 18h10', settings: 'M4 7h16M4 17h16 M8 4v6m8 4v6', plus: 'M12 5v14M5 12h14', arrow: 'M4 12h15m-6-6 6 6-6 6', book: 'M12 6C8 3 4 4 2 5v14c3-2 7-2 10 0 3-2 7-2 10 0V5c-3-1-7-2-10 1v13', pen: 'm4 20 4-1L20 7l-3-3L5 16z M14 7l3 3', clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-9-5v5l3 2', menu: 'M4 6h16M4 12h16M4 18h16', close: 'm6 6 12 12M18 6 6 18', panel: 'M3 5h18v14H3z M14 5v14', check: 'm5 12 4 4L19 6', chevron: 'm9 6 6 6-6 6',
};
export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d={paths[name]} /></svg>;
}
export const nav = [['홈', '/', 'home'], ['내 프로젝트', '/projects', 'folder'], ['전체 글', '/writing', 'file'], ['등장인물 관리', '/characters', 'users'], ['줄거리 관리', '/plots', 'lines'], ['설정', '/settings', 'settings']] as const;
export const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#444c37] px-4 py-2.5 text-sm font-semibold text-[#fffdf6] hover:bg-[#343c2b] disabled:opacity-55';
export const note = 'text-sm leading-[1.75] text-[#676451]';
export const secondary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#ded8ca] bg-[#fffdf8] px-3 py-2 text-sm font-semibold text-[#444c37] hover:bg-[#f0ecdf] disabled:opacity-55';
export const surface = 'rounded-xl border border-[#e6e0d2] bg-[#fffdf8]';
export const field = 'w-full px-3 py-2 text-base';

export function StudioArt() {
  return <svg aria-hidden="true" viewBox="0 0 400 225" className="h-full w-full">
    <defs><pattern id="desk-grain" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.55" fill="#81785a" opacity=".28" /></pattern></defs>
    <ellipse cx="224" cy="117" rx="153" ry="84" fill="url(#desk-grain)" />
    <g stroke="#877c5f" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round">
      <path d="M85 164q117 28 252 9M114 181q102 19 190 11" fill="none" opacity=".45" />
      <path d="M123 92q50-26 98 13 36-36 92-29l17 76q-55 2-100 32-47-29-110-22z" fill="#a19d7d" />
      <path d="M119 87q52-29 101 13 34-35 89-28l17 75q-58 0-97 31-52-30-113-22z" fill="#f5eedb" />
      <path d="M127 78q55-21 93 22 29-35 84-34l17 74q-52 4-92 34-46-30-108-23z" fill="#faf4e6" />
      <path d="M220 100l9 74M225 151l1 17-7 21 9-4 4 6 3-17" fill="none" />
      <path d="M138 97q37-8 68 14m-70-3q39-7 71 14m-72-2q39-6 72 13m-73-1q31-4 59 8m46-28q24-23 65-25m-63 37q23-20 65-25m-62 36q22-16 60-23m-56 31q18-12 43-16" fill="none" opacity=".62" />
      <path d="M81 129q16-34 20-77m-8 45Q69 86 72 75q16 0 21 22m4-14q-3-24 12-32 8 13-12 32m-9 24q-22 0-28-13 17-5 28 13M101 59q-9-19 1-29 11 12-1 29" fill="#d4d1b2" />
      <path d="m274 162 63-32 9 2-4 7-64 33-10 0z" fill="#666d50" /><path d="m274 162 4 10m54-40 5 9" fill="none" stroke="#f5eedb" />
      <path d="M161 46v12m-6-6h12m163-5v12m-6-6h12m21 46v8m-4-4h8" fill="none" opacity=".7" />
    </g>
  </svg>;
}

function Brand({ caption }: { caption?: ReactNode }) {
  return <Link to="/" className="flex min-h-11 min-w-0 items-center gap-2.5"><img src="/writing-logo.png" alt="" width={46} height={27} className="w-10 shrink-0 object-contain sm:w-[46px]" /><span><strong translate="no" className="block text-[13px] leading-5">MY OWN WRITING</strong>{caption ?? <span className="brand-caption block text-xs text-[#676451]">나만의 글쓰기 작업실</span>}</span></Link>;
}

function WorkspaceConnection({ online }: { online: boolean }) {
  return <span role="status" className="flex flex-wrap items-center gap-x-1.5 text-xs text-[#575448]"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${online ? 'bg-[#367048]' : 'bg-[#a73d32]'}`} /><strong>개인 작업실</strong><span className={online ? 'text-[#30633f]' : 'text-[#8a3428]'}>{online ? '연결됨' : '연결 끊김'}</span></span>;
}

function Menu({ onSelect }: { onSelect?: () => void }) {
  return <nav aria-label="주 메뉴" className="grid gap-1"><p className="mb-2 px-3 text-xs font-semibold text-[#676451]">작업실 메뉴</p>{nav.map(([label, href, icon]) => <NavLink end={href === '/'} key={href} to={href} onClick={onSelect} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${isActive ? 'bg-[#e4e7d7] font-semibold text-[#39452e]' : 'text-[#575448] hover:bg-[#ebe7da]'}`}><Icon name={icon} />{label}</NavLink>)}</nav>;
}

export function StudioShell() {
  return <StudioProvider><StudioFrame /></StudioProvider>;
}

function Breadcrumb({ label, parent, className }: { label: string; parent?: { title: string; to: To; state?: unknown }; className: string }) {
  return <nav aria-label="현재 위치" className={className}><ol className="flex min-w-0 items-center gap-2 text-sm">
    <li className="shrink-0"><Link to="/" className="inline-flex min-h-11 items-center text-[#676451] hover:underline">작업실</Link></li>
    {parent && <li className="flex min-w-0 items-center gap-2"><Icon name="chevron" size={13} /><Link to={parent.to} state={parent.state} title={parent.title} className="min-w-0 truncate py-3 font-semibold text-[#505941] underline underline-offset-4 hover:text-[#302f26]">{parent.title}</Link></li>}
    <li aria-current="page" className="flex min-w-0 items-center gap-2 font-semibold"><Icon name="chevron" size={13} /><span className="truncate" title={label}>{label}</span></li>
  </ol></nav>;
}

function StudioFrame() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const { user, online, pending, loading, data } = useStudio();
  const { pathname, search, state } = useLocation();
  const editing = pathname.startsWith('/writing/');
  const label = pathname === '/signup' ? '회원가입' : nav.find(([, href]) => href === pathname || pathname.startsWith(`${href}/`))?.[0] ?? '작업실';
  const recordLabel = pathname === '/plots' ? '줄거리' : pathname === '/characters' ? '등장인물' : undefined;
  const requested = recordLabel ? new URLSearchParams(search).get('project') : null;
  const project = recordLabel ? data.projects.find(p => p.id === requested) ?? data.projects[0] : undefined;
  const detailId = matchPath('/projects/:projectId', pathname)?.params.projectId;
  const detail = detailId && data.projects.find(p => p.id === detailId);
  const projectsSearch = typeof state?.projectsSearch === 'string' ? state.projectsSearch : '';
  const trailLabel = detail ? detail.title : editing ? '글쓰기' : project && recordLabel ? recordLabel : label;
  const trailParent = detail ? { title: '내 프로젝트', to: { pathname: '/projects', search: projectsSearch } } : project ? { title: project.title, to: `/projects/${encodeURIComponent(project.id)}`, state: { projectsSearch } } : undefined;
  return <div className="mow min-h-screen bg-[#f9f7f1] text-[#302f26]">
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#fffdf8] focus:px-4 focus:py-3">본문 바로가기</a>
    <aside className="workspace-sidebar fixed inset-y-0 left-0 hidden w-56 flex-col overflow-y-auto border-r border-[#e4ded0] bg-[#f2efe5] px-4 py-7 lg:flex xl:w-60 xl:px-5">
      <div className="mb-10 px-2"><Brand /></div><Menu />
      <div className="mt-auto border-t border-[#e3ddcf] px-2 pt-5"><WorkspaceConnection online={online} /><Link to="/settings" className="mt-1 inline-flex min-h-11 items-center pl-3.5 text-xs text-[#676451] hover:underline">{!user ? '이 브라우저에 저장' : pending ? `백업 대기 · 원고 ${pending}편` : online ? '계정에 저장 가능' : '이 브라우저에만 저장'}</Link></div>
    </aside>
    <div className={`workspace-content min-w-0 lg:ml-56 xl:ml-60 ${editing ? 'workspace-editing' : ''}`} onKeyDown={e => { if (e.key === 'Escape' && open) { setOpen(false); toggle.current?.focus(); } }}>
      <header className="workspace-topbar flex min-h-[69px] items-center justify-between gap-2 border-b border-[#e4ded0] px-4 sm:px-8 xl:px-10">
        <div className="flex min-w-0 items-center gap-2.5"><button ref={toggle} type="button" aria-expanded={open} aria-controls="mow-menu" aria-label={open ? '메뉴 닫기' : '메뉴 열기'} className="menu-toggle grid size-11 shrink-0 place-items-center rounded-lg border border-[#ded8ca] lg:hidden" onClick={() => setOpen(!open)}><Icon name={open ? 'close' : 'menu'} /></button><div className="mobile-brand min-w-0 lg:hidden"><Brand caption={<WorkspaceConnection online={online} />} /></div><Breadcrumb className="desktop-breadcrumb hidden min-w-0 lg:block" label={trailLabel} parent={trailParent} /></div>
        {!editing && <Link className={`${action} shrink-0 max-sm:px-2.5`} to="/writing/new"><Icon name="plus" size={16} /> 새 글 쓰기</Link>}
      </header>
      <div id="mow-menu" hidden={!open} className="border-b border-[#e4ded0] bg-[#f2efe5] px-4 py-4 lg:hidden"><Menu onSelect={() => setOpen(false)} /></div>
      {trailParent && <Breadcrumb className="mobile-breadcrumb border-b border-[#e4ded0] px-4 sm:px-8 lg:hidden" parent={trailParent} label={trailLabel} />}
      <main id="main-content" tabIndex={-1}><StorageNotice />{loading && <p className="mx-4 mt-4 text-sm text-[#676451] sm:mx-8" role="status">계정의 작업실을 불러오고 있어요…</p>}<div key={user?.id ?? 'local'}><Outlet /></div></main>
    </div>
  </div>;
}

function StorageNotice() {
  const { error } = useStudio();
  return error ? <p role="alert" className="mx-4 mt-4 rounded-lg bg-[#f6e8df] px-4 py-3 text-sm text-[#8a3428] sm:mx-8">{error}</p> : null;
}

export function Page({ title, intro, tools, children }: { title: string; intro: string; tools?: ReactNode; children?: ReactNode }) {
  return <div className="mx-auto max-w-[1260px] px-4 py-7 sm:px-8 sm:py-9 xl:px-10 xl:py-10"><div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div className="min-w-0"><h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1><p className={`mt-2 ${note}`}>{intro}</p></div>{tools}</div>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={`${note} px-5 py-7`}>{children}</p>;
}
