import { router } from "@inertiajs/react";
import { useState } from "react";
import { Separator } from "@/components/ui/separator";
import { CheckCircle2, AlertCircle, Home, ExternalLink, Settings } from "lucide-react";
import { LinkButton } from "@/components/ui/link-button";
import { OAuthButton } from "@/components/ui/oauth-button";
import { Button } from "@/components/ui/button";
import { AutoSaveToggle } from "@/components/auto-save-toggle";
import { AiGenerateToggle } from "@/components/ai-generate-toggle";
import { NotificationToggle } from "@/components/notification-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { ToastHandler } from "@/components/toast-handler";

interface SettingsPageProps {
  error?: string;
  success?: string;
  hasHatena: boolean;
}

export default function SettingsPage({ error, success, hasHatena }: SettingsPageProps) {
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  const disconnectHatena = () => {
    router.post(
      "/api/habu/disconnect",
      {},
      {
        onStart: () => setIsDisconnecting(true),
        onFinish: () => setIsDisconnecting(false),
      },
    );
  };

  return (
    <div className="w-full py-8">
      <ToastHandler error={error} success={success} />
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <Settings className="size-6" />
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        </div>
        <LinkButton variant="ghost" size="icon" href="/">
          <Home className="size-5" />
        </LinkButton>
      </header>
      <div className="space-y-8">
        {/* Hatena Connection */}
        <div>
          <h3 className="text-sm font-medium mb-2">Hatena Bookmark</h3>
          <div className="flex items-center gap-2 mb-3">
            {hasHatena ? (
              <>
                <CheckCircle2 className="size-5 text-green-500" />
                <span className="text-sm">Connected</span>
              </>
            ) : (
              <>
                <AlertCircle className="size-5 text-yellow-500" />
                <span className="text-sm">Not connected</span>
              </>
            )}
          </div>
          {!hasHatena && (
            <>
              <p className="text-sm text-muted-foreground mb-3">
                Connect your Hatena account to save bookmarks.
              </p>
              <OAuthButton url="/api/habu/oauth/start" size="sm">
                <ExternalLink className="size-4 mr-2" />
                Connect Hatena
              </OAuthButton>
            </>
          )}
          {hasHatena && (
            <>
              <p className="text-sm text-muted-foreground mb-3">
                Your Hatena account is connected. You can now save bookmarks!
              </p>
              <div className="flex gap-2">
                <OAuthButton url="/api/habu/oauth/start" variant="outline" size="sm">
                  <ExternalLink className="size-4 mr-2" />
                  Reconnect
                </OAuthButton>
                <Button
                  onClick={disconnectHatena}
                  disabled={isDisconnecting}
                  variant="destructive"
                  size="sm"
                >
                  Disconnect
                </Button>
              </div>
            </>
          )}
        </div>

        <Separator />

        {/* Preferences */}
        <div>
          <h3 className="text-sm font-medium mb-3">Preferences</h3>
          <div className="space-y-4">
            <ThemeToggle />
            <AutoSaveToggle />
            <AiGenerateToggle />
            <NotificationToggle />
          </div>
        </div>

        <Separator />

        {/* App Info */}
        <div>
          <h3 className="text-sm font-medium mb-2">About</h3>
          <p className="text-sm text-muted-foreground">
            habu is a PWA for quickly saving bookmarks to Hatena Bookmark.
          </p>
        </div>
      </div>
    </div>
  );
}
