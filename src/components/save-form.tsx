import { router } from "@inertiajs/react";
import { useState, useEffect, useCallback } from "react";
import { queueBookmark } from "@/lib/bookmark-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { toast } from "sonner";
import { isBodyWithinLimit } from "@/lib/hatena-body-limit";
import { WorkflowProgress } from "@/components/workflow-progress";
import {
  formatWorkflowStepMeta,
  initBookmarkSuggestionSteps,
  orderedBookmarkSuggestionSteps,
  readSseStream,
  type WorkflowStepState,
  type WorkflowStepStatus,
} from "@/lib/bookmark-suggestion-progress";
import {
  Bookmark,
  Loader2,
  WifiOff,
  AlertCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Copy,
  Pencil,
  Search,
  Settings,
} from "lucide-react";
import { LinkButton } from "@/components/ui/link-button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

interface SaveFormProps {
  initialUrl: string;
  initialTitle: string;
  initialComment: string;
  hasHatena: boolean;
  autoClose: boolean;
}

interface DraftData {
  url: string;
  title: string;
  comment: string;
  context: string;
  timestamp: number;
}

const DRAFT_KEY = "habu-draft";
const DRAFT_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours

// Save draft to localStorage
function saveDraft(url: string, title: string, comment: string, context: string) {
  if (!url && !title && !comment && !context) {
    localStorage.removeItem(DRAFT_KEY);
    return;
  }
  const draft: DraftData = { url, title, comment, context, timestamp: Date.now() };
  localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

// Load draft from localStorage
function loadDraft(): DraftData | null {
  try {
    const stored = localStorage.getItem(DRAFT_KEY);
    if (!stored) return null;
    const draft = JSON.parse(stored) as DraftData;
    // Check if draft is expired
    if (Date.now() - draft.timestamp > DRAFT_EXPIRY_MS) {
      localStorage.removeItem(DRAFT_KEY);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

// Clear draft from localStorage
function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
}

// Validate URL format
function isValidUrl(urlString: string): boolean {
  if (!urlString) return false;
  try {
    const url = new URL(urlString);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// Debounce hook
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debouncedValue;
}

// Without a server request, so that it also works offline
function showSavedPage(hasHatena: boolean) {
  router.replace({ component: "saved", url: "/saved", props: { hasHatena } });
}

export function SaveForm({
  initialUrl,
  initialTitle,
  initialComment,
  hasHatena,
  autoClose,
}: SaveFormProps) {
  const [url, setUrl] = useState(initialUrl);
  const [title, setTitle] = useState(initialTitle);
  const [comment, setComment] = useState(initialComment);
  const [context, setContext] = useState("");
  const [showContext, setShowContext] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [isFetchingTitle, setIsFetchingTitle] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [workflowRunId, setWorkflowRunId] = useState<string | null>(null);
  const [workflowSteps, setWorkflowSteps] = useState<Record<string, WorkflowStepState>>(() =>
    initBookmarkSuggestionSteps(),
  );
  const [generatedResult, setGeneratedResult] = useState<{
    summary?: string;
    tags?: string[];
    formattedComment?: string;
    markdown?: string;
    markdownError?: string;
    metadata?: {
      title?: string;
      description?: string;
      lang?: string;
      ogType?: string;
      siteName?: string;
      keywords?: string;
      author?: string;
    };
    webContext?: string;
  } | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [isCheckingBookmark, setIsCheckingBookmark] = useState(false);
  const [existingBookmark, setExistingBookmark] = useState<{
    url: string;
    comment: string;
    tags: string[];
  } | null>(null);
  const [showExistingDialog, setShowExistingDialog] = useState(false);

  const debouncedUrl = useDebounce(url, 500);

  // Restore draft on mount (only if no initial values from URL params)
  useEffect(() => {
    if (!initialUrl && !initialTitle && !initialComment) {
      const draft = loadDraft();
      if (draft && (draft.url || draft.title || draft.comment || draft.context)) {
        setUrl(draft.url);
        setTitle(draft.title);
        setComment(draft.comment);
        setContext(draft.context || "");
        if (draft.context) setShowContext(true);
        setDraftRestored(true);
      }
    }
  }, [initialUrl, initialTitle, initialComment]);

  // Save draft when fields change (debounced)
  const debouncedTitle = useDebounce(title, 500);
  const debouncedComment = useDebounce(comment, 500);
  const debouncedContext = useDebounce(context, 500);

  useEffect(() => {
    // Don't save draft if we just restored it
    if (draftRestored) {
      setDraftRestored(false);
      return;
    }
    saveDraft(debouncedUrl, debouncedTitle, debouncedComment, debouncedContext);
  }, [debouncedUrl, debouncedTitle, debouncedComment, debouncedContext, draftRestored]);

  // Update URL params when form fields change (sync with share redirect format)
  useEffect(() => {
    const params = new URLSearchParams();
    if (autoClose) params.set("ac", "true");
    if (debouncedUrl) params.set("url", debouncedUrl);
    if (debouncedTitle) params.set("title", debouncedTitle);
    if (debouncedComment) params.set("text", debouncedComment);

    const search = params.toString();
    const newPath = search ? `/?${search}` : "/";

    // Only update if different from current URL
    if (window.location.search !== (search ? `?${search}` : "")) {
      router.replace({ url: newPath, preserveState: true, preserveScroll: true });
    }
  }, [debouncedUrl, debouncedTitle, debouncedComment, autoClose]);

  // Track online status
  useEffect(() => {
    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      if (!hasHatena) {
        toast.info("You're back online!", {
          description: "Connect to Hatena Bookmark in Settings to sync your bookmarks.",
          action: {
            label: "Settings",
            onClick: () => router.visit("/settings"),
          },
        });
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      toast.warning("You're offline", {
        description: "Bookmarks will be saved locally and synced when online.",
      });
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [hasHatena]);

  // Fetch title when URL changes (debounced)
  const fetchTitle = useCallback(
    async (targetUrl: string) => {
      if (!isValidUrl(targetUrl) || !isOnline) return;

      setIsFetchingTitle(true);
      try {
        const response = await fetch(`/api/habu/meta?url=${encodeURIComponent(targetUrl)}`);
        if (response.ok) {
          const data = (await response.json()) as { title?: string };
          if (data.title && !title) {
            setTitle(data.title);
          }
        }
      } catch {
        // Ignore fetch errors - title is optional
      } finally {
        setIsFetchingTitle(false);
      }
    },
    [isOnline, title],
  );

  useEffect(() => {
    if (debouncedUrl && isValidUrl(debouncedUrl) && !initialTitle) {
      fetchTitle(debouncedUrl);
    }
  }, [debouncedUrl, fetchTitle, initialTitle]);

  // Check if bookmark already exists (debounced)
  const checkExistingBookmark = useCallback(
    async (targetUrl: string) => {
      if (!isValidUrl(targetUrl) || !isOnline || !hasHatena) return;

      setIsCheckingBookmark(true);
      setExistingBookmark(null);
      try {
        const response = await fetch(`/api/habu/bookmark?url=${encodeURIComponent(targetUrl)}`, {
          credentials: "include",
        });
        if (response.ok) {
          const data = (await response.json()) as {
            url: string;
            comment: string;
            tags: string[];
          };
          setExistingBookmark(data);
          setShowExistingDialog(true);
        }
        // 404 means bookmark doesn't exist - that's fine
      } catch {
        // Ignore errors - existence check is optional
      } finally {
        setIsCheckingBookmark(false);
      }
    },
    [isOnline, hasHatena],
  );

  useEffect(() => {
    if (debouncedUrl && isValidUrl(debouncedUrl)) {
      checkExistingBookmark(debouncedUrl);
    }
  }, [debouncedUrl, checkExistingBookmark]);

  // Validate URL on change
  const handleUrlChange = (value: string) => {
    setUrl(value);
    // Clear title when URL changes (will be re-fetched)
    if (value !== url) {
      setTitle("");
    }
    if (!value) {
      setUrlError(null);
    } else if (!isValidUrl(value)) {
      setUrlError("Please enter a valid URL (e.g., https://example.com)");
    } else {
      setUrlError(null);
    }
  };

  const isUrlValid = url && isValidUrl(url);
  const isCommentTooLong = isUrlValid && comment && !isBodyWithinLimit(url, comment);

  const handleGenerate = async () => {
    if (!url) {
      toast.error("URL is required");
      return;
    }

    if (!isValidUrl(url)) {
      toast.error("Please enter a valid URL");
      return;
    }

    setIsGenerating(true);
    setGeneratedResult(null);
    setWorkflowRunId(null);
    setWorkflowSteps(initBookmarkSuggestionSteps(url));

    try {
      const response = await fetch("/api/habu/suggest?stream=1", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        credentials: "include",
        body: JSON.stringify({ url, userContext: context || undefined }),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(text || "Failed to generate");
      }

      if (!response.body) {
        throw new Error("Streaming not supported");
      }

      let gotResult = false;

      await readSseStream(response.body, ({ event, data }) => {
        if (!data) return;

        if (event === "preflight") {
          try {
            const payload = JSON.parse(data) as {
              stage?: string;
              markdown?: string;
              markdownError?: string;
              metadata?: {
                title?: string;
                description?: string;
                lang?: string;
                ogType?: string;
                siteName?: string;
                keywords?: string;
                author?: string;
              };
              summary?: string;
              tags?: string[];
            };

            if (payload.stage === "fetch_markdown_done") {
              setGeneratedResult((prev) => ({
                ...prev,
                markdown: payload.markdown || prev?.markdown,
                markdownError: payload.markdownError || prev?.markdownError,
              }));
            }

            if (payload.stage === "fetch_metadata_done" && payload.metadata) {
              setGeneratedResult((prev) => ({
                ...prev,
                metadata: payload.metadata,
              }));
            }

            if (payload.stage === "generate_summary_done" && payload.summary) {
              setGeneratedResult((prev) => ({
                ...prev,
                summary: payload.summary,
              }));
            }

            if (payload.stage === "generate_tags_done" && payload.tags) {
              setGeneratedResult((prev) => ({
                ...prev,
                tags: payload.tags,
              }));
            }
          } catch {
            // ignore parse errors
          }
          return;
        }

        if (event === "workflow") {
          try {
            const payload = JSON.parse(data) as {
              type?: string;
              payload?: {
                runId?: string;
                id?: string;
                status?: string;
                startedAt?: number;
                endedAt?: number;
                meta?: { provider?: string; model?: string; api?: string };
              };
            };

            if (payload.type === "run-created" && payload.payload?.runId) {
              setWorkflowRunId(payload.payload.runId);
              return;
            }

            if (payload.type === "step-start" && payload.payload?.id) {
              const stepId = payload.payload.id;
              setWorkflowSteps((prev) => {
                const existing = prev[stepId];
                if (!existing) return prev;
                return {
                  ...prev,
                  [stepId]: {
                    ...existing,
                    status: "running",
                    startedAt: payload.payload?.startedAt ?? existing.startedAt ?? Date.now(),
                    detail: formatWorkflowStepMeta(payload.payload?.meta) ?? existing.detail,
                  },
                };
              });
              return;
            }

            if (payload.type === "step-waiting" && payload.payload?.id) {
              const stepId = payload.payload.id;
              setWorkflowSteps((prev) => {
                const existing = prev[stepId];
                if (!existing) return prev;
                return {
                  ...prev,
                  [stepId]: {
                    ...existing,
                    status: "waiting",
                    startedAt: payload.payload?.startedAt ?? existing.startedAt ?? Date.now(),
                    detail: formatWorkflowStepMeta(payload.payload?.meta) ?? existing.detail,
                  },
                };
              });
              return;
            }

            if (payload.type === "step-result" && payload.payload?.id) {
              const stepId = payload.payload.id;
              const statusRaw = payload.payload.status ?? "success";
              const status: WorkflowStepStatus =
                statusRaw === "failed"
                  ? "failed"
                  : statusRaw === "canceled"
                    ? "canceled"
                    : statusRaw === "waiting"
                      ? "waiting"
                      : "success";

              setWorkflowSteps((prev) => {
                const existing = prev[stepId];
                if (!existing) return prev;
                return {
                  ...prev,
                  [stepId]: {
                    ...existing,
                    status,
                    endedAt: payload.payload?.endedAt ?? existing.endedAt ?? Date.now(),
                    detail: formatWorkflowStepMeta(payload.payload?.meta) ?? existing.detail,
                  },
                };
              });
            }
          } catch {
            // ignore
          }
          return;
        }

        if (event === "result") {
          try {
            const payload = JSON.parse(data) as {
              success: boolean;
              error?: string;
              summary?: string;
              tags?: string[];
              formattedComment?: string;
              markdown?: string;
              markdownError?: string;
              metadata?: {
                title?: string;
                description?: string;
                lang?: string;
                ogType?: string;
                siteName?: string;
                keywords?: string;
                author?: string;
              };
              webContext?: string;
            };
            if (!payload.success) throw new Error(payload.error || "Failed to generate");

            gotResult = true;
            setGeneratedResult({
              summary: payload.summary,
              tags: payload.tags,
              formattedComment: payload.formattedComment,
              markdown: payload.markdown,
              markdownError: payload.markdownError,
              metadata: payload.metadata,
              webContext: payload.webContext,
            });
          } catch (e) {
            toast.error("Generation failed", {
              description: e instanceof Error ? e.message : "Unknown error",
            });
          }
          return;
        }

        if (event === "error") {
          try {
            const payload = JSON.parse(data) as { message?: string };
            toast.error("Generation failed", { description: payload.message || "Unknown error" });
          } catch {
            toast.error("Generation failed");
          }
        }
      });

      if (!gotResult) {
        throw new Error("Failed to generate");
      }

      toast.success("Generated!", { description: "AI-generated summary and tags are ready." });
    } catch (error) {
      toast.error("Generation failed", {
        description: error instanceof Error ? error.message : "Unknown error",
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Failed to copy");
    }
  };

  const handleSaveWithComment = async (commentToSave: string) => {
    if (!url) {
      toast.error("URL is required");
      return;
    }

    if (!isValidUrl(url)) {
      toast.error("Please enter a valid URL");
      return;
    }

    setIsSaving(true);

    // Check AI generation setting (default: false = skip AI generation)
    const aiGenerateEnabled = localStorage.getItem("habu-ai-generate") === "true";
    const skipAiGeneration = !aiGenerateEnabled;

    // Fire-and-forget: queue the bookmark
    queueBookmark(url, title, commentToSave, skipAiGeneration, context || undefined);

    toast.success("Bookmark saved!", {
      description:
        hasHatena && isOnline
          ? "Syncing with Hatena Bookmark..."
          : "Will sync when connected to Hatena.",
    });

    // Clear form and draft
    setUrl("");
    setTitle("");
    setComment("");
    setContext("");
    setShowContext(false);
    setWorkflowRunId(null);
    setWorkflowSteps(initBookmarkSuggestionSteps());
    setGeneratedResult(null);
    clearDraft();
    setIsSaving(false);

    if (autoClose) window.close();

    // If the window remains open, show the saved page
    showSavedPage(hasHatena);
  };

  const handleSave = () => {
    handleSaveWithComment(comment);
  };

  // Auto-save on mount if enabled and has URL
  useEffect(() => {
    const autoSave = localStorage.getItem("habu-auto-save") === "true";
    if (autoSave && initialUrl && isValidUrl(initialUrl)) {
      // Check AI generation setting (default: false = skip AI generation)
      const aiGenerateEnabled = localStorage.getItem("habu-ai-generate") === "true";
      const skipAiGeneration = !aiGenerateEnabled;

      // Fire-and-forget: queue the bookmark (no context available for auto-save)
      queueBookmark(initialUrl, initialTitle, initialComment, skipAiGeneration);

      // Clear form fields and draft since we're auto-saving
      setUrl("");
      setTitle("");
      setComment("");
      setContext("");
      setShowContext(false);
      setWorkflowRunId(null);
      setWorkflowSteps(initBookmarkSuggestionSteps());
      setGeneratedResult(null);
      clearDraft();

      if (autoClose) window.close();

      // If the window remains open, show the saved page
      showSavedPage(hasHatena);
    }
    // Only run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="w-full py-8">
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <Bookmark className="size-6" />
          <h1 className="text-2xl font-bold tracking-tight">habu</h1>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton href="/search" variant="ghost" size="icon">
            <Search className="size-5" />
          </LinkButton>
          <LinkButton href="/settings" variant="ghost" size="icon">
            <Settings className="size-5" />
          </LinkButton>
        </div>
      </header>
      <div className="space-y-6">
        {/* Status messages */}
        {!isOnline && (
          <div className="flex items-center gap-2 p-3 bg-yellow-50 dark:bg-yellow-900/20 rounded-md text-sm">
            <WifiOff className="size-4 text-yellow-600" />
            <span className="text-yellow-800 dark:text-yellow-200">
              Offline - bookmarks will sync when online
            </span>
          </div>
        )}

        {isOnline && !hasHatena && (
          <div className="flex items-center gap-2 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-md text-sm">
            <AlertCircle className="size-4 text-blue-600" />
            <span className="text-blue-800 dark:text-blue-200">
              <button
                onClick={() => router.visit("/settings")}
                className="underline hover:no-underline"
              >
                Connect to Hatena
              </button>{" "}
              to sync bookmarks
            </span>
          </div>
        )}

        {/* Form */}
        <FieldGroup className="gap-5">
          <Field data-invalid={urlError ? true : undefined}>
            <FieldLabel htmlFor="url" className="items-center">
              URL
              {isCheckingBookmark && <Loader2 className="size-3 animate-spin" />}
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="url"
                type="url"
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                placeholder="https://example.com"
                aria-invalid={urlError ? true : undefined}
              />
            </InputGroup>
            <FieldError>{urlError}</FieldError>
          </Field>

          <Field>
            <FieldLabel htmlFor="title" className="items-center">
              Title
              {isFetchingTitle && <Loader2 className="size-3 animate-spin" />}
            </FieldLabel>
            <InputGroup data-disabled={isFetchingTitle ? true : undefined}>
              <InputGroupInput
                id="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isFetchingTitle ? "Fetching..." : "Page title (auto-filled)"}
                disabled={isFetchingTitle}
              />
            </InputGroup>
          </Field>

          <Field data-invalid={isCommentTooLong ? true : undefined}>
            <FieldLabel htmlFor="comment">Comment (optional)</FieldLabel>
            <InputGroup>
              <InputGroupTextarea
                id="comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Your comment"
                rows={3}
                aria-invalid={isCommentTooLong ? true : undefined}
              />
            </InputGroup>
            <FieldError>
              {isCommentTooLong
                ? "Comment is too long for this URL. Please shorten your comment."
                : undefined}
            </FieldError>
          </Field>
        </FieldGroup>

        {/* Context Toggle */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowContext(!showContext)}
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            {showContext ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            <span>Add context for AI generation</span>
          </button>
          {showContext && (
            <Field>
              <FieldLabel htmlFor="context">
                Context (for pages that fail to fetch or need extra info)
              </FieldLabel>
              <InputGroup>
                <InputGroupTextarea
                  id="context"
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="Paste page content, add notes, or provide context for AI to use..."
                  rows={5}
                  className="text-sm"
                />
              </InputGroup>
              <FieldDescription className="text-xs">
                This context will be used when generating summaries and tags. Useful for bot-blocked
                pages or to add supplementary information.
              </FieldDescription>
            </Field>
          )}
        </div>

        {(isGenerating || workflowRunId) && (
          <WorkflowProgress
            isRunning={isGenerating}
            runId={workflowRunId}
            steps={orderedBookmarkSuggestionSteps(workflowSteps, {
              hideInternalSteps: true,
              hasUserContext: !!context,
            })}
          />
        )}

        {/* Generated Result */}
        {generatedResult &&
          (generatedResult.summary || generatedResult.tags || generatedResult.formattedComment) && (
            <div className="p-3 bg-muted rounded-md space-y-3 text-sm">
              {/* AI Generated Summary */}
              <div>
                <div className="font-medium flex items-center gap-2 mb-2">
                  <Sparkles className="size-4 text-primary" />
                  Generated Preview
                </div>
                {generatedResult.tags && generatedResult.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-2">
                    {generatedResult.tags.map((tag, i) => (
                      <Badge key={i} variant="secondary">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                {generatedResult.summary && (
                  <p className="text-muted-foreground">{generatedResult.summary}</p>
                )}
                {generatedResult.formattedComment && (
                  <div className="pt-2 border-t">
                    <p className="text-xs text-muted-foreground mb-1">Formatted comment:</p>
                    <code className="text-xs bg-background p-2 rounded block break-all">
                      {generatedResult.formattedComment}
                    </code>
                    <div className="flex gap-2 mt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setComment(generatedResult.formattedComment!);
                          toast.success("Applied generated comment");
                        }}
                        className="flex-1"
                      >
                        Apply
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          // Use formattedComment directly instead of relying on state update
                          const newComment = generatedResult.formattedComment!;
                          setComment(newComment);
                          handleSaveWithComment(newComment);
                        }}
                        disabled={isSaving}
                        className="flex-1"
                      >
                        {isSaving ? "Saving..." : "Apply & Save"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

        {/* Raw Content (debug) - shown during workflow or after generation */}
        {generatedResult &&
          (generatedResult.markdown ||
            generatedResult.markdownError ||
            generatedResult.metadata ||
            generatedResult.webContext ||
            generatedResult.summary ||
            generatedResult.tags) && (
            <div className="p-3 bg-muted rounded-md text-sm">
              <details className="mt-1 group">
                <summary className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer list-none">
                  <ChevronDown className="size-3 transition-transform group-open:rotate-180" />
                  <span>Raw content (debug)</span>
                </summary>

                <div className="mt-2 space-y-3">
                  {/* Metadata */}
                  {generatedResult.metadata && Object.keys(generatedResult.metadata).length > 0 && (
                    <details className="rounded border border-border/50 bg-background/40 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none">
                        <div className="flex items-center gap-1">
                          <Info className="size-3" />
                          Metadata
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(
                              JSON.stringify(generatedResult.metadata, null, 2),
                              "Metadata",
                            );
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <div className="mt-2 bg-background p-2 rounded text-xs space-y-1">
                        {generatedResult.metadata.title && (
                          <div>
                            <span className="text-muted-foreground">title:</span>{" "}
                            {generatedResult.metadata.title}
                          </div>
                        )}
                        {generatedResult.metadata.description && (
                          <div>
                            <span className="text-muted-foreground">description:</span>{" "}
                            {generatedResult.metadata.description}
                          </div>
                        )}
                        {generatedResult.metadata.siteName && (
                          <div>
                            <span className="text-muted-foreground">site:</span>{" "}
                            {generatedResult.metadata.siteName}
                          </div>
                        )}
                        {generatedResult.metadata.lang && (
                          <div>
                            <span className="text-muted-foreground">lang:</span>{" "}
                            {generatedResult.metadata.lang}
                          </div>
                        )}
                        {generatedResult.metadata.ogType && (
                          <div>
                            <span className="text-muted-foreground">type:</span>{" "}
                            {generatedResult.metadata.ogType}
                          </div>
                        )}
                        {generatedResult.metadata.keywords && (
                          <div>
                            <span className="text-muted-foreground">keywords:</span>{" "}
                            {generatedResult.metadata.keywords}
                          </div>
                        )}
                        {generatedResult.metadata.author && (
                          <div>
                            <span className="text-muted-foreground">author:</span>{" "}
                            {generatedResult.metadata.author}
                          </div>
                        )}
                      </div>
                    </details>
                  )}

                  {/* Generated Summary */}
                  {generatedResult.summary && (
                    <details className="rounded border border-border/50 bg-background/40 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none">
                        <div className="flex items-center gap-1">
                          <Info className="size-3" />
                          Generated summary ({generatedResult.summary.length} chars)
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(generatedResult.summary!, "Summary");
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <ScrollArea className="mt-2 max-h-48 rounded bg-background">
                        <pre className="p-2 text-xs whitespace-pre-wrap break-all">
                          {generatedResult.summary}
                        </pre>
                      </ScrollArea>
                    </details>
                  )}

                  {/* Generated Tags */}
                  {generatedResult.tags && generatedResult.tags.length > 0 && (
                    <details className="rounded border border-border/50 bg-background/40 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none">
                        <div className="flex items-center gap-1">
                          <Info className="size-3" />
                          Generated tags ({generatedResult.tags.length} tags)
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(generatedResult.tags!.join(", "), "Tags");
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <div className="mt-2 bg-background p-2 rounded text-xs flex flex-wrap gap-1">
                        {generatedResult.tags.map((tag, i) => (
                          <Badge key={i} variant="secondary">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    </details>
                  )}

                  {/* Web Context */}
                  {generatedResult.webContext && (
                    <details className="rounded border border-border/50 bg-background/40 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none">
                        <div className="flex items-center gap-1">
                          <Info className="size-3" />
                          Web Search Context
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(generatedResult.webContext!, "Web Context");
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <ScrollArea className="mt-2 max-h-48 rounded bg-background">
                        <pre className="p-2 text-xs whitespace-pre-wrap break-all">
                          {generatedResult.webContext}
                        </pre>
                      </ScrollArea>
                    </details>
                  )}

                  {/* Markdown */}
                  {generatedResult.markdown ? (
                    <details className="rounded border border-border/50 bg-background/40 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none">
                        <div className="flex items-center gap-1">
                          <FileText className="size-3" />
                          Markdown ({generatedResult.markdown.length.toLocaleString()} chars)
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(generatedResult.markdown!, "Markdown");
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <ScrollArea className="mt-2 max-h-64 rounded bg-background">
                        <pre className="p-2 text-xs whitespace-pre-wrap break-all">
                          {generatedResult.markdown}
                        </pre>
                      </ScrollArea>
                    </details>
                  ) : generatedResult.markdownError ? (
                    <details className="rounded border border-yellow-200/60 bg-yellow-50/60 dark:border-yellow-900/50 dark:bg-yellow-900/20 p-2">
                      <summary className="flex items-center justify-between text-xs font-medium cursor-pointer list-none text-yellow-700 dark:text-yellow-200">
                        <div className="flex items-center gap-1">
                          <AlertCircle className="size-3" />
                          Markdown fetch error
                        </div>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleCopy(generatedResult.markdownError!, "Markdown error");
                          }}
                          className="text-yellow-600 hover:text-yellow-900 dark:text-yellow-200 dark:hover:text-yellow-100"
                        >
                          <Copy className="size-3" />
                        </button>
                      </summary>
                      <ScrollArea className="mt-2 max-h-24 rounded">
                        <pre className="p-2 text-xs text-yellow-800 dark:text-yellow-200 whitespace-pre-wrap break-all">
                          {generatedResult.markdownError}
                        </pre>
                      </ScrollArea>
                    </details>
                  ) : null}
                </div>
              </details>
            </div>
          )}

        {/* Action Buttons */}
        <div className="flex gap-2">
          <Button
            onClick={handleGenerate}
            disabled={!isUrlValid || isGenerating || !hasHatena || !isOnline}
            variant="outline"
            className="flex-1"
            size="lg"
          >
            {isGenerating ? (
              <>
                <Loader2 className="size-4 mr-2 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles className="size-4 mr-2" />
                Generate
              </>
            )}
          </Button>

          <Button
            onClick={handleSave}
            disabled={!isUrlValid || isSaving || !!isCommentTooLong}
            className="flex-1"
            size="lg"
          >
            {isSaving ? (
              <>
                <Loader2 className="size-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              "Save"
            )}
          </Button>
        </div>
      </div>

      {/* Existing Bookmark Dialog */}
      <AlertDialog open={showExistingDialog} onOpenChange={setShowExistingDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Pencil className="size-5" />
              Bookmark already exists
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>This URL is already bookmarked. Would you like to edit it?</p>
                {existingBookmark && (
                  <div className="mt-3 p-3 bg-muted rounded-md text-sm">
                    {existingBookmark.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-2">
                        {existingBookmark.tags.map((tag, i) => (
                          <Badge key={i} variant="secondary">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {existingBookmark.comment && (
                      <p className="text-muted-foreground break-all">
                        {existingBookmark.comment.replace(/\[[^\]]+\]/g, "").trim() ||
                          "(tags only)"}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Add new anyway</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                // Use the input URL directly, as API response may not include url field
                router.visit(`/bookmarks/detail?url=${encodeURIComponent(url)}`);
              }}
            >
              Edit existing
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
