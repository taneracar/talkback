import { QueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";
import { ChatView } from "./chat/ChatView";
import { conversationQuery, conversationsQuery, toUiMessage } from "./api/queries";
import { MobileMenu, Sidebar } from "./components/Sidebar";

export const queryClient = new QueryClient();

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <div className="grid h-dvh grid-cols-1 md:grid-cols-[272px_1fr]">
      <a href="#composer" className="skip-link">
        Skip to message box
      </a>
      <Sidebar />
      <main className="flex min-h-0 flex-col">
        <MobileMenu />
        <div className="min-h-0 flex-1">
          <Outlet />
        </div>
      </main>
    </div>
  ),
  notFoundComponent: () => (
    <div className="p-8">
      <p className="text-ink">Page not found.</p>
      <Link to="/" className="underline">
        Go home
      </Link>
    </div>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  loader: async ({ context }) => {
    const list = await context.queryClient.ensureQueryData(conversationsQuery);
    if (list[0]) throw redirect({ to: "/c/$conversationId", params: { conversationId: list[0].id } });
  },
});

function ConversationPage() {
  const { conversationId } = conversationRoute.useParams();
  const { data } = useSuspenseQuery(conversationQuery(conversationId));
  // key: a fresh chat machine per conversation.
  return <ChatView key={conversationId} conversationId={conversationId} initial={data.messages.map(toUiMessage)} />;
}

const conversationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/c/$conversationId",
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.conversationId)),
  component: ConversationPage,
  errorComponent: () => (
    <div className="p-8">
      <p className="text-ink">That conversation couldn't be loaded.</p>
      <Link to="/" className="underline">
        Back to conversations
      </Link>
    </div>
  ),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, conversationRoute]),
  context: { queryClient },
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
