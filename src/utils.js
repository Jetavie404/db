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

  const isArray = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (isArray ? prototype !== Array.prototype :
      prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`Value at ${path} must be a plain object or array.`);
  }

  seen.add(value);
  try {
    for (const key of Reflect.ownKeys(value)) {
      if (isArray && key === 'length') continue;
      if (typeof key !== 'string') {
        throw new TypeError(`Symbol properties are not supported at ${path}.`);
      }

      if (isArray) {
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
          throw new TypeError(`Non-index array properties are not supported at ${path}.`);
        }
      }

      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw new TypeError(`Value at ${path} must contain only enumerable data properties; accessors are not supported.`);
      }
    }

    if (isArray) {
      for (let index = 0; index < value.length; index++) {
        if (!Object.hasOwn(value, index)) throw new TypeError(`Sparse arrays are not supported at ${path}.`);
        assertJsonValue(value[index], `${path}[${index}]`, seen);
      }
    } else {
      for (const key of Object.keys(value)) {
        assertJsonValue(value[key], `${path}.${key}`, seen);
      }
    }
  } finally {
    seen.delete(value);
  }
}

export function validateSetOptions(options = {}) {
  validatePlainObject(options, 'Set options');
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

  // Inspect descriptors before reading properties so validation never invokes
  // getters or silently ignores symbols and non-enumerable fields.
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') {
      throw new TypeError(`${label} must not contain symbol properties.`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} must contain only enumerable data properties; accessors are not supported.`);
    }
  }
}
