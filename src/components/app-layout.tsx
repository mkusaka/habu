import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { BackgroundSyncFallback } from "@/components/background-sync";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeColorSync } from "@/components/theme-color-sync";
import { BottomNav, SideNav } from "@/components/bottom-nav";

export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <ThemeColorSync />
      <ServiceWorkerRegister />
      <BackgroundSyncFallback />
      <TooltipProvider>
        {/* scroll-region: the element whose scroll position Inertia resets and restores */}
        <main scroll-region="" className="h-full bg-background overflow-y-auto pb-16 md:pb-0">
          <div className="max-w-4xl mx-auto px-4 flex">
            <SideNav />
            <div className="flex-1 min-w-0">{children}</div>
          </div>
          <BottomNav />
        </main>
      </TooltipProvider>
      <Toaster />
    </ThemeProvider>
  );
}
