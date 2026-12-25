export interface Chat {
  name: string;
}

export interface ToolCall {
  tool_name: string;
  args?: any;
  args_raw?: string;
}

export interface Message {
  idx: number;
  type: number;
  role: 'USER' | 'ASSISTANT' | 'OBSERVATION' | 'SYSTEM' | 'ERROR';
  content: string;
  thought?: string;
  key?: string;
  notification_type?: string;
  tool_call?: ToolCall;
}

export interface ArtifactItem {
  path: string;
  name: string;
  size: number;
  mod_time: number;
  category: 'artifact' | 'scratch' | 'log' | 'workspace';
  source?: 'brain' | 'workspace';
  file_uri?: string;
  workspace_path?: string;
}

export interface ChatDetail {
  db_name: string;
  db_uuid: string;
  messages: Message[];
  artifacts: (ArtifactItem | string)[];
  path?: string;
  total_messages?: number;
  total?: number;
  role_counts?: Record<string, number>;
  offset?: number;
  limit?: number;
  anchor_found?: boolean;
}
