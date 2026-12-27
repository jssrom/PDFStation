/**
 * Two functions that PDF.js counts on and that iPhones before iOS 17.4 and Chrome before 119 do not have.
 * The page and the worker of PDF.js both load this first. Everything else that is missing in older browsers
 * comes with the "legacy" build of PDF.js.
 */
interface Later {
  withResolvers?: <T>() => { readonly promise: Promise<T>; readonly resolve: (value: T | PromiseLike<T>) => void; readonly reject: (reason?: unknown) => void };
}
interface Resized {
  transferToFixedLength?: (this: ArrayBuffer, length?: number) => ArrayBuffer;
}

const later = Promise as unknown as Later;
later.withResolvers ??= <T>() => {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed; });
  return { promise, resolve, reject };
};

const resized = ArrayBuffer.prototype as unknown as Resized;
resized.transferToFixedLength ??= function (this: ArrayBuffer, length = this.byteLength) {
  const out = new ArrayBuffer(length);
  new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
  return out;
};

export {};
