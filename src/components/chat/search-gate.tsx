import { AlertCircle } from "lucide-react";
import { LinkButton } from "@/components/ui/link-button";

const GATES = {
  "signed-out": {
    message: "You need to sign in to use page search.",
    href: "/",
    action: "Back to Home",
  },
  "no-hatena": {
    message: "Connect your Hatena account to use bookmark search.",
    href: "/settings",
    action: "Open Settings",
  },
};

/** Props of a search page: its own, or why the visitor cannot use it. */
export type SearchPageProps<T> = { gate: keyof typeof GATES } | (T & { gate?: undefined });

export function SearchGate({ gate }: { gate: keyof typeof GATES }) {
  const { message, href, action } = GATES[gate];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-4 py-16 text-center">
      <div className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        <AlertCircle className="size-4" />
        <span>{message}</span>
      </div>
      <LinkButton href={href} variant="outline">
        {action}
      </LinkButton>
    </div>
  );
}
