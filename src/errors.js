export class JetavieError extends Error {
  constructor(message, code, options = {}) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class NotConnectedError extends JetavieError {
  constructor() {
    super('Database is not connected. Call await db.connect() first.', 'DB_NOT_CONNECTED');
  }
}

export class ReadOnlyError extends JetavieError {
  constructor() {
    super('Database is read-only.', 'DB_READ_ONLY');
  }
}

export class UnsupportedOperationError extends JetavieError {
  constructor(operation) {
    super(`The configured adapter does not support ${operation}.`, 'DB_UNSUPPORTED_OPERATION');
    this.operation = operation;
  }
}

export class CorruptDatabaseError extends JetavieError {
  constructor(message, options = {}) {
    super(message, 'DB_CORRUPT_DATABASE', options);
  }
}
