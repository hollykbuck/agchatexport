"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { getChatDetail, getArtifactUrl } from "@/lib/api";
import { ChatDetail, Message } from "@/lib/types";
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
  Bell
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

  useEffect(() => {
    if (name) {
      getChatDetail(name)
        .then(setData)
        .finally(() => setLoading(false));
    }
  }, [name]);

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

  const exportAsJSONL = () => {
    if (!data) return;
    const jsonl = data.messages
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
    let md = `# Chat Export: ${data.db_name}\n\n`;
    data.messages.forEach(msg => {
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

  if (!name) return <div>No database specified</div>;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!data) return <div>Not found</div>;

  return (
    <div className="flex h-screen bg-gray-50">
      {/* Sidebar */}
      <aside className="w-80 bg-white border-r border-gray-200 flex flex-col">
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
        </div>
        
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mb-8">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4 flex items-center">
              <Download className="w-4 h-4 mr-2" />
              Export
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button 
                onClick={exportAsJSONL}
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors"
              >
                <FileJson className="w-3.5 h-3.5" />
                JSONL
              </button>
              <button 
                onClick={exportAsMarkdown}
                className="flex items-center justify-center gap-2 p-2 text-xs font-medium bg-gray-50 text-gray-700 hover:bg-blue-50 hover:text-blue-700 rounded-lg border border-gray-200 transition-colors"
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

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto py-12 px-8">
          <div className="space-y-8">
            {data.messages.map((msg) => (
              <MessageBubble key={msg.idx} msg={msg} />
            ))}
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

function MessageBubble({ msg }: { msg: Message }) {
  const isUser = msg.role === "USER";
  const isAssistant = msg.role === "ASSISTANT";
  const isObservation = msg.role === "OBSERVATION";
  const isSystem = msg.role === "SYSTEM";

  return (
    <div className={cn(
      "p-6 rounded-2xl shadow-sm border",
      isUser && "bg-blue-50 border-blue-100 ml-12",
      isAssistant && "bg-white border-gray-100 mr-12",
      isObservation && "bg-gray-100 border-gray-200 font-mono text-sm mx-6",
      isSystem && "bg-amber-50 border-amber-200 text-amber-900 text-xs mx-12"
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
        <div className="prose prose-sm max-w-none prose-pre:bg-gray-900 prose-pre:text-gray-100">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {msg.content}
          </ReactMarkdown>
        </div>
      )}

      {msg.tool_call && (
        <div className="mt-4 p-4 bg-gray-900 rounded-lg text-xs">
          <div className="flex items-center gap-2 text-blue-400 mb-2 font-mono">
            <Cpu className="w-4 h-4" />
            <span>PLANNING ACTION: {msg.tool_call.tool_name}</span>
          </div>
          <pre className="text-gray-300 overflow-x-auto">
            {JSON.stringify(msg.tool_call.args || msg.tool_call.args_raw, null, 2)}
          </pre>
        </div>
      )}

      {isObservation && msg.key && (
        <div className="mt-2 text-[10px] text-gray-400 font-mono">
          KEY: {msg.key}
        </div>
      )}
    </div>
  );
}
