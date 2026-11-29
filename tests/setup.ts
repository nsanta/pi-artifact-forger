// happy-dom 21 exposes `localStorage` only through a prototype getter, and
// vitest's happy-dom environment copies own property names plus a fixed key
// list that does not include it — so `globalThis.localStorage` is undefined
// under `// @vitest-environment happy-dom`. Artifacts persist palette and mode
// in localStorage (the kit's print-mode test asserts that write-back), so give
// DOM tests the in-memory Storage a browser would provide. No-op in node-env
// tests and wherever a real Storage already exists.
interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  key(index: number): string | null;
  readonly length: number;
}

const g = globalThis as Record<string, unknown>;
if (typeof g.document !== "undefined" && typeof g.localStorage === "undefined") {
  const entries = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => (entries.has(key) ? entries.get(key)! : null),
    setItem: (key, value) => void entries.set(key, String(value)),
    removeItem: (key) => void entries.delete(key),
    clear: () => entries.clear(),
    key: (index) => [...entries.keys()][index] ?? null,
    get length() {
      return entries.size;
    },
  };
  Object.defineProperty(g, "localStorage", { value: storage, configurable: true, writable: true });
}
