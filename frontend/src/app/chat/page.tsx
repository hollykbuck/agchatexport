"use client";

import { useEffect, useState, useMemo, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { getChatDetail, getArtifactUrl } from "@/lib/api";
import { ChatDetail, Message, ToolCall } from "@/lib/types";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { 
  ArrowLeft, 
  FileText, 
  Cpu, 
  User, 
  Bot, 
  Terminal,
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
  FilePlus
} from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function ChatContent() {
  const searchParams = useSearchParams();
  const name = searchParams.get("name");
  const router = useRouter();
  const [data, setData] = useState<ChatDetail | null>(null);
  const [loading, setLoading] = useState(true);

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRole, setSelectedRole] = useState<string>("ALL");

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50); // 25, 50, 100, 200, 0 = All
  const [jumpPageInput, setJumpPageInput] = useState<string>("");

  // Global Tool View Mode state: "visual" or "json"
  const [defaultToolViewMode, setDefaultToolViewMode] = useState<"visual" | "json">("visual");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (name) {
      getChatDetail(name)
        .then(setData)
        .finally(() => setLoading(false));
    }
  }, [name]);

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

  const scrollToBottom = () => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTo({
        top: messagesContainerRef.current.scrollHeight,
        behavior: "smooth"
      });
    }
  };

  // Filter messages based on search query & selected role
  const filteredMessages = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();

    return data.messages.filter((msg) => {
      if (selectedRole !== "ALL" && msg.role !== selectedRole) {
        return false;
      }

      if (!q) return true;

      // Match step index (e.g. 12, #12, step 12)
      if (
        String(msg.idx) === q ||
        `#${msg.idx}` === q ||
        `step ${msg.idx}` === q
      ) {
        return true;
      }

      // Match content
      if (msg.content && msg.content.toLowerCase().includes(q)) {
        return true;
      }

      // Match thought / reasoning
      if (msg.thought && msg.thought.toLowerCase().includes(q)) {
        return true;
      }

      // Match tool calls
      if (msg.tool_call) {
        if (msg.tool_call.tool_name.toLowerCase().includes(q)) return true;
        if (msg.tool_call.args && JSON.stringify(msg.tool_call.args).toLowerCase().includes(q)) return true;
        if (msg.tool_call.args_raw && msg.tool_call.args_raw.toLowerCase().includes(q)) return true;
      }

      // Match key / notification_type
      if (msg.key && msg.key.toLowerCase().includes(q)) return true;
      if (msg.notification_type && msg.notification_type.toLowerCase().includes(q)) return true;

      return false;
    });
  }, [data, searchQuery, selectedRole]);

  // Compute counts per role
  const roleCounts = useMemo(() => {
    const counts = { ALL: 0, USER: 0, ASSISTANT: 0, OBSERVATION: 0, SYSTEM: 0 };
    if (!data) return counts;
    counts.ALL = data.messages.length;
    for (const m of data.messages) {
      if (m.role in counts) {
        counts[m.role as keyof typeof counts]++;
      }
    }
    return counts;
  }, [data]);

  // Reset to page 1 whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedRole, pageSize]);

  // Pagination calculation
  const totalItems = filteredMessages.length;
  const isAll = pageSize === 0;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(totalItems / pageSize));
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedMessages = useMemo(() => {
    if (isAll) return filteredMessages;
    const start = (validCurrentPage - 1) * pageSize;
    return filteredMessages.slice(start, start + pageSize);
  }, [filteredMessages, isAll, validCurrentPage, pageSize]);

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

  const exportAsJSONL = () => {
    if (!data) return;
    const msgsToExport = isFiltered ? filteredMessages : data.messages;
    const jsonl = msgsToExport
      .map(msg => JSON.stringify({
        role: msg.role,
        content: msg.content,
        thought: msg.thought,
        tool_call: msg.tool_call,
        step: msg.idx
      }))
      .join("\n");
    downloadFile(jsonl, `${data.db_name}.jsonl`, "application/x-jsonlines");
  };

  const exportAsMarkdown = () => {
    if (!data) return;
    const msgsToExport = isFiltered ? filteredMessages : data.messages;
    let md = `# Chat Export: ${data.db_name}\n\n`;
    if (isFiltered) {
      md += `> Filtered export: ${msgsToExport.length} of ${data.messages.length} messages\n\n`;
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
  };

  if (!name) return <div className="p-8 text-gray-500">No database specified</div>;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#0b0f19]">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-400"></div>
      </div>
    );
  }

  if (!data) return <div className="p-8 text-gray-500">Session not found</div>;

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-80 bg-white border-r border-gray-200 flex flex-col shrink-0">
        <div className="p-6 border-b border-gray-100">
          <button 
            onClick={() => router.push("/")}
            className="flex items-center text-sm text-gray-500 hover:text-blue-600 transition-colors mb-4"
          >
            <ArrowLeft className="w-4 h-4 mr-1" />
            Back to list
          </button>
          <h1 className="text-xl font-bold text-gray-900 truncate" title={data.path || data.db_name}>
            {data.path ? (data.path.replace(/\/$/, "").split("/").pop() || data.path) : data.db_name.replace(".db", "")}
          </h1>
          {data.path && (
            <p className="text-xs text-gray-500 font-mono mt-1 truncate" title={data.path.replace(/^file:\/\//, "")}>
              {data.path.replace(/^file:\/\//, "")}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400 font-mono">
            <span>{data.messages.length} Total Steps</span>
            {isFiltered && (
              <span className="text-blue-600 font-medium">
                ({filteredMessages.length} matched)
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
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors"
                title={`Export ${isFiltered ? filteredMessages.length : data.messages.length} messages as JSONL`}
              >
                <FileJson className="w-3.5 h-3.5" />
                JSONL
              </button>
              <button 
                onClick={exportAsMarkdown}
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors"
                title={`Export ${isFiltered ? filteredMessages.length : data.messages.length} messages as Markdown`}
              >
                <FileCode className="w-3.5 h-3.5" />
                Markdown
              </button>
            </div>
          </div>

          <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4 flex items-center">
            <FileText className="w-4 h-4 mr-2" />
            Artifacts (Brain)
          </h3>
          <div className="space-y-2">
            {data.artifacts.length === 0 ? (
              <p className="text-sm text-gray-400 italic">No artifacts found</p>
            ) : (
              data.artifacts.map((art) => (
                <a
                  key={art}
                  href={getArtifactUrl(data.db_uuid, art)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center p-2 text-sm text-gray-600 hover:bg-blue-50 hover:text-blue-700 rounded-lg transition-colors group"
                >
                  <span className="truncate flex-1">{art}</span>
                  <ExternalLink className="w-3 h-3 ml-2 opacity-0 group-hover:opacity-100" />
                </a>
              ))
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Sticky Control Bar (Search, Role Filters & Pagination) */}
        <div className="bg-white border-b border-gray-200 px-6 py-3.5 shadow-sm z-10 shrink-0">
          <div className="max-w-4xl mx-auto flex flex-col gap-3">
            {/* Search Input, Page Size & Scroll Navigation */}
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Search in session (content, thinking, tool names, args, step #)... (Press '/' to focus)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-9 py-2 bg-gray-50 hover:bg-gray-100/80 focus:bg-white border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-200"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Page size dropdown */}
              <div className="flex items-center gap-1.5 text-xs text-gray-500 shrink-0">
                <span className="whitespace-nowrap">Page size:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="bg-gray-50 border border-gray-200 text-gray-700 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium cursor-pointer"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={200}>200</option>
                  <option value={0}>All</option>
                </select>
              </div>

              {/* Global tool view toggle */}
              <div className="flex items-center gap-1.5 text-xs text-gray-500 shrink-0">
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
              <div className="flex items-center gap-1 border-l border-gray-200 pl-2 shrink-0">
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
              <div className="flex items-center gap-1.5 overflow-x-auto text-xs py-0.5">
                {[
                  { id: "ALL", label: "All", count: roleCounts.ALL },
                  { id: "USER", label: "User", count: roleCounts.USER },
                  { id: "ASSISTANT", label: "Assistant", count: roleCounts.ASSISTANT },
                  { id: "OBSERVATION", label: "Tool Output", count: roleCounts.OBSERVATION },
                  { id: "SYSTEM", label: "System", count: roleCounts.SYSTEM },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setSelectedRole(item.id)}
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
                <div className="flex items-center gap-1.5 text-xs select-none">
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
                      setCurrentPage(1);
                      scrollToTop();
                    }}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent text-gray-600 transition-colors"
                    title="First page"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>
                  <button
                    disabled={validCurrentPage <= 1}
                    onClick={() => {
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
                      min={1}
                      max={totalPages}
                      value={jumpPageInput !== "" ? jumpPageInput : validCurrentPage}
                      onFocus={() => setJumpPageInput(String(validCurrentPage))}
                      onChange={(e) => setJumpPageInput(e.target.value)}
                      onBlur={() => {
                        const val = parseInt(jumpPageInput, 10);
                        if (!isNaN(val) && val >= 1 && val <= totalPages) {
                          setCurrentPage(val);
                          scrollToTop();
                        }
                        setJumpPageInput("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = parseInt(jumpPageInput, 10);
                          if (!isNaN(val) && val >= 1 && val <= totalPages) {
                            setCurrentPage(val);
                            scrollToTop();
                          }
                          setJumpPageInput("");
                        }
                      }}
                      className="w-12 text-center py-0.5 border border-gray-300 rounded text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <span className="text-gray-400 font-mono">/ {totalPages}</span>
                  </div>

                  <button
                    disabled={validCurrentPage >= totalPages}
                    onClick={() => {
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
                      setCurrentPage(totalPages);
                      scrollToTop();
                    }}
                    className="p-1 rounded-md hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent text-gray-600 transition-colors"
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
          <div className="max-w-4xl mx-auto py-8 px-6 md:px-8">
            {paginatedMessages.length === 0 ? (
              <div className="text-center py-24 text-gray-400">
                <Search className="w-12 h-12 mx-auto mb-3 opacity-25" />
                <p className="text-base font-semibold text-gray-600">No matching messages found</p>
                <p className="text-xs text-gray-400 mt-1">Try another keyword, or switch role filters</p>
                {(searchQuery || selectedRole !== "ALL") && (
                  <button
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedRole("ALL");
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
        className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-gray-800/80 hover:bg-gray-700 text-gray-400 hover:text-white transition-opacity opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[11px] shadow-sm z-10"
        title="Copy output"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-green-400" />
            <span className="text-green-400 font-sans">Copied</span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5" />
            <span className="font-sans">Copy</span>
          </>
        )}
      </button>
      <pre className="whitespace-pre-wrap break-words font-mono text-xs bg-gray-950 text-gray-100 p-4 rounded-xl overflow-x-auto leading-relaxed border border-gray-800/80 max-h-[600px] overflow-y-auto">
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
    <div className="inline-flex rounded-lg bg-gray-800 p-0.5 border border-gray-700/80 shrink-0">
      <button
        onClick={() => setLocalMode("visual")}
        className={cn(
          "px-2 py-0.5 rounded text-[11px] font-medium transition-all",
          activeMode === "visual"
            ? "bg-blue-600 text-white shadow-sm"
            : "text-gray-400 hover:text-gray-200"
        )}
      >
        {toolName === "edit_file" ? "Diff" : "Visual"}
      </button>
      <button
        onClick={() => setLocalMode("json")}
        className={cn(
          "px-2 py-0.5 rounded text-[11px] font-medium transition-all",
          activeMode === "json"
            ? "bg-blue-600 text-white shadow-sm"
            : "text-gray-400 hover:text-gray-200"
        )}
      >
        Raw JSON
      </button>
    </div>
  );

  // If in Raw JSON mode
  if (activeMode === "json") {
    return (
      <div className="mt-4 rounded-xl bg-gray-950 border border-gray-800 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-blue-400 truncate min-w-0">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold text-gray-200 truncate">{toolName}</span>
            <span className="text-gray-400 text-[11px] font-mono hidden sm:inline">
              (Raw JSON)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(rawJsonString)}
              className="p-1 text-gray-400 hover:text-gray-200 transition-colors"
              title="Copy JSON"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <pre className="p-4 font-mono text-xs text-gray-300 max-h-[500px] overflow-y-auto overflow-x-auto whitespace-pre-wrap break-all leading-relaxed bg-gray-950">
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
      <div className="mt-4 rounded-xl bg-gray-950 border border-gray-800 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FileEdit className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-semibold text-gray-200 truncate">{filename}</span>
            <span className="text-gray-400 font-mono text-[11px] truncate hidden sm:inline" title={path}>
              {path}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(replacement || target)}
              className="p-1 text-gray-400 hover:text-gray-200 transition-colors"
              title="Copy replacement"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>

        <div className="max-h-[500px] overflow-y-auto divide-y divide-gray-900 font-mono text-xs">
          {targetLines.length > 0 ? (
            <div className="bg-red-950/25 py-1">
              <div className="text-[10px] font-bold text-red-400/80 px-4 py-0.5 uppercase tracking-wider select-none">
                Original (Target)
              </div>
              {targetLines.map((line: string, i: number) => (
                <div key={i} className="px-4 py-0.5 text-red-300 hover:bg-red-950/40 flex items-start">
                  <span className="w-4 text-red-500/60 select-none mr-2 text-right shrink-0">-</span>
                  <span className="whitespace-pre-wrap break-all flex-1">{line || " "}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-1.5 text-gray-500 italic text-[11px]">No target snippet (insert only)</div>
          )}

          {replacementLines.length > 0 ? (
            <div className="bg-green-950/25 py-1">
              <div className="text-[10px] font-bold text-green-400/80 px-4 py-0.5 uppercase tracking-wider select-none">
                Replacement
              </div>
              {replacementLines.map((line: string, i: number) => (
                <div key={i} className="px-4 py-0.5 text-green-300 hover:bg-green-950/40 flex items-start">
                  <span className="w-4 text-green-500/60 select-none mr-2 text-right shrink-0">+</span>
                  <span className="whitespace-pre-wrap break-all flex-1">{line || " "}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-1.5 text-red-400/80 italic text-[11px]">Deleted (empty replacement)</div>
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
      <div className="mt-4 rounded-xl bg-gray-950 border border-gray-800 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FilePlus className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold text-gray-200 truncate">{filename}</span>
            {overwrite && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-950 text-amber-400 border border-amber-800 font-mono">
                overwrite
              </span>
            )}
            {append && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-blue-950 text-blue-400 border border-blue-800 font-mono">
                append
              </span>
            )}
            <span className="text-gray-400 font-mono text-[11px] truncate hidden sm:inline" title={path}>
              {path}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(content)}
              className="p-1 text-gray-400 hover:text-gray-200 transition-colors"
              title="Copy content"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <pre className="p-4 font-mono text-xs text-gray-300 max-h-[400px] overflow-y-auto overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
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
      <div className="mt-4 rounded-xl bg-gray-950 border border-gray-800 overflow-hidden text-xs">
        <div className="px-4 py-2 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-blue-400 truncate min-w-0">
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold text-gray-300">EXECUTE COMMAND</span>
            {summary && (
              <span className="text-gray-400 text-[11px] font-sans truncate">
                — {summary}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleCopy(cmd)}
              className="p-1 text-gray-400 hover:text-gray-200 transition-colors"
              title="Copy command"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {renderModeSwitcher()}
          </div>
        </div>
        <div className="p-3.5 font-mono text-xs flex items-start gap-2.5 bg-gray-950">
          <span className="text-emerald-400 select-none font-bold">$</span>
          <span className="text-gray-100 flex-1 whitespace-pre-wrap break-all leading-relaxed">{cmd}</span>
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
      <div className="mt-4 rounded-xl bg-gray-950 border border-gray-800 overflow-hidden text-xs">
        <div className="px-4 py-2.5 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 truncate min-w-0">
            <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="font-semibold text-gray-200 truncate">{filename}</span>
            {(startLine || endLine) && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 border border-cyan-800 font-mono">
                L{startLine || 1} - L{endLine || "end"}
              </span>
            )}
            <span className="text-gray-400 font-mono text-[11px] truncate hidden sm:inline" title={path}>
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
    <div className="mt-4 p-4 bg-gray-900 rounded-xl border border-gray-800 text-xs">
      <div className="flex items-center justify-between gap-2 mb-2 font-mono">
        <div className="flex items-center gap-2 text-blue-400">
          <Cpu className="w-4 h-4" />
          <span>ACTION: {toolName}</span>
        </div>
        {renderModeSwitcher()}
      </div>
      <pre className="text-gray-300 overflow-x-auto whitespace-pre-wrap break-words bg-gray-950 p-3 rounded-lg border border-gray-800/80">
        {rawJsonString}
      </pre>
    </div>
  );
}

function MessageBubble({
  msg,
  globalToolMode = "visual"
}: {
  msg: Message;
  globalToolMode?: "visual" | "json";
}) {
  const isUser = msg.role === "USER";
  const isAssistant = msg.role === "ASSISTANT";
  const isObservation = msg.role === "OBSERVATION";
  const isSystem = msg.role === "SYSTEM";

  return (
    <div className={cn(
      "p-6 rounded-2xl shadow-sm border",
      isUser && "bg-blue-50 border-blue-100 ml-8 md:ml-12",
      isAssistant && "bg-white border-gray-100 mr-8 md:mr-12",
      isObservation && "bg-gray-50 border-gray-200 font-mono text-sm mx-4 md:mx-6",
      isSystem && "bg-amber-50 border-amber-200 text-amber-900 text-xs mx-6 md:mx-10"
    )}>
      <div className="flex items-center gap-2 mb-3 text-xs font-bold uppercase tracking-wider text-gray-400">
        {isUser && <User className="w-4 h-4 text-blue-500" />}
        {isAssistant && <Bot className="w-4 h-4 text-green-500" />}
        {isObservation && <Terminal className="w-4 h-4 text-orange-500" />}
        {isSystem && <Bell className="w-4 h-4 text-amber-500" />}
        <span>{msg.role} (Step {msg.idx})</span>
        {isSystem && msg.notification_type && (
          <span className="text-[10px] bg-amber-200 text-amber-800 px-1.5 py-0.5 rounded font-mono">
            {msg.notification_type}
          </span>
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
        ) : (
          <div className="prose prose-sm max-w-none prose-pre:bg-gray-900 prose-pre:text-gray-100 break-words whitespace-pre-wrap">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {msg.content}
            </ReactMarkdown>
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
