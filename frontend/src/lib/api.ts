import { ChatDetail } from "./types";

const API_BASE = typeof window !== "undefined" ? window.location.origin : "http://localhost:7396";

export interface ChatInfo {
  name: string;
  path: string;
  first_message: string;
  mod_time: number;
}

export async function getChats(): Promise<ChatInfo[]> {
  const res = await fetch(`${API_BASE}/api/chats`);
  if (!res.ok) throw new Error("Failed to fetch chats");
  const data = await res.json();
  return data.chats;
}

export async function getChatDetail(name: string): Promise<ChatDetail> {
  const res = await fetch(`${API_BASE}/api/chat/${name}`);
  if (!res.ok) throw new Error("Failed to fetch chat detail");
  return res.json();
}

export function getArtifactUrl(uuid: string, path: string): string {
  return `${API_BASE}/api/brain/${uuid}/${path}`;
}
