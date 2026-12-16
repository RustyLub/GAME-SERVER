export function createWebRconEventStream({
  host, port, password, protocol = "wss", WebSocketImpl = globalThis.WebSocket,
  now = Date.now, maxEvents = 250, client = null,
}) {
  const events = [];
  let socket = null;
  let retryTimer = null;
  let started = false;
  let stopped = false;

  function push(type, message) {
    const text = String(message || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
    if (!text) return;
    events.push({ id: String(now()) + "-" + String(events.length), type, message: text.slice(0, 4000), at: new Date(now()).toISOString() });
    if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
  }

  function connect() {
    if (stopped || !host || !Number.isInteger(port) || port < 1 || !password ||
        !["ws", "wss"].includes(protocol) || typeof WebSocketImpl !== "function") return;
    try {
      socket = new WebSocketImpl(protocol + "://" + host + ":" + port + "/" + encodeURIComponent(password));
      socket.addEventListener("open", () => push("connection", "WebRCON console connected"));
      socket.addEventListener("message", (event) => {
        try {
          const payload = JSON.parse(String(event.data));
          if (payload && typeof (payload.Message || payload.message) === "string") {
            push(String(payload.Type || "console").toLowerCase(), payload.Message || payload.message);
          }
        } catch {}
      });
      socket.addEventListener("error", () => push("connection", "WebRCON event stream error"));
      socket.addEventListener("close", () => {
        socket = null;
        if (!stopped && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; connect(); }, 5000);
      });
    } catch {
      socket = null;
      if (!stopped && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; connect(); }, 5000);
    }
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      if (client) {
        // Share the persistent command connection instead of opening another one.
        client.subscribe((event) => {
          if (event.type === "open") push("connection", "WebRCON console connected");
          else if (event.type === "error") push("connection", "WebRCON event stream error");
          else if (event.type === "message" && typeof (event.payload?.Message || event.payload?.message) === "string") {
            push(String(event.payload.Type || "console").toLowerCase(), event.payload.Message || event.payload.message);
          }
        });
        client.start();
        return;
      }
      connect();
    },
    list(after = 0) {
      const cursor = Number(after) || 0;
      return events.filter((event) => Date.parse(event.at) > cursor).slice(-maxEvents);
    },
    close() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      try { socket?.close(); } catch {}
      socket = null;
    },
  };
}
