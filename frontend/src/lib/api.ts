import { ChatDetail } from "./types";

const API_BASE = typeof window !== "undefined" ? window.location.origin : "http://localhost:7396";

export interface ChatInfo {
  name: string;
  path: string;
  first_message: string;
  mod_time: number;
}

export interface ChatDetailQuery {
  offset?: number;
  limit?: number;
  q?: string;
  role?: string;
  step?: number;
  signal?: AbortSignal;
}

export async function getChats(): Promise<ChatInfo[]> {
  const res = await fetch(`${API_BASE}/api/chats`);
  if (!res.ok) throw new Error("Failed to fetch chats");
  const data = await res.json();
  return data.chats;
}

export async function getChatDetail(
  name: string,
  options: ChatDetailQuery = {}
): Promise<ChatDetail> {
  const params = new URLSearchParams();
  if (options.offset !== undefined) params.set("offset", String(options.offset));
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.q) params.set("q", options.q);
  if (options.role && options.role !== "ALL") params.set("role", options.role);
  if (options.step !== undefined) params.set("step", String(options.step));

  const query = params.toString();
  const res = await fetch(
    `${API_BASE}/api/chat/${encodeURIComponent(name)}${query ? `?${query}` : ""}`,
    { signal: options.signal }
  );
  if (!res.ok) throw new Error("Failed to fetch chat detail");
  return res.json();
}

export function getArtifactUrl(uuid: string, path: string): string {
  return `${API_BASE}/api/brain/${uuid}/${path}`;
}

export function getWorkspaceFileUrl(
  uuid: string,
  fileUri?: string,
  workspacePath?: string
): string {
  const params = new URLSearchParams();
  if (fileUri) params.set("file", fileUri);
  else if (workspacePath) params.set("path", workspacePath);
  return `${API_BASE}/api/workspace/${encodeURIComponent(uuid)}?${params.toString()}`;
}
