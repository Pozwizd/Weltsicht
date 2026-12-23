import { DatabaseSync } from 'node:sqlite';
import type { ChannelStatus, ChannelType } from '../../shared/channel.js';

export type ChannelConfig = {
  botToken: string;
  allowedChatIds: string[];
  locale: 'ru' | 'en';
  historyTurns: number;
  allowEmbed: boolean;
};

export type ChannelRecord = {
  id: string;
  name: string;
  type: ChannelType;
  workflowId: string;
  enabled: boolean;
  config: ChannelConfig;
  openingMessage: string;
  status: ChannelStatus;
  lastError: string;
  updateOffset: number;
  createdAt: number;
  updatedAt: number;
};

export type ChatMetadata = { title?: string; workflowId?: string; historyStartId?: number };

export type ChatRecord = {
  channelId: string;
  externalChatId: string;
  sessionId: string;
  lastMessageAt: number;
  metadata: ChatMetadata;
};

export type MessageOrigin = 'user' | 'run' | 'opening' | 'manual' | 'notice';

export type MessageRecord = {
  id: number;
  role: 'user' | 'assistant' | 'system';
  origin: MessageOrigin;
  text: string;
  createdAt: number;
};

export type PackRow = { id: string; packJson: string; source: 'saved' | 'imported'; createdAt: number };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('telegram', 'webchat')),
  workflowId TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  configJson TEXT NOT NULL,
  openingMessage TEXT NOT NULL,
  status TEXT NOT NULL,
  lastError TEXT NOT NULL,
  updateOffset INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_sessions (
  channelId TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  externalChatId TEXT NOT NULL,
  sessionId TEXT NOT NULL,
  lastMessageAt INTEGER NOT NULL,
  metadataJson TEXT NOT NULL,
  PRIMARY KEY (channelId, externalChatId)
);
CREATE TABLE IF NOT EXISTS channel_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channelId TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  externalChatId TEXT NOT NULL,
  role TEXT NOT NULL,
  origin TEXT NOT NULL,
  text TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS channel_messages_chat ON channel_messages (channelId, externalChatId, id);
CREATE TABLE IF NOT EXISTS packs (
  id TEXT PRIMARY KEY,
  packJson TEXT NOT NULL,
  source TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
`;

type Row = Record<string, unknown>;

function toChannel(row: Row): ChannelRecord {
  return {
    id: String(row['id']),
    name: String(row['name']),
    type: row['type'] as ChannelType,
    workflowId: String(row['workflowId']),
    enabled: Boolean(row['enabled']),
    config: JSON.parse(String(row['configJson'])) as ChannelConfig,
    openingMessage: String(row['openingMessage']),
    status: row['status'] as ChannelStatus,
    lastError: String(row['lastError']),
    updateOffset: Number(row['updateOffset']),
    createdAt: Number(row['createdAt']),
    updatedAt: Number(row['updatedAt']),
  };
}

function toChat(row: Row): ChatRecord {
  return {
    channelId: String(row['channelId']),
    externalChatId: String(row['externalChatId']),
    sessionId: String(row['sessionId']),
    lastMessageAt: Number(row['lastMessageAt']),
    metadata: JSON.parse(String(row['metadataJson'])) as ChatMetadata,
  };
}

function toMessage(row: Row): MessageRecord {
  return {
    id: Number(row['id']),
    role: row['role'] as MessageRecord['role'],
    origin: row['origin'] as MessageOrigin,
    text: String(row['text']),
    createdAt: Number(row['createdAt']),
  };
}

/** SQLite persistence for live channels and the pack library. Opened lazily on first use. */
export function createHubStore(path: string) {
  let database: DatabaseSync | undefined;
  let closed = false;
  const db = () => {
    if (closed) throw new Error('Hub store is closed.');
    if (!database) {
      database = new DatabaseSync(path);
      database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      database.exec(SCHEMA);
    }
    return database;
  };

  return {
    listChannels: (): ChannelRecord[] =>
      db().prepare('SELECT * FROM channels ORDER BY createdAt').all().map(toChannel),
    getChannel: (id: string): ChannelRecord | undefined => {
      const row = db().prepare('SELECT * FROM channels WHERE id = ?').get(id);
      return row ? toChannel(row) : undefined;
    },
    saveChannel: (channel: ChannelRecord): void => {
      db()
        .prepare(
          `INSERT INTO channels (id, name, type, workflowId, enabled, configJson, openingMessage, status, lastError, updateOffset, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, workflowId = excluded.workflowId,
             enabled = excluded.enabled, configJson = excluded.configJson, openingMessage = excluded.openingMessage,
             status = excluded.status, lastError = excluded.lastError, updateOffset = excluded.updateOffset,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          channel.id,
          channel.name,
          channel.type,
          channel.workflowId,
          channel.enabled ? 1 : 0,
          JSON.stringify(channel.config),
          channel.openingMessage,
          channel.status,
          channel.lastError,
          channel.updateOffset,
          channel.createdAt,
          channel.updatedAt,
        );
    },
    setStatus: (id: string, status: ChannelStatus, lastError: string): void => {
      db().prepare('UPDATE channels SET status = ?, lastError = ? WHERE id = ?').run(status, lastError, id);
    },
    setOffset: (id: string, offset: number): void => {
      db().prepare('UPDATE channels SET updateOffset = ? WHERE id = ?').run(offset, id);
    },
    deleteChannel: (id: string): void => {
      db().prepare('DELETE FROM channels WHERE id = ?').run(id);
    },
    getChat: (channelId: string, chatId: string): ChatRecord | undefined => {
      const row = db()
        .prepare('SELECT * FROM channel_sessions WHERE channelId = ? AND externalChatId = ?')
        .get(channelId, chatId);
      return row ? toChat(row) : undefined;
    },
    listChats: (channelId: string, limit = 100): ChatRecord[] =>
      db()
        .prepare('SELECT * FROM channel_sessions WHERE channelId = ? ORDER BY lastMessageAt DESC LIMIT ?')
        .all(channelId, limit)
        .map(toChat),
    countChats: (channelId: string): number =>
      Number(
        db().prepare('SELECT COUNT(*) AS n FROM channel_sessions WHERE channelId = ?').get(channelId)!['n'],
      ),
    deleteOldestChat: (channelId: string): void => {
      const row = db()
        .prepare(
          'SELECT externalChatId FROM channel_sessions WHERE channelId = ? ORDER BY lastMessageAt LIMIT 1',
        )
        .get(channelId);
      if (!row) return;
      const chatId = String(row['externalChatId']);
      db()
        .prepare('DELETE FROM channel_messages WHERE channelId = ? AND externalChatId = ?')
        .run(channelId, chatId);
      db()
        .prepare('DELETE FROM channel_sessions WHERE channelId = ? AND externalChatId = ?')
        .run(channelId, chatId);
    },
    saveChat: (chat: ChatRecord): void => {
      db()
        .prepare(
          `INSERT INTO channel_sessions (channelId, externalChatId, sessionId, lastMessageAt, metadataJson)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(channelId, externalChatId) DO UPDATE SET sessionId = excluded.sessionId,
             lastMessageAt = excluded.lastMessageAt, metadataJson = excluded.metadataJson`,
        )
        .run(
          chat.channelId,
          chat.externalChatId,
          chat.sessionId,
          chat.lastMessageAt,
          JSON.stringify(chat.metadata),
        );
    },
    addMessage: (
      channelId: string,
      chatId: string,
      role: MessageRecord['role'],
      origin: MessageOrigin,
      text: string,
    ): MessageRecord => {
      const createdAt = Date.now();
      const result = db()
        .prepare(
          'INSERT INTO channel_messages (channelId, externalChatId, role, origin, text, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(channelId, chatId, role, origin, text, createdAt);
      db()
        .prepare('UPDATE channel_sessions SET lastMessageAt = ? WHERE channelId = ? AND externalChatId = ?')
        .run(createdAt, channelId, chatId);
      return { id: Number(result.lastInsertRowid), role, origin, text, createdAt };
    },
    /** Messages with id > after, oldest first, limited to the newest `limit` of them. */
    listMessages: (channelId: string, chatId: string, after = 0, limit = 200): MessageRecord[] =>
      db()
        .prepare(
          'SELECT * FROM channel_messages WHERE channelId = ? AND externalChatId = ? AND id > ? ORDER BY id DESC LIMIT ?',
        )
        .all(channelId, chatId, after, limit)
        .map(toMessage)
        .reverse(),
    countMessages: (channelId: string, chatId: string): number =>
      Number(
        db()
          .prepare('SELECT COUNT(*) AS n FROM channel_messages WHERE channelId = ? AND externalChatId = ?')
          .get(channelId, chatId)!['n'],
      ),
    listPacks: (): PackRow[] =>
      db()
        .prepare('SELECT * FROM packs ORDER BY createdAt DESC')
        .all()
        .map((row) => ({
          id: String(row['id']),
          packJson: String(row['packJson']),
          source: row['source'] as PackRow['source'],
          createdAt: Number(row['createdAt']),
        })),
    savePack: (row: PackRow): void => {
      db()
        .prepare(
          `INSERT INTO packs (id, packJson, source, createdAt) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET packJson = excluded.packJson, source = excluded.source`,
        )
        .run(row.id, row.packJson, row.source, row.createdAt);
    },
    deletePack: (id: string): boolean =>
      Number(db().prepare('DELETE FROM packs WHERE id = ?').run(id).changes) > 0,
    close: (): void => {
      closed = true;
      database?.close();
      database = undefined;
    },
  };
}

export type HubStore = ReturnType<typeof createHubStore>;
