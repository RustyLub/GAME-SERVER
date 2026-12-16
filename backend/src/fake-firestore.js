// Small in-memory Firestore used by tests. It supports only what the admin routes need.
export class Timestamp {
  constructor(ms) { this.ms = ms; }
  static now() { return new Timestamp(Date.now()); }
  static fromMillis(ms) { return new Timestamp(ms); }
  toMillis() { return this.ms; }
  toDate() { return new Date(this.ms); }
}
export const FieldValue = {
  serverTimestamp: () => ({ __op: "now" }),
  increment: (amount) => ({ __op: "inc", amount }),
};

const resolve = (current, incoming, merge) => {
  const base = merge ? { ...(current || {}) } : {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value?.__op === "now") base[key] = Timestamp.now();
    else if (value?.__op === "inc") base[key] = Number(base[key] || 0) + value.amount;
    else base[key] = value;
  }
  return base;
};

const compare = (a, b) => (a?.toMillis ? a.toMillis() : a) - (b?.toMillis ? b.toMillis() : b) || String(a).localeCompare(String(b));

export function createFakeDb() {
  const store = new Map();
  const snapshotOf = (path) => {
    const data = store.get(path);
    const id = path.split("/").pop();
    return { id, exists: data !== undefined, data: () => data === undefined ? undefined : { ...data }, ref: refOf(path) };
  };
  function refOf(path) {
    const parts = path.split("/");
    return {
      id: parts[parts.length - 1], path,
      get: async () => snapshotOf(path),
      set: async (data, options) => { store.set(path, resolve(store.get(path), data, options?.merge)); },
      update: async (data) => {
        if (!store.has(path)) throw Object.assign(new Error("NOT_FOUND"), { code: 5 });
        store.set(path, resolve(store.get(path), data, true));
      },
      create: async (data) => {
        if (store.has(path)) throw Object.assign(new Error("ALREADY_EXISTS"), { code: 6 });
        store.set(path, resolve(null, data, false));
      },
      delete: async () => { store.delete(path); },
      collection: (name) => collectionOf(path + "/" + name),
    };
  }
  function collectionOf(path, state = { filters: [], order: null, limit: null, startAt: null, endAt: null, startAfter: null }) {
    const run = () => {
      let rows = [...store.keys()].filter((key) => key.startsWith(path + "/") && key.split("/").length === path.split("/").length + 1).map(snapshotOf);
      for (const [field, op, value] of state.filters) {
        rows = rows.filter((row) => {
          const actual = row.data()[field];
          if (op === "==") return actual === value;
          if (actual === undefined) return false;
          if (op === ">") return compare(actual, value) > 0;
          if (op === ">=") return compare(actual, value) >= 0;
          if (op === "<") return compare(actual, value) < 0;
          if (op === "in") return value.includes(actual);
          throw new Error("unsupported op " + op);
        });
      }
      if (state.order) {
        const { field, dir } = state.order;
        rows = rows.filter((row) => row.data()[field] !== undefined).sort((a, b) => compare(a.data()[field], b.data()[field]) * (dir === "desc" ? -1 : 1));
        if (state.startAt !== null) rows = rows.filter((row) => String(row.data()[field]) >= state.startAt);
        if (state.endAt !== null) rows = rows.filter((row) => String(row.data()[field]) <= state.endAt);
        if (state.startAfter !== null) rows = rows.filter((row) => compare(row.data()[field], state.startAfter) * (dir === "desc" ? -1 : 1) > 0);
      }
      return state.limit ? rows.slice(0, state.limit) : rows;
    };
    const next = (patch) => collectionOf(path, { ...state, ...patch });
    return {
      doc: (id) => refOf(path + "/" + id),
      add: async (data) => { const id = "auto" + Math.random().toString(36).slice(2, 10); store.set(path + "/" + id, resolve(null, data, false)); return refOf(path + "/" + id); },
      where: (field, op, value) => next({ filters: [...state.filters, [field, op, value]] }),
      orderBy: (field, dir = "asc") => next({ order: { field, dir } }),
      limit: (count) => next({ limit: count }),
      startAt: (value) => next({ startAt: String(value) }),
      endAt: (value) => next({ endAt: String(value) }),
      startAfter: (value) => next({ startAfter: value }),
      count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
      get: async () => { const docs = run(); return { docs, size: docs.length, empty: !docs.length }; },
      __isQuery: true,
    };
  }
  const db = {
    collection: (name) => collectionOf(name),
    getAll: async (...refs) => refs.map((ref) => snapshotOf(ref.path)),
    runTransaction: async (fn) => fn({
      get: async (target) => target.__isQuery ? target.get() : target.get(),
      set: (ref, data, options) => ref.set(data, options),
      update: (ref, data) => ref.update(data),
      create: (ref, data) => ref.create(data),
      delete: (ref) => ref.delete(),
      getAll: async (...refs) => refs.map((ref) => snapshotOf(ref.path)),
    }),
    __store: store,
  };
  return db;
}
