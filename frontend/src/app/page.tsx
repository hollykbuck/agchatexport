"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getChats, ChatInfo } from "@/lib/api";
import { MessageSquare, Database, Search, Folder, Calendar, Terminal, ArrowRight, X } from "lucide-react";

export default function Home() {
  const [chats, setChats] = useState<ChatInfo[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getChats()
      .then(setChats)
      .catch((err) => console.error("Error fetching chats:", err))
      .finally(() => setLoading(false));
  }, []);

  const getWorkspaceTitle = (path: string, name: string) => {
    if (!path) {
      return name.replace(".db", "");
    }
    const cleanPath = path.replace(/\/$/, "");
    return cleanPath.split("/").pop() || path;
  };

  const getCleanPath = (path: string) => {
    if (!path) return "No workspace directory";
    return path.replace(/^file:\/\//, "");
  };

  const formatDate = (timestamp: number) => {
    if (!timestamp) return "Unknown date";
    const date = new Date(timestamp * 1000);
    return date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const filteredChats = chats.filter((chat) => {
    const title = getWorkspaceTitle(chat.path, chat.name).toLowerCase();
    const cleanPath = getCleanPath(chat.path).toLowerCase();
    const msg = chat.first_message.toLowerCase();
    const uuid = chat.name.toLowerCase();
    const query = searchQuery.toLowerCase();
    return title.includes(query) || cleanPath.includes(query) || msg.includes(query) || uuid.includes(query);
  });

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#0b0f19]">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-400"></div>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[#0b0f19] text-gray-100 px-4 py-8 sm:px-6 sm:py-12 md:px-12">
      <div className="max-w-5xl mx-auto">
        <header className="mb-12 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-gray-800 pb-8">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
              <Database className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="bg-gradient-to-r from-white via-gray-100 to-gray-400 bg-clip-text text-2xl font-extrabold text-transparent sm:text-3xl">
                Antigravity Chats
              </h1>
              <p className="mt-1 text-xs text-gray-400 sm:text-sm">Explore, search, and export your LLM session history</p>
            </div>
          </div>
          <div className="text-left font-mono text-xs text-gray-500 md:text-right">
            {chats.length} Total Sessions
          </div>
        </header>

        {/* Search Bar */}
        <div className="relative mb-8 group">
          <div className="absolute inset-0 bg-gradient-to-r from-cyan-500/10 to-blue-500/10 rounded-2xl blur-lg opacity-70 group-focus-within:opacity-100 transition-opacity"></div>
          <div className="relative flex items-center bg-[#131a2b] border border-gray-800 rounded-2xl px-4 py-3.5 focus-within:border-cyan-500/50 focus-within:ring-2 focus-within:ring-cyan-500/10 transition-all">
            <Search className="w-5 h-5 text-gray-400 mr-3" />
            <input
              type="text"
              placeholder="Search by workspace, path, prompt keywords, or UUID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent border-none text-gray-100 placeholder-gray-500 focus:outline-none text-sm md:text-base"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="p-1 hover:bg-gray-800 rounded-full text-gray-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* List of Chats */}
        <div className="space-y-4">
          {filteredChats.length === 0 ? (
            <div className="text-center py-20 bg-[#131a2b] rounded-2xl border border-gray-800/80 shadow-inner">
              <Folder className="w-12 h-12 text-gray-600 mx-auto mb-4" />
              <p className="text-gray-400 font-medium">No conversations match your search.</p>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="mt-3 text-sm text-cyan-400 hover:text-cyan-300 font-semibold"
                >
                  Clear search filters
                </button>
              )}
            </div>
          ) : (
            filteredChats.map((chat) => {
              const title = getWorkspaceTitle(chat.path, chat.name);
              const isUuidTitle = title === chat.name.replace(".db", "");
              const cleanPath = getCleanPath(chat.path);

              return (
                <Link
                  key={chat.name}
                  href={`/chat?name=${chat.name}`}
                  className="group relative flex flex-col justify-between gap-4 rounded-2xl border border-gray-800/80 bg-[#131a2b] p-4 shadow-sm transition-all duration-300 hover:border-cyan-500/30 hover:bg-[#182239] hover:shadow-lg hover:shadow-cyan-900/5 sm:p-5 md:flex-row md:items-center"
                >
                  {/* Left Section: Icon & Path Info */}
                  <div className="flex items-start gap-4 flex-1 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-b from-[#1e294b] to-[#111827] border border-gray-800 flex items-center justify-center shrink-0 group-hover:from-cyan-500/20 group-hover:to-blue-600/20 group-hover:border-cyan-500/30 transition-all duration-300">
                      {chat.path ? (
                        <Folder className="w-6 h-6 text-cyan-400 group-hover:scale-110 transition-transform duration-300" />
                      ) : (
                        <Terminal className="w-6 h-6 text-blue-400 group-hover:scale-110 transition-transform duration-300" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h2 className="text-lg font-bold text-gray-100 group-hover:text-cyan-300 transition-colors truncate max-w-md">
                          {title}
                        </h2>
                        {isUuidTitle && (
                          <span className="text-[10px] bg-blue-500/10 text-blue-400 px-2 py-0.5 rounded font-mono">
                            UUID Name
                          </span>
                        )}
                        {!isUuidTitle && (
                          <span className="text-[10px] bg-cyan-500/10 text-cyan-400 px-2 py-0.5 rounded font-mono">
                            {chat.name.replace(".db", "").substring(0, 8)}...
                          </span>
                        )}
                      </div>

                      {/* Display the clean path */}
                      <p className="text-xs font-mono text-gray-500 group-hover:text-gray-400 transition-colors truncate max-w-xl mb-2">
                        {cleanPath}
                      </p>

                      {/* Preview message */}
                      {chat.first_message ? (
                        <p className="text-sm text-gray-400 line-clamp-1 italic font-light bg-gray-900/40 p-2 rounded-lg border border-gray-800/30">
                          &ldquo;{chat.first_message}&rdquo;
                        </p>
                      ) : (
                        <p className="text-xs text-gray-600 italic">No messages recorded</p>
                      )}
                    </div>
                  </div>

                  {/* Right Section: Time & Go Button */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-gray-800/50 pt-3 md:flex-col md:items-end md:border-t-0 md:pt-0">
                    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-gray-500">
                      <Calendar className="w-3.5 h-3.5 text-gray-500" />
                      <span>{formatDate(chat.mod_time)}</span>
                    </div>

                    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold uppercase tracking-wider text-cyan-400 opacity-90 transition-all duration-300 group-hover:opacity-100 md:opacity-0 md:group-hover:translate-x-1">
                      <span>Open Session</span>
                      <ArrowRight className="w-4 h-4" />
                    </div>
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </div>
    </main>
  );
}
