import { BrandMark } from "@/components/shared/brand-mark";
import { appConfig } from "@/config/app";

/**
 * Public landing page. Organizations cannot sign up here: workspaces are
 * provisioned by the ShiftPay platform team.
 */
export default function HomePage() {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:px-6">
          <BrandMark />
        </div>
      </header>
      <main id="main-content" className="flex flex-1 items-center">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-16 text-center sm:px-6">
          <h1 className="text-3xl font-semibold sm:text-4xl">{appConfig.name}</h1>
          <p className="text-base text-muted-foreground sm:text-lg">{appConfig.description}</p>
          <p className="text-sm text-muted-foreground">
            Workspaces are set up by the {appConfig.name} team. If your organization uses {appConfig.name},
            sign in with the invitation sent by your administrator.
          </p>
        </div>
      </main>
    </div>
  );
}
