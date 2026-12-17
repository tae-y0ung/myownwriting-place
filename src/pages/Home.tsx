import { Link } from 'react-router';
import { sortedWriting, useStudio } from '../studio/store';
import { action, Empty, Icon, note, StudioArt, surface } from '../studio/ui';
import { WritingRows } from './Library';

export default function Home() {
  const { data, user, connected } = useStudio();
  const recent = sortedWriting(data).slice(0, 3);
  return <div className="mx-auto max-w-[1260px] px-4 py-7 sm:px-8 sm:py-9 xl:px-10 xl:py-10">
    <section className="relative isolate overflow-hidden rounded-xl border border-[#e5dcc7] bg-[#f0ead9] px-5 py-8 sm:px-8 sm:py-11 xl:px-10 xl:py-13">
      <div className="relative z-10 max-w-max"><p className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#565d43]"><Icon name="pen" size={16} /> 나의 문학 작업실</p><h1 className="font-display text-3xl font-bold leading-tight tracking-tight sm:text-[42px] xl:text-[47px]">오늘도, 한 문장부터.</h1><p className={`mt-3 ${note}`}>머릿속을 맴돌던 이야기, 여기에 천천히 적어 보세요.</p><Link to={recent[0] ? `/writing/${recent[0].id}` : '/writing/new'} className={`${action} mt-6`}><Icon name="pen" size={16} /> {recent[0] ? '이어서 쓰기' : '첫 글 쓰기'}</Link></div>
      <div className="pointer-events-none absolute inset-y-0 right-1 hidden w-[39%] md:block xl:right-5 xl:w-[43%]"><StudioArt /></div>
    </section>
    <div className="mt-8 grid gap-7 lg:grid-cols-[1.55fr_1fr] xl:gap-8">
      <section className="min-w-0"><div className="mb-3 flex min-h-11 items-center justify-between gap-2"><h2 className="flex items-center gap-2.5 text-lg font-bold"><span className="text-[#60674d]"><Icon name="clock" /></span>최근에 쓴 글</h2><Link to="/writing" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941]">전체 글 <Icon name="arrow" size={15} /></Link></div><WritingRows items={recent} /></section>
      <section className="min-w-0"><div className="mb-3 flex min-h-11 items-center justify-between gap-2"><h2 className="flex items-center gap-2.5 text-lg font-bold"><span className="text-[#60674d]"><Icon name="folder" /></span>내 프로젝트</h2><Link to="/projects" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#505941]">모두 보기 <Icon name="arrow" size={15} /></Link></div>
        <div className={`${surface} divide-y divide-[#e9e4d7]`}>{data.projects.length ? data.projects.slice(0, 3).map(project => <Link className="flex items-center gap-3 px-4 py-4 first:rounded-t-xl last:rounded-b-xl hover:bg-[#f8f5ec] sm:px-5" to={`/projects/${project.id}`} key={project.id}><span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#e9eadc] text-[#555e42]"><Icon name="book" /></span><span className="min-w-0 flex-1"><strong className="block truncate text-[15px]">{project.title}</strong><span className="block truncate text-xs text-[#676451]">{project.sample && '예시 프로젝트 · '}글 {data.manuscripts.filter(w => w.projectId === project.id).length}편</span></span><Icon name="chevron" size={16} /></Link>) : <Empty>프로젝트를 만들면 여기에 보여요.</Empty>}</div>
      </section>
    </div>
    <footer className="mt-9 flex flex-wrap items-center justify-between gap-2 border-t border-[#e6e0d2] pt-4 text-xs text-[#676451]"><span>나만의 이야기로 채워 가는 공간</span><Link className="inline-flex min-h-11 items-center gap-2 hover:underline" to="/settings"><span className="size-1.5 rounded-full bg-[#737c54]" /> {user ? connected ? '계정에 저장돼요' : '연결을 기다리고 있어요' : '이 브라우저에만 저장돼요'}</Link></footer>
  </div>;
}
