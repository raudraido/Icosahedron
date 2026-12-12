// Container healthcheck (the image's HEALTHCHECK). Healthy when the engine answers /healthz on
// PORT, or when the discovery responder (`node src/discovery.mjs`, the compose `discovery`
// service, which serves no HTTP) answers a health query on UDP DISCOVERY_PORT.
import dgram from "node:dgram";

const TIMEOUT = 3000;

async function engine() {
  const r = await fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/healthz`, { signal: AbortSignal.timeout(TIMEOUT) });
  return r.ok;
}

function discovery() {
  return new Promise((resolve) => {
    const s = dgram.createSocket("udp4");
    const done = (ok) => { clearTimeout(t); try { s.close(); } catch { /* closed */ } resolve(ok); };
    const t = setTimeout(() => done(false), TIMEOUT);
    s.on("message", (m) => done(m.toString() === "ok"));
    s.on("error", () => done(false));
    s.send("icosahedron health?", 7360, "127.0.0.1", (e) => e && done(false));
  });
}

const ok = await engine().catch(() => false) || await discovery();
process.exit(ok ? 0 : 1);
