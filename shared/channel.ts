export type ChannelType = 'telegram' | 'webchat';
export type ChannelStatus = 'stopped' | 'running' | 'error';

/** Public view of a channel. The bot token is never included, only its mask. */
export type ChannelView = {
  id: string;
  name: string;
  type: ChannelType;
  workflowId: string;
  enabled: boolean;
  openingMessage: string;
  config: {
    hasToken: boolean;
    tokenMask: string;
    allowedChatIds: string[];
    locale: 'ru' | 'en';
    historyTurns: number;
    allowEmbed: boolean;
  };
  status: ChannelStatus;
  lastError: string;
  createdAt: number;
  updatedAt: number;
};

export type ChannelInput = {
  name?: string;
  type?: ChannelType;
  workflowId?: string;
  enabled?: boolean;
  openingMessage?: string;
  botToken?: string;
  allowedChatIds?: string[];
  locale?: 'ru' | 'en';
  historyTurns?: number;
  allowEmbed?: boolean;
};

export type ChannelMessage = {
  id: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
  createdAt: number;
};

export type ChannelSessionView = {
  externalChatId: string;
  sessionId: string;
  title: string;
  lastMessageAt: number;
  lastMessage: string;
  messageCount: number;
};
