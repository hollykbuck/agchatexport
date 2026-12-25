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
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 text-gray-900 sm:px-6 sm:py-12 md:px-12">
      <div className="max-w-5xl mx-auto">
        <header className="mb-12 flex flex-col justify-between gap-6 border-b border-gray-200 pb-8 md:flex-row md:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-500 to-blue-600 shadow-lg shadow-blue-200">
              <Database className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">
                Antigravity Chats
              </h1>
              <p className="mt-1 text-xs text-gray-500 sm:text-sm">Explore, search, and export your LLM session history</p>
            </div>
          </div>
          <div className="w-fit rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-mono text-xs text-gray-500 shadow-sm md:text-right">
            {chats.length} Total Sessions
          </div>
        </header>

        {/* Search Bar */}
        <div className="relative mb-8 group">
          <div className="relative flex items-center rounded-2xl border border-gray-200 bg-white px-4 py-3.5 shadow-sm transition-all focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/10">
            <Search className="mr-3 h-5 w-5 text-gray-400" />
            <input
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Search sessions"
              placeholder="Search by workspace, path, prompt keywords, or UUID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.currentTarget.blur();
                }
              }}
              className="w-full appearance-none border-none bg-transparent text-base text-gray-900 placeholder-gray-400 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="shrink-0 rounded-full p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* List of Chats */}
        <div className="space-y-4">
          {filteredChats.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 bg-white py-20 text-center shadow-sm">
              <Folder className="mx-auto mb-4 h-12 w-12 text-gray-300" />
              <p className="font-medium text-gray-600">No conversations match your search.</p>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="mt-3 text-sm font-semibold text-blue-600 hover:text-blue-700"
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
                  className="group relative flex flex-col justify-between gap-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm transition-all duration-300 hover:border-blue-300 hover:bg-blue-50/30 hover:shadow-md hover:shadow-blue-900/5 sm:p-5 md:flex-row md:items-center"
                >
                  {/* Left Section: Icon & Path Info */}
                  <div className="flex items-start gap-4 flex-1 min-w-0">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 transition-all duration-300 group-hover:border-blue-200 group-hover:bg-blue-100/70">
                      {chat.path ? (
                        <Folder className="h-6 w-6 text-blue-600 transition-transform duration-300 group-hover:scale-110" />
                      ) : (
                        <Terminal className="h-6 w-6 text-blue-500 transition-transform duration-300 group-hover:scale-110" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h2 className="max-w-md truncate text-lg font-bold text-gray-900 transition-colors group-hover:text-blue-700">
                          {title}
                        </h2>
                        {isUuidTitle && (
                          <span className="rounded border border-blue-100 bg-blue-50 px-2 py-0.5 font-mono text-[10px] text-blue-700">
                            UUID Name
                          </span>
                        )}
                        {!isUuidTitle && (
                          <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-[10px] text-gray-500">
                            {chat.name.replace(".db", "").substring(0, 8)}...
                          </span>
                        )}
                      </div>

                      {/* Display the clean path */}
                      <p className="mb-2 max-w-xl truncate font-mono text-xs text-gray-500 transition-colors group-hover:text-gray-700">
                        {cleanPath}
                      </p>

                      {/* Preview message */}
                      {chat.first_message ? (
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                          <p className="line-clamp-1 text-sm font-light italic text-gray-600">
                            &ldquo;{chat.first_message}&rdquo;
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs italic text-gray-500">No messages recorded</p>
                      )}
                    </div>
                  </div>

                  {/* Right Section: Time & Go Button */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-gray-100 pt-3 md:flex-col md:items-end md:border-t-0 md:pt-0">
                    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-gray-500">
                      <Calendar className="h-3.5 w-3.5 text-gray-400" />
                      <span>{formatDate(chat.mod_time)}</span>
                    </div>

                    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold uppercase tracking-wider text-blue-600 opacity-90 transition-all duration-300 group-hover:opacity-100 md:opacity-0 md:group-hover:translate-x-1">
                      <span>Open Session</span>
                      <ArrowRight className="h-4 w-4" />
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
