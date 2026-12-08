type BodyResult = Uint8Array | 400 | 408 | 413;

export async function readRequestBody(
  body: ReadableStream<Uint8Array> | null, limit: number, timeoutMs: number,
): Promise<BodyResult> {
  if (!body) return 400;
  const reader = body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function collect(): Promise<BodyResult> {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return bytes.subarray(0, size);
        if (size + value.length > limit) return 413;
        bytes.set(value, size);
        size += value.length;
      }
    } catch {
      return 400;
    }
  }

  try {
    return await Promise.race([
      collect(),
      new Promise<408>(resolve => { timer = setTimeout(() => resolve(408), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
