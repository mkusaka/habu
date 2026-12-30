import { router } from "@inertiajs/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { RefreshCw } from "lucide-react";

export function RefreshButton() {
  const [isPending, setIsPending] = useState(false);

  const handleRefresh = () => {
    router.reload({
      only: ["result"],
      onStart: () => setIsPending(true),
      onFinish: () => setIsPending(false),
    });
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={isPending}
          aria-label="Refresh"
        >
          <RefreshCw className={`size-4 ${isPending ? "animate-spin" : ""}`} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Refresh</TooltipContent>
    </Tooltip>
  );
}
