export interface JetavieDBOptions {
  adapter?: 'sqlite' | 'json' | 'memory' | StorageAdapter;
  path?: string;
  timeout?: number;
  readonly?: boolean;
  fileMustExist?: boolean;
}

export interface SetOptions {
  /** TTL in milliseconds. */
  ttl?: number;
}

export interface StorageAdapter {
  connect(): Promise<unknown>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
}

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
  all<T = unknown>(prefix?: string): Promise<Record<string, T>>;
  clear(prefix?: string): Promise<void>;
  collection<T = unknown>(name: string): {
    get(key: string): Promise<T | null>;
    set(key: string, value: T, options?: SetOptions): Promise<T>;
    has(key: string): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    update(key: string, patch: Partial<T>): Promise<T>;
    all(): Promise<Record<string, T>>;
    clear(): Promise<void>;
  };
  close(): Promise<void>;
}

export declare class SQLiteAdapter implements StorageAdapter {
  constructor(options?: JetavieDBOptions);
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
}

export declare class JsonAdapter implements StorageAdapter {
  constructor(options?: JetavieDBOptions);
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
}

export declare class MemoryAdapter implements StorageAdapter {
  connect(): Promise<this>;
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown, options?: SetOptions): Promise<unknown>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  all(prefix?: string): Promise<Record<string, unknown>>;
  clear(prefix?: string): Promise<void>;
  close(): Promise<void>;
}

export default JetavieDB;
