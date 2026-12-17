import type { RouteObject } from "react-router";
import App from "./App";
import Home from "./pages/Home";
import EditorPage from "./pages/Editor";
import { Missing, ProjectDetail, ProjectsPage, Settings, WritingList } from "./pages/Library";
import { CharactersPage, PlotsPage } from "./pages/Records";
import { Signup } from "./pages/Signup";
import { StudioShell } from "./studio/ui";

// Every page of the app is listed here, and only here. main.tsx builds the router from this
// array and exposes it as window.__baze.routes so the BAZE preview can list the pages.
// App (src/App.tsx) is the shell around every page; it renders the current page in <Outlet />.
// A page only the owner opens carries handle: { owner: true }: the preview's page list groups it
// apart from the visitor pages. The owner layer is in src/owner/ (src/owner/OWNER.md).
export const routes: RouteObject[] = [
  {
    element: <App />,
    children: [
      { element: <StudioShell />, children: [
        { index: true, element: <Home /> },
        { path: "projects", element: <ProjectsPage /> },
        { path: "projects/:projectId", element: <ProjectDetail /> },
        { path: "writing", element: <WritingList /> },
        { path: "writing/new", element: <EditorPage /> },
        { path: "writing/:writingId", element: <EditorPage /> },
        { path: "characters", element: <CharactersPage /> },
        { path: "plots", element: <PlotsPage /> },
        { path: "settings", element: <Settings /> },
        { path: "signup", element: <Signup /> },
        { path: "*", element: <Missing label="페이지" to="/" /> },
      ] },
    ],
  },
];
