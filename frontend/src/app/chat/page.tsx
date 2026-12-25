"use client";

import { useEffect, useState, useMemo, useRef, Suspense, type ReactNode } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { getChatDetail, getArtifactUrl, getWorkspaceFileUrl } from "@/lib/api";
import { ChatDetail, Message, ToolCall, ArtifactItem } from "@/lib/types";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { 
  ArrowLeft, 
  FileText, 
  Cpu, 
  User, 
  Bot, 
  Terminal,
  TriangleAlert,
  ExternalLink,
  Download,
  FileJson,
  FileCode,
  Brain,
  Bell,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ArrowUp,
  ArrowDown,
  Copy,
  Check,
  FileEdit,
  FilePlus,
  Image as ImageIcon,
  File,
  Layers,
  ChevronDown,
  Menu,
  Link2
} from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function parseStepHash(hash: string): number | null {
  const match = /^#step-(\d+)$/.exec(hash);
  if (!match) return null;
  const step = Number(match[1]);
  return Number.isSafeInteger(step) ? step : null;
}

function stripHrefSuffix(href: string): string {
  const suffixIndex = href.search(/[?#]/);
  return suffixIndex >= 0 ? href.slice(0, suffixIndex) : href;
}

function fileUriDisplayPath(href: string): string {
  try {
    return decodeURIComponent(new URL(href).pathname);
  } catch {
    return href.replace(/^file:\/\//i, "");
  }
}

function lastPathSegment(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  return normalized.split(/[\\/]/).pop() || normalized || "File";
}

function makeWorkspacePreview(href: string): ArtifactItem {
  const isFileUri = href.toLowerCase().startsWith("file:");
  const workspacePath = isFileUri ? undefined : stripHrefSuffix(href);
  const displayPath = isFileUri ? fileUriDisplayPath(href) : workspacePath || href;
  return {
    path: displayPath,
    name: lastPathSegment(displayPath),
    size: 0,
    mod_time: 0,
    category: "workspace",
    source: "workspace",
    file_uri: isFileUri ? href : undefined,
    workspace_path: workspacePath,
  };
}

function resolveRelativeArtifactPath(basePath: string, href: string): string {
  const linkPath = stripHrefSuffix(href);
  const directory = basePath.includes("/")
    ? basePath.slice(0, basePath.lastIndexOf("/") + 1)
    : "";
  const resolved = new URL(linkPath, `https://artifact.local/${directory}`).pathname;
  const relativePath = resolved.replace(/^\/+/, "");
  try {
    return decodeURIComponent(relativePath);
  } catch {
    return relativePath;
  }
}

function makeBrainPreview(base: ArtifactItem, href: string): ArtifactItem {
  const path = resolveRelativeArtifactPath(base.path, href);
  return {
    path,
    name: lastPathSegment(path),
    size: 0,
    mod_time: 0,
    category: base.category,
    source: "brain",
  };
}

function makeRelativeWorkspacePreview(base: ArtifactItem, href: string): ArtifactItem {
  if (base.file_uri) {
    try {
      return makeWorkspacePreview(new URL(href, base.file_uri).toString());
    } catch {
      // Fall through to the relative workspace path.
    }
  }
  const basePath = base.workspace_path || base.path;
  return makeWorkspacePreview(resolveRelativeArtifactPath(basePath, href));
}

function isRelativeMarkdownHref(href: string): boolean {
  return Boolean(href) &&
    !href.startsWith("#") &&
    !href.startsWith("/") &&
    !href.startsWith("//") &&
    !/^[a-z][a-z\d+.-]*:/i.test(href);
}

function markdownUrlTransform(url: string, key: string): string {
  if (key === "href" && url.toLowerCase().startsWith("file:")) {
    return url;
  }
  return defaultUrlTransform(url);
}

function MarkdownLink({
  href,
  title,
  children,
  artifactBase,
  onOpenPreview,
}: {
  href?: string;
  title?: string;
  children: ReactNode;
  artifactBase?: ArtifactItem;
  onOpenPreview?: (artifact: ArtifactItem) => void;
}) {
  const rawHref = href || "";
  if (rawHref && onOpenPreview) {
    let preview: ArtifactItem | null = null;
    if (rawHref.toLowerCase().startsWith("file:")) {
      preview = makeWorkspacePreview(rawHref);
    } else if (artifactBase && isRelativeMarkdownHref(rawHref)) {
      preview = artifactBase.source === "workspace"
        ? makeRelativeWorkspacePreview(artifactBase, rawHref)
        : makeBrainPreview(artifactBase, rawHref);
    } else if (!artifactBase && isRelativeMarkdownHref(rawHref)) {
      preview = makeWorkspacePreview(rawHref);
    }

    if (preview) {
      return (
        <button
          type="button"
          title={title || preview.path}
          onClick={() => onOpenPreview(preview)}
          className="inline cursor-pointer p-0 text-left font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-800"
        >
          {children}
        </button>
      );
    }
  }

  if (!rawHref) {
    return <span>{children}</span>;
  }

  const isExternal = /^(?:https?:)?\/\//i.test(rawHref) || rawHref.startsWith("mailto:");
  return (
    <a
      href={rawHref}
      title={title}
      target={isExternal ? "_blank" : undefined}
      rel={isExternal ? "noopener noreferrer" : undefined}
      className="font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-800"
    >
      {children}
    </a>
  );
}

function MarkdownContent({
  content,
  artifactBase,
  onOpenPreview,
}: {
  content: string;
  artifactBase?: ArtifactItem;
  onOpenPreview?: (artifact: ArtifactItem) => void;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      urlTransform={markdownUrlTransform}
      components={{
        a: ({ href, title, children }) => (
          <MarkdownLink
            href={href}
            title={title}
            artifactBase={artifactBase}
            onOpenPreview={onOpenPreview}
          >
            {children}
          </MarkdownLink>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}

function normalizeArtifact(art: ArtifactItem | string): ArtifactItem {
  if (typeof art === "object" && art !== null && "path" in art) {
    return art;
  }
  const str = String(art);
  const name = str.split("/").pop() || str;
  let category: "artifact" | "scratch" | "log" = "artifact";
  if (str.startsWith("scratch/") || str.startsWith("scratch\\")) {
    category = "scratch";
  } else if (str.startsWith(".system_generated/")) {
    category = "log";
  }
  return {
    path: str,
    name,
    size: 0,
    mod_time: 0,
    category,
  };
}

function getArtifactIcon(path: string) {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) {
    return <ImageIcon className="w-4 h-4 text-purple-500 shrink-0" />;
  }
  if (["md", "markdown"].includes(ext)) {
    return <FileText className="w-4 h-4 text-blue-500 shrink-0" />;
  }
  if (["json", "jsonl"].includes(ext)) {
    return <FileJson className="w-4 h-4 text-amber-500 shrink-0" />;
  }
  if (["py", "sh", "bash", "js", "ts", "tsx", "jsx", "go", "rs", "cpp", "c", "html", "css"].includes(ext)) {
    return <FileCode className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  return <File className="w-4 h-4 text-gray-400 shrink-0" />;
}

function ChatContent() {
  const searchParams = useSearchParams();
  const name = searchParams.get("name");
  const router = useRouter();
  const [data, setData] = useState<ChatDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [hashReady, setHashReady] = useState(false);
  const [anchorStep, setAnchorStep] = useState<number | null>(null);
  const [pendingScrollStep, setPendingScrollStep] = useState<number | null>(null);
  const [anchorNotFoundStep, setAnchorNotFoundStep] = useState<number | null>(null);
  const [highlightedStep, setHighlightedStep] = useState<number | null>(null);

  // Selected Artifact for drawer preview
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactItem | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [selectedRole, setSelectedRole] = useState<string>("ALL");
  const [exporting, setExporting] = useState<"jsonl" | "markdown" | null>(null);

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50); // 25, 50, 100, 200, 0 = All
  const [jumpPageInput, setJumpPageInput] = useState<string>("");

  // Global Tool View Mode state: "visual" or "json"
  const [defaultToolViewMode, setDefaultToolViewMode] = useState<"visual" | "json">("visual");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selectedArtifact) {
          setSelectedArtifact(null);
        } else if (sidebarOpen) {
          setSidebarOpen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedArtifact, sidebarOpen]);

  const openArtifact = (artifact: ArtifactItem) => {
    setSelectedArtifact(artifact);
    setSidebarOpen(false);
  };

  useEffect(() => {
    const initialStep = parseStepHash(window.location.hash);
    setAnchorStep(initialStep);
    setHighlightedStep(initialStep);
    setCurrentPage(1);
    setPendingScrollStep(null);
    setAnchorNotFoundStep(null);
    if (initialStep !== null) {
      setSearchQuery("");
      setDebouncedSearchQuery("");
      setSelectedRole("ALL");
    }
    setHashReady(true);

    const handleHashChange = () => {
      const step = parseStepHash(window.location.hash);
      if (step === null) {
        setAnchorStep(null);
        setHighlightedStep(null);
        setAnchorNotFoundStep(null);
        return;
      }
      const target = document.getElementById(`step-${step}`);
      if (target) {
        setAnchorNotFoundStep(null);
        setHighlightedStep(step);
        target.scrollIntoView({ block: "start" });
        return;
      }
      setSearchQuery("");
      setDebouncedSearchQuery("");
      setSelectedRole("ALL");
      setCurrentPage(1);
      setAnchorNotFoundStep(null);
      setHighlightedStep(step);
      setAnchorStep(step);
    };

    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [name]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!hashReady || anchorStep !== null || !name) return;
    const controller = new AbortController();
    const offset = pageSize === 0 ? 0 : (currentPage - 1) * pageSize;

    getChatDetail(name, {
      offset,
      limit: pageSize,
      q: debouncedSearchQuery,
      role: selectedRole,
      signal: controller.signal,
    })
      .then(setData)
      .catch((error) => {
        if (error?.name !== "AbortError") {
          console.error("Failed to fetch chat detail", error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [name, debouncedSearchQuery, selectedRole, pageSize, currentPage, hashReady, anchorStep]);

  useEffect(() => {
    if (!hashReady || anchorStep === null || !name) return;
    const controller = new AbortController();

    getChatDetail(name, {
      step: anchorStep,
      limit: pageSize > 0 ? pageSize : undefined,
      signal: controller.signal,
    })
      .then((result) => {
        setData(result);
        if (result.anchor_found) {
          if (pageSize > 0 && typeof result.offset === "number") {
            setCurrentPage(Math.floor(result.offset / pageSize) + 1);
          }
          setPendingScrollStep(anchorStep);
          setAnchorNotFoundStep(null);
          setHighlightedStep(anchorStep);
          return;
        }

        setAnchorNotFoundStep(anchorStep);
        setHighlightedStep(null);
        setAnchorStep(null);
        if (window.location.hash.startsWith("#step-")) {
          window.history.replaceState(
            window.history.state,
            "",
            `${window.location.pathname}${window.location.search}`
          );
        }
      })
      .catch((error) => {
        if (error?.name !== "AbortError") {
          console.error("Failed to locate anchored message", error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [name, anchorStep, pageSize, hashReady]);

  useEffect(() => {
    if (pendingScrollStep === null || loading) return;
    const target = document.getElementById(`step-${pendingScrollStep}`);
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      target.scrollIntoView({ block: "start" });
      setPendingScrollStep(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingScrollStep, loading, data]);

  // Keyboard shortcut: Press "/" or Ctrl+F / Cmd+F to focus search input
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f")) &&
        document.activeElement !== searchInputRef.current &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const scrollToTop = () => {
    messagesContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const clearAnchor = () => {
    setAnchorStep(null);
    setAnchorNotFoundStep(null);
    setHighlightedStep(null);
    if (window.location.hash.startsWith("#step-")) {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`
      );
    }
  };

  const scrollToBottom = () => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTo({
        top: messagesContainerRef.current.scrollHeight,
        behavior: "smooth"
      });
    }
  };

  const roleCounts = {
    ALL: data?.role_counts?.ALL ?? data?.messages.length ?? 0,
    USER: data?.role_counts?.USER ?? 0,
    ASSISTANT: data?.role_counts?.ASSISTANT ?? 0,
    OBSERVATION: data?.role_counts?.OBSERVATION ?? 0,
    SYSTEM: data?.role_counts?.SYSTEM ?? 0,
    ERROR: data?.role_counts?.ERROR ?? 0,
  };

  const totalMessages = data?.total_messages ?? data?.messages.length ?? 0;
  const totalItems = data?.total ?? data?.messages.length ?? 0;
  const isAll = pageSize === 0;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(totalItems / pageSize));
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedMessages = data?.messages ?? [];

  const downloadFile = (content: string, filename: string, contentType: string) => {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const isFiltered = searchQuery.trim() !== "" || selectedRole !== "ALL";

  const normalizedArtifacts = useMemo(() => {
    if (!data?.artifacts) return [];
    return data.artifacts.map(normalizeArtifact);
  }, [data?.artifacts]);

  const userArtifacts = useMemo(() => {
    return normalizedArtifacts.filter((a) => a.category === "artifact");
  }, [normalizedArtifacts]);

  const scratchArtifacts = useMemo(() => {
    return normalizedArtifacts.filter((a) => a.category === "scratch");
  }, [normalizedArtifacts]);

  const logArtifacts = useMemo(() => {
    return normalizedArtifacts.filter((a) => a.category === "log");
  }, [normalizedArtifacts]);

  const exportAsJSONL = async () => {
    if (!data || !name) return;
    setExporting("jsonl");
    try {
      const exported = await getChatDetail(name, {
        q: searchQuery.trim(),
        role: selectedRole,
      });
      const jsonl = exported.messages
        .map(msg => JSON.stringify({
          role: msg.role,
          content: msg.content,
          thought: msg.thought,
          tool_call: msg.tool_call,
          step: msg.idx
        }))
        .join("\n");
      downloadFile(jsonl, `${data.db_name}.jsonl`, "application/x-jsonlines");
    } catch (error) {
      console.error("Failed to export JSONL", error);
    } finally {
      setExporting(null);
    }
  };

  const exportAsMarkdown = async () => {
    if (!data || !name) return;
    setExporting("markdown");
    try {
      const exported = await getChatDetail(name, {
        q: searchQuery.trim(),
        role: selectedRole,
      });
      const msgsToExport = exported.messages;
      let md = `# Chat Export: ${data.db_name}\n\n`;
      if (isFiltered) {
        md += `> Filtered export: ${msgsToExport.length} of ${exported.total_messages ?? msgsToExport.length} messages\n\n`;
      }
      msgsToExport.forEach(msg => {
        md += `### ${msg.role} (Step ${msg.idx})\n\n`;
        if (msg.thought) {
          md += `> **Thinking**:\n> ${msg.thought.split("\n").join("\n> ")}\n\n`;
        }
        if (msg.content) {
          md += `${msg.content}\n\n`;
        }
        if (msg.tool_call) {
          md += `**Action**: \`${msg.tool_call.tool_name}\`\n`;
          md += `\`\`\`json\n${JSON.stringify(msg.tool_call.args || msg.tool_call.args_raw, null, 2)}\n\`\`\`\n\n`;
        }
        md += `---\n\n`;
      });
      downloadFile(md, `${data.db_name}.md`, "text/markdown");
    } catch (error) {
      console.error("Failed to export Markdown", error);
    } finally {
      setExporting(null);
    }
  };

  if (!name) return <div className="p-8 text-gray-500">No database specified</div>;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!data) return <div className="p-8 text-gray-500">Session not found</div>;

  return (
    <div className="relative flex h-screen supports-[height:100dvh]:h-dvh bg-gray-50 overflow-hidden">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[min(20rem,88vw)] shrink-0 flex-col border-r border-gray-200 bg-white transition-transform duration-200 lg:static lg:z-auto lg:w-80 lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="p-6 border-b border-gray-100">
          <div className="mb-4 flex items-center justify-between gap-2">
            <button
              onClick={() => router.push("/")}
              className="flex items-center text-sm text-gray-500 hover:text-blue-600 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 mr-1" />
              Back to list
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 lg:hidden"
              title="Close sidebar"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <h1 className="text-xl font-bold text-gray-900 truncate" title={data.path || data.db_name}>
            {data.path ? (data.path.replace(/\/$/, "").split("/").pop() || data.path) : data.db_name.replace(".db", "")}
          </h1>
          {data.path && (
            <p className="text-xs text-gray-500 font-mono mt-1 truncate" title={data.path.replace(/^file:\/\//, "")}>
              {data.path.replace(/^file:\/\//, "")}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400 font-mono">
            <span>{totalMessages} Total Steps</span>
            {isFiltered && (
              <span className="text-blue-600 font-medium">
                ({totalItems} matched)
              </span>
            )}
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mb-8">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 flex items-center">
              <Download className="w-4 h-4 mr-2" />
              Export {isFiltered ? "(Filtered)" : "(All)"}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button 
                onClick={exportAsJSONL}
                disabled={exporting !== null}
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors disabled:opacity-50"
                title={`Export ${isFiltered ? totalItems : totalMessages} messages as JSONL`}
              >
                <FileJson className="w-3.5 h-3.5" />
                {exporting === "jsonl" ? "Exporting..." : "JSONL"}
              </button>
              <button 
                onClick={exportAsMarkdown}
                disabled={exporting !== null}
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors disabled:opacity-50"
                title={`Export ${isFiltered ? totalItems : totalMessages} messages as Markdown`}
              >
                <FileCode className="w-3.5 h-3.5" />
                {exporting === "markdown" ? "Exporting..." : "Markdown"}
              </button>
            </div>
          </div>

          {/* Artifacts Header & Sections */}
          <div className="space-y-5">
            {/* User Artifacts */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex items-center">
                  <FileText className="w-3.5 h-3.5 mr-1.5 text-blue-500" />
                  Artifacts
                </h3>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-gray-100 text-gray-500 font-medium">
                  {userArtifacts.length}
                </span>
              </div>
              <div className="space-y-1">
                {userArtifacts.length === 0 ? (
                  <p className="text-xs text-gray-400 italic py-1">No artifacts found</p>
                ) : (
                  userArtifacts.map((art) => (
                    <div
                      key={art.path}
                      onClick={() => openArtifact(art)}
                      className={cn(
                        "flex items-center justify-between p-2 text-xs rounded-lg transition-all group cursor-pointer border border-transparent hover:border-gray-200 hover:bg-blue-50/70 hover:text-blue-900",
                        selectedArtifact?.path === art.path ? "bg-blue-50 text-blue-800 border-blue-200 font-medium" : "text-gray-700"
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                        {getArtifactIcon(art.name)}
                        <span className="truncate" title={art.name}>{art.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {art.size > 0 && (
                          <span className="text-[10px] font-mono text-gray-400 group-hover:text-blue-600">
                            {formatBytes(art.size)}
                          </span>
                        )}
                        <a
                          href={getArtifactUrl(data.db_uuid, art.path)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-blue-700 rounded transition-opacity"
                          title="Open raw file in new tab"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Scratch Files */}
            {scratchArtifacts.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex items-center">
                    <FileCode className="w-3.5 h-3.5 mr-1.5 text-emerald-500" />
                    Scratch Files
                  </h3>
                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 font-medium border border-emerald-100">
                    {scratchArtifacts.length}
                  </span>
                </div>
                <div className="space-y-1">
                  {scratchArtifacts.map((art) => (
                    <div
                      key={art.path}
                      onClick={() => openArtifact(art)}
                      className={cn(
                        "flex items-center justify-between p-2 text-xs rounded-lg transition-all group cursor-pointer border border-transparent hover:border-gray-200 hover:bg-emerald-50/60 hover:text-emerald-900",
                        selectedArtifact?.path === art.path ? "bg-emerald-50 text-emerald-800 border-emerald-200 font-medium" : "text-gray-700"
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                        {getArtifactIcon(art.name)}
                        <span className="truncate" title={art.path}>{art.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {art.size > 0 && (
                          <span className="text-[10px] font-mono text-gray-400 group-hover:text-emerald-600">
                            {formatBytes(art.size)}
                          </span>
                        )}
                        <a
                          href={getArtifactUrl(data.db_uuid, art.path)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-emerald-700 rounded transition-opacity"
                          title="Open raw file in new tab"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* System Logs (Collapsible) */}
            {logArtifacts.length > 0 && (
              <details className="group border-t border-gray-100 pt-3">
                <summary className="flex items-center justify-between cursor-pointer select-none text-xs font-semibold text-gray-400 uppercase tracking-wider hover:text-gray-600">
                  <span className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-gray-400" />
                    System Logs
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-gray-100 text-gray-500">
                      {logArtifacts.length}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-open:rotate-180 transition-transform" />
                  </div>
                </summary>
                <div className="mt-2 space-y-1">
                  {logArtifacts.map((art) => (
                    <div
                      key={art.path}
                      onClick={() => openArtifact(art)}
                      className={cn(
                        "flex items-center justify-between p-1.5 text-xs rounded-lg transition-all group cursor-pointer border border-transparent hover:border-gray-200 hover:bg-gray-100 text-gray-600",
                        selectedArtifact?.path === art.path ? "bg-gray-100 text-gray-900 border-gray-300 font-medium" : ""
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                        {getArtifactIcon(art.name)}
                        <span className="truncate font-mono text-[11px]" title={art.path}>{art.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {art.size > 0 && (
                          <span className="text-[10px] font-mono text-gray-400">
                            {formatBytes(art.size)}
                          </span>
                        )}
                        <a
                          href={getArtifactUrl(data.db_uuid, art.path)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-gray-700 rounded transition-opacity"
                          title="Open raw file in new tab"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex h-screen supports-[height:100dvh]:h-dvh min-w-0 flex-1 flex-col overflow-hidden">
        {/* Sticky Control Bar (Search, Role Filters & Pagination) */}
        <div className="z-10 shrink-0 border-b border-gray-200 bg-white px-3 py-3 shadow-sm md:px-6 md:py-3.5">
          <div className="max-w-4xl mx-auto flex flex-col gap-3">
            {/* Search Input, Page Size & Scroll Navigation */}
            <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="shrink-0 rounded-lg border border-gray-200 bg-gray-50 p-2 text-gray-600 transition-colors hover:bg-gray-100 lg:hidden"
                title="Open sidebar"
                aria-label="Open sidebar"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="relative min-w-0 flex-1 basis-48">
                <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label="Search in session"
                  placeholder="Search in session (content, thinking, tool names, args, step #)... (Press '/' to focus)"
                  value={searchQuery}
                  onChange={(e) => {
                    clearAnchor();
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full appearance-none pl-9 pr-12 py-2 bg-gray-50 hover:bg-gray-100/80 focus:bg-white border border-gray-200 rounded-xl text-base text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all pointer-coarse:min-h-11"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAnchor();
                      setSearchQuery("");
                      setCurrentPage(1);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-2 text-gray-400 hover:bg-gray-200 hover:text-gray-600"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Page size dropdown */}
              <div className="flex items-center gap-1.5 text-xs text-gray-500 shrink-0">
                <span className="whitespace-nowrap hidden sm:inline">Page size:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    clearAnchor();
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  aria-label="Messages per page"
                  className="bg-gray-50 border border-gray-200 text-gray-700 rounded-lg px-2 py-1.5 text-base focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium cursor-pointer pointer-coarse:min-h-11"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                  <option value={0}>All</option>
                </select>
              </div>

              {/* Global tool view toggle */}
              <div className="hidden items-center gap-1.5 text-xs text-gray-500 shrink-0 sm:flex">
                <span className="whitespace-nowrap hidden sm:inline">Tool view:</span>
                <div className="inline-flex rounded-lg bg-gray-100 p-0.5 border border-gray-200">
                  <button
                    onClick={() => setDefaultToolViewMode("visual")}
                    className={cn(
                      "px-2 py-1 rounded-md text-xs font-medium transition-all",
                      defaultToolViewMode === "visual"
                        ? "bg-white text-gray-900 shadow-sm"
                        : "text-gray-500 hover:text-gray-900"
                    )}
                  >
                    Visual
                  </button>
                  <button
                    onClick={() => setDefaultToolViewMode("json")}
                    className={cn(
                      "px-2 py-1 rounded-md text-xs font-medium transition-all",
                      defaultToolViewMode === "json"
                        ? "bg-white text-gray-900 shadow-sm"
                        : "text-gray-500 hover:text-gray-900"
                    )}
                  >
                    Raw JSON
                  </button>
                </div>
              </div>

              {/* Scroll buttons */}
              <div className="hidden items-center gap-1 border-l border-gray-200 pl-2 shrink-0 sm:flex">
                <button
                  onClick={scrollToTop}
                  title="Scroll to top"
                  className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  onClick={scrollToBottom}
                  title="Scroll to bottom"
                  className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filter Pills & Pagination Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-gray-100">
              {/* Role filter buttons */}
              <div className="flex w-full flex-wrap items-center gap-1.5 text-xs py-0.5 lg:w-auto lg:flex-nowrap">
                {[
                  { id: "ALL", label: "All", count: roleCounts.ALL },
                  { id: "USER", label: "User", count: roleCounts.USER },
                  { id: "ASSISTANT", label: "Assistant", count: roleCounts.ASSISTANT },
                  { id: "OBSERVATION", label: "Tool Output", count: roleCounts.OBSERVATION },
                  { id: "SYSTEM", label: "System", count: roleCounts.SYSTEM },
                  { id: "ERROR", label: "Error", count: roleCounts.ERROR },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      clearAnchor();
                      setSelectedRole(item.id);
                      setCurrentPage(1);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-lg font-medium transition-all flex items-center gap-1.5",
                      selectedRole === item.id
                        ? "bg-blue-600 text-white shadow-sm"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                    )}
                  >
                    <span>{item.label}</span>
                    <span className={cn(
                      "text-[10px] px-1.5 py-0.2 rounded-full",
                      selectedRole === item.id ? "bg-blue-700 text-white" : "bg-gray-200 text-gray-600"
                    )}>
                      {item.count}
                    </span>
                  </button>
                ))}
              </div>

              {/* Pagination controls */}
              {!isAll && totalPages > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs select-none">
                  <span className="text-gray-500 mr-1.5">
                    {totalItems > 0 ? (
                      <>
                        {(validCurrentPage - 1) * pageSize + 1} -{" "}
                        {Math.min(validCurrentPage * pageSize, totalItems)} of {totalItems}
                      </>
                    ) : (
                      "0 of 0"
                    )}
                  </span>

                  <button
                    disabled={validCurrentPage <= 1}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(1);
                      scrollToTop();
                    }}
                    className="hidden rounded-md p-1 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent sm:inline-flex"
                    title="First page"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={validCurrentPage <= 1}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(p => Math.max(1, p - 1));
                      scrollToTop();
                    }}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent text-gray-600 transition-colors"
                    title="Previous page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <div className="flex items-center gap-1 px-1">
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      autoComplete="off"
                      aria-label={`Jump to page, 1 to ${totalPages}`}
                      min={1}
                      max={totalPages}
                      value={jumpPageInput !== "" ? jumpPageInput : validCurrentPage}
                      onFocus={() => setJumpPageInput(String(validCurrentPage))}
                      onChange={(e) => setJumpPageInput(e.target.value)}
                      onBlur={() => {
                        const val = parseInt(jumpPageInput, 10);
                        if (!isNaN(val) && val >= 1 && val <= totalPages) {
                          clearAnchor();
                          setCurrentPage(val);
                          scrollToTop();
                        }
                        setJumpPageInput("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = parseInt(jumpPageInput, 10);
                          if (!isNaN(val) && val >= 1 && val <= totalPages) {
                            clearAnchor();
                            setCurrentPage(val);
                            scrollToTop();
                          }
                          setJumpPageInput("");
                        }
                      }}
                      className="w-12 text-center py-0.5 border border-gray-300 rounded text-base font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 pointer-coarse:h-11"
                    />
                    <span className="text-gray-400 font-mono">/ {totalPages}</span>
                  </div>

                  <button
                    disabled={validCurrentPage >= totalPages}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(p => Math.min(totalPages, p + 1));
                      scrollToTop();
                    }}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent text-gray-600 transition-colors"
                    title="Next page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    disabled={validCurrentPage >= totalPages}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(totalPages);
                      scrollToTop();
                    }}
                    className="hidden rounded-md p-1 text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent sm:inline-flex"
                    title="Last page"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Messages Stream */}
        <div ref={messagesContainerRef} className="flex-1 overflow-y-auto">
          <div className="max-w-4xl mx-auto py-4 px-3 sm:py-8 sm:px-6 md:px-8">
            {anchorNotFoundStep !== null && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Message step {anchorNotFoundStep} was not found in this session.</span>
              </div>
            )}
            {paginatedMessages.length === 0 ? (
              <div className="text-center py-24 text-gray-400">
                <Search className="w-12 h-12 mx-auto mb-3 opacity-25" />
                <p className="text-base font-semibold text-gray-600">No matching messages found</p>
                <p className="text-xs text-gray-400 mt-1">Try another keyword, or switch role filters</p>
                {(searchQuery || selectedRole !== "ALL") && (
                  <button
                    onClick={() => {
                      clearAnchor();
                      setSearchQuery("");
                      setSelectedRole("ALL");
                      setCurrentPage(1);
                    }}
                    className="mt-4 px-3 py-1.5 text-xs font-medium bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                  >
                    Reset all filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {paginatedMessages.map((msg) => (
                  <MessageBubble
                    key={msg.idx}
                    msg={msg}
                    globalToolMode={defaultToolViewMode}
                    highlighted={msg.idx === highlightedStep}
                    onOpenPreview={openArtifact}
                  />
                ))}
              </div>
            )}

            {/* Bottom Pagination Bar */}
            {!isAll && totalPages > 1 && (
              <div className="mt-10 pt-6 border-t border-gray-200 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-gray-500">
                <span>
                  Showing {(validCurrentPage - 1) * pageSize + 1} -{" "}
                  {Math.min(validCurrentPage * pageSize, totalItems)} of {totalItems} messages
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={validCurrentPage <= 1}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(p => Math.max(1, p - 1));
                      scrollToTop();
                    }}
                    className="px-3 py-1.5 border border-gray-200 rounded-lg hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent font-medium transition-colors"
                  >
                    Previous
                  </button>
                  <span className="font-medium px-2">
                    Page {validCurrentPage} of {totalPages}
                  </span>
                  <button
                    disabled={validCurrentPage >= totalPages}
                    onClick={() => {
                      clearAnchor();
                      setCurrentPage(p => Math.min(totalPages, p + 1));
                      scrollToTop();
                    }}
                    className="px-3 py-1.5 border border-gray-200 rounded-lg hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent font-medium transition-colors"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Artifact Drawer Preview */}
      <ArtifactDrawer
        artifact={selectedArtifact}
        uuid={data.db_uuid}
        onClose={() => setSelectedArtifact(null)}
        onOpenPreview={openArtifact}
      />
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <ChatContent />
    </Suspense>
  );
}

function ObservationContent({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group">
      <button
        onClick={handleCopy}
        className="absolute top-2.5 right-2.5 p-1.5 rounded-lg border border-gray-200 bg-white/90 hover:bg-gray-100 text-gray-500 hover:text-gray-800 transition-opacity opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[11px] shadow-sm z-10"
        title="Copy output"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-green-600" />
            <span className="text-green-700 font-sans">Copied</span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5" />
            <span className="font-sans">Copy</span>
          </>
        )}
      </button>
      <pre className="whitespace-pre-wrap break-words font-mono text-xs bg-white text-gray-700 p-4 rounded-xl overflow-x-auto leading-relaxed border border-gray-200 max-h-[600px] overflow-y-auto">
        {content}
      </pre>
    </div>
  );
}

function ToolCallView({
  toolCall,
  globalMode = "visual"
}: {
  toolCall: ToolCall;
  globalMode?: "visual" | "json";
}) {
  const [localMode, setLocalMode] = useState<"visual" | "json" | null>(null);
  const [copied, setCopied] = useState(false);

  const activeMode = localMode ?? globalMode;
  const args = toolCall.args || {};
  const toolName = toolCall.tool_name;

  const rawJsonString = useMemo(() => {
    return JSON.stringify(args || toolCall.args_raw, null, 2);
  }, [args, toolCall.args_raw]);

  const getArg = (key: string): string => {
    if (!args || typeof args !== "object") return "";
    return args[key] || args[key.toLowerCase()] || args[key.toUpperCase()] || "";
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const renderModeSwitcher = () => (
    <div className="inline-flex rounded-lg bg-gray-100 p-0.5 border border-gray-200 shrink-0">
      <button
        onClick={() => setLocalMode("visual")}
        className={cn(
          "px-2 py-0.5 rounded text-[11px] font-medium transition-all",
          activeMode === "visual"
            ? "bg-white text-gray-900 shadow-xs"
            : "text-gray-500 hover:text-gray-900"
        )}
      >
        {toolName === "edit_file" ? "Diff" : "Visual"}
      </button>
      <button
        onClick={() => setLocalMode("json")}
        className={cn(
          "px-2 py-0.5 rounded text-[11px] font-medium transition-all",
          activeMode === "json"
            ? "bg-white text-gray-900 shadow-xs"
            : "text-gray-500 hover:text-gray-900"
        )}
      >
        Raw JSON
      </button>
    </div>
  );

  // If in Raw JSON mode
  if (activeMode === "json") {
    return (
      <div className="mt-4 rounded-xl bg-gray-50 border border-gray-200 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-blue-600 truncate min-w-0">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold text-gray-800 truncate">{toolName}</span>
            <span className="text-gray-500 text-[11px] font-mono hidden sm:inline">
              (Raw JSON)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(rawJsonString)}
              className="rounded p-1 text-gray-500 hover:text-gray-900 hover:bg-gray-200/70 transition-colors"
              title="Copy JSON"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <pre className="p-4 font-mono text-xs text-gray-700 max-h-[500px] overflow-y-auto overflow-x-auto whitespace-pre-wrap break-all leading-relaxed bg-white">
          {rawJsonString}
        </pre>
      </div>
    );
  }

  // Visual: edit_file
  if (toolName === "edit_file" && typeof args === "object") {
    const path = getArg("Path");
    const target = getArg("Target");
    const replacement = getArg("Replacement");
    const filename = path ? path.split("/").pop() || path : "File";

    const targetLines = target ? target.split("\n") : [];
    const replacementLines = replacement ? replacement.split("\n") : [];

    return (
      <div className="mt-4 rounded-xl bg-gray-50 border border-gray-200 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FileEdit className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="font-semibold text-gray-800 truncate">{filename}</span>
            <span className="text-gray-500 font-mono text-[11px] truncate hidden sm:inline" title={path}>
              {path}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(replacement || target)}
              className="rounded p-1 text-gray-500 hover:text-gray-900 hover:bg-gray-200/70 transition-colors"
              title="Copy replacement"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>

        <div className="max-h-[500px] overflow-y-auto divide-y divide-gray-200 font-mono text-xs">
          {targetLines.length > 0 ? (
            <div className="bg-red-50/70 py-1">
              <div className="text-[10px] font-bold text-red-700 px-4 py-0.5 uppercase tracking-wider select-none">
                Original (Target)
              </div>
              {targetLines.map((line: string, i: number) => (
                <div key={i} className="px-4 py-0.5 text-red-900/80 hover:bg-red-100/70 flex items-start">
                  <span className="w-4 text-red-500 select-none mr-2 text-right shrink-0">-</span>
                  <span className="whitespace-pre-wrap break-all flex-1">{line || " "}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-1.5 bg-white text-gray-500 italic text-[11px]">No target snippet (insert only)</div>
          )}

          {replacementLines.length > 0 ? (
            <div className="bg-green-50/70 py-1">
              <div className="text-[10px] font-bold text-green-700 px-4 py-0.5 uppercase tracking-wider select-none">
                Replacement
              </div>
              {replacementLines.map((line: string, i: number) => (
                <div key={i} className="px-4 py-0.5 text-green-900/80 hover:bg-green-100/70 flex items-start">
                  <span className="w-4 text-green-600 select-none mr-2 text-right shrink-0">+</span>
                  <span className="whitespace-pre-wrap break-all flex-1">{line || " "}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-1.5 bg-white text-red-600 italic text-[11px]">Deleted (empty replacement)</div>
          )}
        </div>
      </div>
    );
  }

  // Visual: write_file
  if (toolName === "write_file" && typeof args === "object") {
    const path = getArg("Path");
    const content = getArg("Content");
    const overwrite = args.Overwrite || args.overwrite;
    const append = args.Append || args.append;
    const filename = path ? path.split("/").pop() || path : "File";

    return (
      <div className="mt-4 rounded-xl bg-gray-50 border border-gray-200 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FilePlus className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold text-gray-800 truncate">{filename}</span>
            {overwrite && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-700 border border-amber-200 font-mono">
                overwrite
              </span>
            )}
            {append && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 border border-blue-200 font-mono">
                append
              </span>
            )}
            <span className="text-gray-500 font-mono text-[11px] truncate hidden sm:inline" title={path}>
              {path}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(content)}
              className="rounded p-1 text-gray-500 hover:text-gray-900 hover:bg-gray-200/70 transition-colors"
              title="Copy content"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <pre className="p-4 font-mono text-xs text-gray-700 bg-white max-h-[400px] overflow-y-auto overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
          {content}
        </pre>
      </div>
    );
  }

  // Visual: run_command
  if (toolName === "run_command" && typeof args === "object") {
    const cmd = getArg("CommandLine");
    const summary = getArg("toolSummary");

    return (
      <div className="mt-4 rounded-xl bg-gray-50 border border-gray-200 overflow-hidden text-xs">
        <div className="px-4 py-2 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-blue-600 truncate min-w-0">
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold text-gray-800">EXECUTE COMMAND</span>
            {summary && (
              <span className="text-gray-500 text-[11px] font-sans truncate">
                — {summary}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(cmd)}
              className="rounded p-1 text-gray-500 hover:text-gray-900 hover:bg-gray-200/70 transition-colors"
              title="Copy command"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <div className="p-3.5 font-mono text-xs flex items-start gap-2.5 bg-white">
          <span className="text-emerald-600 select-none font-bold">$</span>
          <span className="text-gray-800 flex-1 whitespace-pre-wrap break-all leading-relaxed">{cmd}</span>
        </div>
      </div>
    );
  }

  // Visual: read_file
  if (toolName === "read_file" && typeof args === "object") {
    const path = getArg("Path");
    const startLine = args.StartLine || args.start_line;
    const endLine = args.EndLine || args.end_line;
    const filename = path ? path.split("/").pop() || path : "File";

    return (
      <div className="mt-4 rounded-xl bg-gray-50 border border-gray-200 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-100/70 border-b border-gray-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FileText className="w-4 h-4 text-cyan-600 shrink-0" />
            <span className="font-semibold text-gray-800 truncate">{filename}</span>
            {(startLine || endLine) && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-50 text-cyan-700 border border-cyan-200 font-mono">
                L{startLine || 1} - L{endLine || "end"}
              </span>
            )}
            <span className="text-gray-500 font-mono text-[11px] truncate hidden sm:inline" title={path}>
              {path}
            </span>
          </div>
          {renderModeSwitcher()}
        </div>
      </div>
    );
  }

  // Visual: Default fallback
  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-xl border border-gray-200 text-xs">
      <div className="flex items-center justify-between gap-2 mb-2 font-mono">
        <div className="flex items-center gap-2 text-blue-600">
          <Cpu className="w-4 h-4" />
          <span>ACTION: {toolName}</span>
        </div>
        {renderModeSwitcher()}
      </div>
      <pre className="text-gray-700 overflow-x-auto whitespace-pre-wrap break-words bg-white p-3 rounded-lg border border-gray-200">
        {rawJsonString}
      </pre>
    </div>
  );
}

function MessageBubble({
  msg,
  globalToolMode = "visual",
  highlighted = false,
  onOpenPreview,
}: {
  msg: Message;
  globalToolMode?: "visual" | "json";
  highlighted?: boolean;
  onOpenPreview: (artifact: ArtifactItem) => void;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const isUser = msg.role === "USER";
  const isAssistant = msg.role === "ASSISTANT";
  const isObservation = msg.role === "OBSERVATION";
  const isSystem = msg.role === "SYSTEM";
  const isError = msg.role === "ERROR";
  const isMarkdownMessage = !isObservation && !isSystem && !isError;

  const handleCopyLink = async () => {
    const url = new URL(window.location.href);
    url.hash = `step-${msg.idx}`;
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch (error) {
      console.error("Failed to copy message link", error);
    }
  };

  return (
    <div
      id={`step-${msg.idx}`}
      className={cn(
        "scroll-mt-4 rounded-2xl border p-3 shadow-sm transition-shadow sm:p-5 md:p-6",
        highlighted && "ring-2 ring-blue-400 ring-offset-2 ring-offset-gray-50",
        isUser && "bg-blue-50 border-blue-100 ml-2 sm:ml-8 md:ml-12",
        isAssistant && "bg-white border-gray-100 mr-2 sm:mr-8 md:mr-12",
        isObservation && "bg-gray-50 border-gray-200 font-mono text-sm mx-2 sm:mx-4 md:mx-6",
        isSystem && "bg-amber-50 border-amber-200 text-amber-900 text-xs mx-2 sm:mx-6 md:mx-10",
        isError && "bg-red-50 border-red-200 text-red-950 text-xs mx-2 sm:mx-4 md:mx-6"
      )}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-gray-400">
        {isUser && <User className="w-4 h-4 text-blue-500" />}
        {isAssistant && <Bot className="w-4 h-4 text-green-500" />}
        {isObservation && <Terminal className="w-4 h-4 text-orange-500" />}
        {isSystem && <Bell className="w-4 h-4 text-amber-500" />}
        {isError && <TriangleAlert className="w-4 h-4 text-red-500" />}
        <span>
          {msg.role} (
          <a
            href={`#step-${msg.idx}`}
            title={`Link to step ${msg.idx}`}
            className="underline-offset-2 transition-colors hover:text-blue-600 hover:underline"
          >
            Step {msg.idx}
          </a>
          )
        </span>
        <button
          type="button"
          onClick={handleCopyLink}
          title={copiedLink ? "Link copied" : "Copy message link"}
          aria-label={`Copy link to step ${msg.idx}`}
          className="rounded p-0.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
        >
          {copiedLink ? <Check className="w-3 h-3 text-green-600" /> : <Link2 className="w-3 h-3" />}
        </button>
        {isSystem && msg.notification_type && (
          <span className="text-[10px] bg-amber-200 text-amber-800 px-1.5 py-0.5 rounded font-mono">
            {msg.notification_type}
          </span>
        )}
        {msg.content && isMarkdownMessage && (
          <button
            type="button"
            onClick={() => setShowRaw((current) => !current)}
            aria-pressed={showRaw}
            title={showRaw ? "Show rendered Markdown" : "Show raw Markdown"}
            className="ml-auto flex shrink-0 items-center gap-1 rounded-md border border-gray-200 bg-white/70 px-2 py-1 text-[10px] font-semibold normal-case tracking-normal text-gray-500 transition-colors hover:border-gray-300 hover:text-gray-800"
          >
            <FileCode className="w-3 h-3" />
            {showRaw ? "Rendered" : "Raw"}
          </button>
        )}
      </div>

      {msg.thought && (
        <details className="mb-4 bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs group">
          <summary className="font-semibold text-gray-600 cursor-pointer flex items-center gap-1.5 select-none hover:text-gray-900">
            <Brain className="w-3.5 h-3.5 text-purple-500" />
            <span>Thinking Process</span>
          </summary>
          <div className="mt-2 text-gray-600 whitespace-pre-wrap font-sans border-t border-gray-200 pt-2 text-xs leading-relaxed">
            {msg.thought}
          </div>
        </details>
      )}

      {msg.content && (
        isObservation ? (
          <ObservationContent content={msg.content} />
        ) : isSystem ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs bg-amber-100/70 text-amber-950 p-3.5 rounded-xl border border-amber-200 overflow-x-auto leading-relaxed">
            {msg.content}
          </pre>
        ) : isError ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs bg-red-100/70 text-red-950 p-3.5 rounded-xl border border-red-200 overflow-x-auto leading-relaxed">
            {msg.content}
          </pre>
        ) : showRaw ? (
          <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-gray-200 bg-gray-50 p-4 font-mono text-xs leading-relaxed text-gray-700">
            {msg.content}
          </pre>
        ) : (
          <div className="prose prose-sm max-w-none prose-pre:bg-gray-50 prose-pre:text-gray-800 prose-pre:border prose-pre:border-gray-200 break-words whitespace-pre-wrap">
            <MarkdownContent
              content={msg.content}
              onOpenPreview={onOpenPreview}
            />
          </div>
        )
      )}

      {msg.tool_call && (
        <ToolCallView
          toolCall={msg.tool_call}
          globalMode={globalToolMode}
        />
      )}

      {isObservation && msg.key && (
        <div className="mt-2 text-[10px] text-gray-400 font-mono">
          KEY: {msg.key}
        </div>
      )}
    </div>
  );
}

function ArtifactDrawer({
  artifact,
  uuid,
  onClose,
  onOpenPreview,
}: {
  artifact: ArtifactItem | null;
  uuid: string;
  onClose: () => void;
  onOpenPreview: (artifact: ArtifactItem) => void;
}) {
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");
  const [copied, setCopied] = useState<boolean>(false);

  const ext = artifact?.name.split(".").pop()?.toLowerCase() || "";
  const isImage = ["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext);
  const isMarkdown = ["md", "markdown"].includes(ext);
  const url = !artifact
    ? ""
    : artifact.source === "workspace"
      ? getWorkspaceFileUrl(uuid, artifact.file_uri, artifact.workspace_path)
      : getArtifactUrl(uuid, artifact.path);

  useEffect(() => {
    if (!artifact) {
      setContent("");
      setError(null);
      return;
    }

    // Reset viewMode to rendered on opening new markdown artifact
    setViewMode("rendered");

    if (isImage) {
      setContent("");
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (res) => {
        if (!res.ok) {
          const detail = (await res.text()).trim();
          throw new Error(detail || `Failed to load file: HTTP ${res.status}`);
        }
        return res.text();
      })
      .then((text) => {
        setContent(text);
      })
      .catch((err) => {
        setError(err.message || "Failed to load artifact content");
      })
      .finally(() => {
        setLoading(false);
      });
  }, [artifact, url, isImage]);

  if (!artifact) return null;

  const handleCopy = () => {
    if (!content) return;
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getCategoryLabel = (category: string) => {
    switch (category) {
      case "artifact":
        return { label: "Artifact", bg: "bg-blue-100 text-blue-700 border-blue-200" };
      case "scratch":
        return { label: "Scratch Script", bg: "bg-emerald-100 text-emerald-700 border-emerald-200" };
      case "log":
        return { label: "System Log", bg: "bg-amber-100 text-amber-700 border-amber-200" };
      case "workspace":
        return { label: "Workspace File", bg: "bg-blue-100 text-blue-700 border-blue-200" };
      default:
        return { label: "File", bg: "bg-gray-100 text-gray-700 border-gray-200" };
    }
  };

  const catStyle = getCategoryLabel(artifact.category);

  return (
    <div className="fixed inset-0 z-50 overflow-hidden flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="relative w-full max-w-2xl lg:max-w-3xl xl:max-w-4xl bg-white h-full shadow-2xl flex flex-col z-10 border-l border-gray-200">
        {/* Header */}
        <div className="px-6 py-3.5 border-b border-gray-200 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {getArtifactIcon(artifact.name)}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-semibold text-gray-900 text-sm md:text-base truncate" title={artifact.name}>
                  {artifact.name}
                </h2>
                <span className={cn("text-[10px] px-2 py-0.5 rounded-full font-medium border shrink-0", catStyle.bg)}>
                  {catStyle.label}
                </span>
                {artifact.size > 0 && (
                  <span className="text-[11px] font-mono text-gray-400 shrink-0">
                    {formatBytes(artifact.size)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            {isMarkdown && (
              <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium mr-1">
                <button
                  onClick={() => setViewMode("rendered")}
                  className={cn(
                    "px-2.5 py-1 rounded-md transition-colors",
                    viewMode === "rendered" ? "bg-white text-gray-900 shadow-xs font-semibold" : "text-gray-500 hover:text-gray-900"
                  )}
                >
                  Preview
                </button>
                <button
                  onClick={() => setViewMode("raw")}
                  className={cn(
                    "px-2.5 py-1 rounded-md transition-colors",
                    viewMode === "raw" ? "bg-white text-gray-900 shadow-xs font-semibold" : "text-gray-500 hover:text-gray-900"
                  )}
                >
                  Raw
                </button>
              </div>
            )}

            {!isImage && (
              <button
                onClick={handleCopy}
                disabled={loading || !content}
                className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors flex items-center gap-1 text-xs border border-gray-200 disabled:opacity-40"
                title="Copy content"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
              </button>
            )}

            <a
              href={url}
              download={artifact.name}
              className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors border border-gray-200"
              title="Download file"
            >
              <Download className="w-3.5 h-3.5" />
            </a>

            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors border border-gray-200"
              title="Open raw file in new tab"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors ml-1"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Subheader info bar */}
        <div className="px-6 py-1.5 bg-gray-50 border-b border-gray-100 flex items-center justify-between text-xs font-mono text-gray-400">
          <span className="truncate" title={artifact.path}>
            {artifact.path}
          </span>
          {artifact.mod_time > 0 && (
            <span className="shrink-0 text-gray-400 text-[11px] ml-2">
              Modified: {new Date(artifact.mod_time * 1000).toLocaleString()}
            </span>
          )}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-64 text-gray-400 gap-3">
              <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">Loading artifact...</span>
            </div>
          ) : error ? (
            <div className="p-8 text-center text-red-500">
              <p className="font-semibold text-sm mb-1">Failed to display artifact</p>
              <p className="text-xs text-gray-500 font-mono">{error}</p>
            </div>
          ) : isImage ? (
            <div className="p-6 flex items-center justify-center min-h-[400px] bg-gray-50/50">
              <img
                src={url}
                alt={artifact.name}
                className="max-w-full max-h-[75vh] object-contain rounded-lg border border-gray-200 shadow-sm"
              />
            </div>
          ) : isMarkdown && viewMode === "rendered" ? (
            <div className="p-8 prose prose-slate max-w-none prose-pre:bg-gray-50 prose-pre:text-gray-800 prose-pre:border prose-pre:border-gray-200 prose-table:border-collapse prose-th:bg-gray-100 prose-th:p-2.5 prose-td:p-2.5 prose-td:border prose-td:border-gray-200 break-words">
              <MarkdownContent
                content={content}
                artifactBase={artifact}
                onOpenPreview={onOpenPreview}
              />
            </div>
          ) : (
            <div className="p-4 bg-gray-50 text-gray-800 min-h-full font-mono text-xs overflow-x-auto leading-relaxed select-text">
              <pre className="whitespace-pre-wrap">{content}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
