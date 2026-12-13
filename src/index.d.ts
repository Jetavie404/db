export declare class JetavieError extends Error { readonly code: string; }
export declare class NotConnectedError extends JetavieError {}
export declare class ReadOnlyError extends JetavieError {}
export declare class UnsupportedOperationError extends JetavieError { readonly operation: string; }
export declare class CorruptDatabaseError extends JetavieError {}

export type JetavieDBOptions =
  | ({ adapter?: 'sqlite' } & SQLiteAdapterOptions)
  | ({ adapter: 'json' } & JsonAdapterOptions)
  | { adapter: 'memory' }
  | { adapter: StorageAdapter };

export interface SQLiteAdapterOptions { path?: string; timeout?: number; readonly?: boolean; fileMustExist?: boolean; }
export interface JsonAdapterOptions { path?: string; }
export interface SQLiteBackupOptions { attached?: string; progress?: (info: { totalPages: number; remainingPages: number }) => number | void; }

export interface SetOptions { /** TTL in milliseconds. */ ttl?: number; }
export interface StorageAdapter {
  connect(): Promise<unknown>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  update?(key: string, patch: Record<string, unknown>): Promise<unknown>;
  increment?(key: string, amount?: number): Promise<number>;
  batch?(operations: BatchOperation[]): Promise<unknown[]>;
  backup?(destination: string, options?: SQLiteBackupOptions): Promise<{ totalPages: number; remainingPages: number } | { bytes: number }>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  replaceAll?(data: Record<string, unknown>): Promise<number>;
  close(): Promise<void>;
}

export type BatchOperation =
  | { type: 'set'; key: string; value: unknown; options?: SetOptions }
  | { type: 'delete'; key: string }
  | { type: 'increment' | 'decrement'; key: string; amount?: number }
  | { type: 'update'; key: string; patch: Record<string, unknown> };

export declare class JetavieDB {
  constructor(options?: JetavieDBOptions);
  connect(): Promise<this>;
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, options?: SetOptions): Promise<T>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  update<T extends Record<string, unknown>>(key: string, patch: Partial<T>): Promise<T>;
  increment(key: string, amount?: number): Promise<number>;
  decrement(key: string, amount?: number): Promise<number>;
  batch(operations: BatchOperation[]): Promise<unknown[]>;
  /** Runs a list of operations atomically. This is an operation-list transaction, not an async callback transaction. */
  transaction(operations: BatchOperation[]): Promise<unknown[]>;
  backup(destination: string, options?: { attached?: string; progress?: (info: { totalPages: number; remainingPages: number }) => number | void }): Promise<{ totalPages: number; remainingPages: number } | { bytes: number }>;
  export(): Promise<{ format: '@jetavie/db'; version: 1; exportedAt: string; data: Record<string, unknown> }>;
  import(snapshot: { format: '@jetavie/db'; version: 1; exportedAt?: string; data: Record<string, unknown> }, options?: { mode?: 'merge' | 'replace' }): Promise<{ imported: number; deleted: number }>;
  all<T = unknown>(prefix?: string): Promise<Record<string, T>>;
  clear(prefix?: string): Promise<void>;
  collection<T = unknown>(name: string): {
    get(key: string): Promise<T | null>;
    set(key: string, value: T, options?: SetOptions): Promise<T>;
    has(key: string): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    update(key: string, patch: Partial<T>): Promise<T>;
    increment(key: string, amount?: number): Promise<number>;
    decrement(key: string, amount?: number): Promise<number>;
    batch(operations: BatchOperation[]): Promise<unknown[]>;
    transaction(operations: BatchOperation[]): Promise<unknown[]>;
    all(): Promise<Record<string, T>>;
    clear(): Promise<void>;
  };
  close(): Promise<void>;
}

export declare class SQLiteAdapter implements StorageAdapter {
  constructor(options?: SQLiteAdapterOptions);
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  update(key: string, patch: Record<string, unknown>): Promise<unknown>;
  increment(key: string, amount?: number): Promise<number>;
  batch(operations: BatchOperation[]): Promise<unknown[]>;
  backup(destination: string, options?: { attached?: string; progress?: (info: { totalPages: number; remainingPages: number }) => number | void }): Promise<{ totalPages: number; remainingPages: number }>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
  replaceAll(data: Record<string, unknown>): Promise<number>;
}

export declare class JsonAdapter implements StorageAdapter {
  constructor(options?: JsonAdapterOptions);
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  update(key: string, patch: Record<string, unknown>): Promise<unknown>;
  increment(key: string, amount?: number): Promise<number>;
  batch(operations: BatchOperation[]): Promise<unknown[]>;
  backup(destination: string, options?: SQLiteBackupOptions): Promise<{ bytes: number }>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
  replaceAll(data: Record<string, unknown>): Promise<number>;
}

export declare class MemoryAdapter implements StorageAdapter {
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  update(key: string, patch: Record<string, unknown>): Promise<unknown>;
  increment(key: string, amount?: number): Promise<number>;
  batch(operations: BatchOperation[]): Promise<unknown[]>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
  replaceAll(data: Record<string, unknown>): Promise<number>;
}

export default JetavieDB;
