import { createIsomorphicFn } from "@tanstack/react-start";
import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { AppStoreButton, RuStoreButton } from "@/components/StoreButtons";
import { storeForUserAgent, storeUrlFor } from "@/lib/app-store";

// On a direct open (an ad click) the device comes from the server request;
// inside the site the browser answers for itself.
const readUserAgent = createIsomorphicFn()
  .server(async () => {
    try {
      const { getRequestHeader } = await import("@tanstack/react-start/server");
      return getRequestHeader("user-agent") ?? "";
    } catch {
      return "";
    }
  })
  .client(() => navigator.userAgent);

export const Route = createFileRoute("/app")({
  loader: async () => {
    const url = storeUrlFor(storeForUserAgent(await readUserAgent()));
    if (url) throw redirect({ href: url, statusCode: 302 });
  },
  head: () => ({
    meta: [
      { title: "Скачать приложение Aquarius" },
      { name: "description", content: "Приложение автомойки Аквариус: запись, бонусы и история визитов. Для iPhone — App Store, для Android — RuStore." },
      { property: "og:title", content: "Скачать приложение Aquarius" },
      { property: "og:description", content: "Приложение автомойки Аквариус: запись, бонусы и история визитов." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AppDownloadPage,
});

/** Fallback for visitors we cannot place on a phone: both stores, one screen. */
function AppDownloadPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <h1 className="font-display text-3xl uppercase tracking-tight">Aquarius в вашем телефоне</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Запись на мойку, бонусы и история визитов — в одном приложении.
        </p>
        <div className="mt-6 flex flex-col items-center gap-3">
          <AppStoreButton />
          <RuStoreButton />
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Не открывается? Напишите:{" "}
          <a className="underline" href="tel:+79045117396">
            +7 (904) 511-73-96
          </a>
        </p>
        <Link to="/" className="mt-4 inline-block text-xs text-muted-foreground underline">
          Автомойка Аквариус
        </Link>
      </div>
    </main>
  );
}
