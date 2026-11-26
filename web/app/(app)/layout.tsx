import { signOut } from "@/app/login/actions";
import { BottomNav, TopNav } from "@/components/shell/app-nav";
import { CommandSearch } from "@/components/shell/command-search";
import { requireUser } from "@/lib/auth";
import { searchIndex } from "@/lib/search-data";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await requireUser();
  const items = await searchIndex();
  return (
    <>
      <TopNav
        signOut={
          <form action={signOut}>
            <button type="submit" className="text-muted-foreground hover:text-foreground text-sm">
              Salir
            </button>
          </form>
        }
      />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-10 px-5 pt-8 pb-28 md:pb-16">{children}</main>
      <BottomNav />
      <CommandSearch items={items} />
    </>
  );
}
