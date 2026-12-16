// One persistent Rust WebRCON WebSocket shared by every command.
// Shockbyte closes the socket (code 1006) when a new connection is opened for
// each command, so commands are multiplexed over a single connection using a
// unique Identifier per command, and the connection is re-established
// automatically after it drops.
export function createWebRconClient({
  getUrl,
  getWebSocket = () => globalThis.WebSocket,
  reconnectBaseMs = 3000,
  reconnectMaxMs = 30000,
  firstIdentifier = 1000 + Math.floor(Math.random() * 1_000_000),
} = {}) {
  let socket = null;
  let socketImpl = null;
  let isOpen = false;
  let opening = null;
  let kept = false; // keep the connection alive after the first use
  let retryTimer = null;
  let retries = 0;
  let nextIdentifier = firstIdentifier;
  const pending = new Map();
  const listeners = new Set();

  const notify = (event) => { for (const listener of listeners) { try { listener(event); } catch { /* listener errors must not break RCON */ } } };

  function failAll(error) {
    for (const [id, entry] of pending) { clearTimeout(entry.timer); pending.delete(id); entry.reject(error); }
  }

  function scheduleReconnect() {
    if (!kept || retryTimer) return;
    const delay = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** Math.min(retries, 4));
    retries += 1;
    retryTimer = setTimeout(() => { retryTimer = null; connect().catch(() => {}); }, delay);
    retryTimer.unref?.();
  }

  function connect() {
    const Impl = getWebSocket();
    if (socket && socketImpl !== Impl) {
      const old = socket; socket = null; isOpen = false; opening = null;
      try { old.close(); } catch { /* already closed */ }
    }
    if (isOpen && socket) return Promise.resolve(socket);
    if (opening) return opening;
    const url = getUrl?.();
    if (!url || typeof Impl !== "function") return Promise.reject(new Error("RCON is not configured"));
    opening = new Promise((resolve, reject) => {
      let current;
      try { current = new Impl(url); } catch { opening = null; reject(new Error("RCON connection failed")); return; }
      socket = current; socketImpl = Impl;
      current.addEventListener("open", () => {
        if (socket !== current) return;
        isOpen = true; opening = null; retries = 0;
        notify({ type: "open" });
        resolve(current);
      }, { once: true });
      current.addEventListener("message", (event) => {
        let payload;
        try { payload = JSON.parse(String(event.data)); } catch { return; }
        const entry = pending.get(payload?.Identifier);
        if (entry) {
          clearTimeout(entry.timer); pending.delete(payload.Identifier);
          entry.resolve(String(payload.Message ?? ""));
        } else {
          notify({ type: "message", payload });
        }
      });
      current.addEventListener("error", () => {
        if (socket !== current) return;
        notify({ type: "error" });
      });
      current.addEventListener("close", () => {
        if (socket !== current) return;
        socket = null; isOpen = false;
        const wasOpening = opening; opening = null;
        const error = new Error("RCON connection closed before a response");
        failAll(error);
        if (wasOpening) reject(error);
        notify({ type: "close" });
        scheduleReconnect();
      });
    });
    return opening;
  }

  async function send(command, timeoutMs = 5000) {
    kept = true;
    let timer;
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("RCON command timed out")), timeoutMs); });
    const identifier = nextIdentifier++;
    try {
      return await Promise.race([
        deadline,
        (async () => {
          const open = await connect();
          if (open !== socket || !isOpen) throw new Error("RCON connection closed before a response");
          return await new Promise((resolve, reject) => {
            pending.set(identifier, { resolve, reject, timer: null });
            try { open.send(JSON.stringify({ Identifier: identifier, Message: command, Name: "WebRcon" })); }
            catch { pending.delete(identifier); reject(new Error("RCON connection failed")); }
          });
        })(),
      ]);
    } catch (error) {
      if (!isOpen && socket && error?.message === "RCON command timed out") { try { socket.close(); } catch { /* ignore */ } }
      throw error;
    } finally {
      clearTimeout(timer);
      pending.delete(identifier);
    }
  }

  return {
    send,
    start() { kept = true; return connect().catch(() => scheduleReconnect()); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    get connected() { return isOpen; },
    close() {
      kept = false; clearTimeout(retryTimer); retryTimer = null;
      const current = socket; socket = null; isOpen = false; opening = null;
      failAll(new Error("RCON client closed"));
      try { current?.close(); } catch { /* ignore */ }
    },
  };
}
