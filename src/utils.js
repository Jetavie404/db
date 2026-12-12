export function assertJsonValue(value, path = '$', seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`Value at ${path} must be a finite number.`);
    return;
  }
  if (typeof value !== 'object') {
    throw new TypeError(`Value at ${path} is not JSON-serializable.`);
  }
  if (seen.has(value)) throw new TypeError(`Circular reference detected at ${path}.`);
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`Value at ${path} must be a plain object or array.`);
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) throw new TypeError(`Sparse arrays are not supported at ${path}.`);
      assertJsonValue(value[index], `${path}[${index}]`, seen);
    }
  } else {
    for (const [key, item] of Object.entries(value)) {
      assertJsonValue(item, `${path}.${key}`, seen);
    }
  }
  seen.delete(value);
}

export function validateSetOptions(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      (Object.getPrototypeOf(options) !== Object.prototype && Object.getPrototypeOf(options) !== null)) {
    throw new TypeError('Set options must be a plain object.');
  }
  if (options.ttl !== undefined && (
    !Number.isFinite(options.ttl) ||
    options.ttl <= 0 ||
    !Number.isSafeInteger(Math.ceil(Date.now() + options.ttl))
  )) {
    throw new TypeError('TTL must be positive and produce a safe millisecond expiry timestamp.');
  }
  return options;
}

export function validatePlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
}
