import { readFileSync, writeFileSync } from "node:fs";

const [, , command, portArg, ...rest] = process.argv;

if (!command || !portArg) {
  console.error("Usage: node scripts/qa/cdp.mjs <list|eval|screenshot> <port> [urlSubstring] [expressionOrFile] [outPng]");
  process.exit(2);
}

const port = Number(portArg);

async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) throw new Error(`CDP list failed: HTTP ${response.status}`);
  return await response.json();
}

function pickTarget(targets, pattern) {
  const pages = targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!pattern) {
    if (pages.length === 0) throw new Error("No page targets found");
    return pages[0];
  }
  const found = pages.find((t) => `${t.url} ${t.title}`.toLowerCase().includes(pattern.toLowerCase()));
  if (!found) {
    throw new Error(`No page target matching "${pattern}". Found: ${pages.map((t) => `${t.title} ${t.url}`).join(" | ")}`);
  }
  return found;
}

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP websocket open timeout")), 8000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener("error", (event) => {
      clearTimeout(timer);
      reject(new Error(`CDP websocket error: ${String(event?.message ?? "unknown")}`));
    });
  });
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
      else resolve(message.result);
    }
  });
  return {
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP command timeout: ${method}`));
        }, 15000);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      try {
        ws.close();
      } catch {
        // ignore
      }
    },
  };
}

async function main() {
  if (command === "list") {
    const targets = await listTargets();
    console.log(
      JSON.stringify(
        targets.map((t) => ({ id: t.id, type: t.type, title: t.title, url: t.url, ws: Boolean(t.webSocketDebuggerUrl) })),
        null,
        2,
      ),
    );
    return;
  }

  if (command === "eval") {
    const pattern = rest[0];
    const expressionArg = rest[1];
    if (!expressionArg) throw new Error("eval requires an expression or @file");
    const expression = expressionArg.startsWith("@") ? readFileSync(expressionArg.slice(1), "utf8") : expressionArg;
    const targets = await listTargets();
    const target = pickTarget(targets, pattern);
    const client = await connect(target);
    try {
      const result = await client.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      });
      if (result.exceptionDetails) {
        const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
        console.error(`Evaluation exception: ${detail}`);
        process.exitCode = 1;
        return;
      }
      const value = result.result?.value;
      console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
    } finally {
      client.close();
    }
    return;
  }

  if (command === "screenshot") {
    const pattern = rest[0];
    const outPath = rest[1];
    if (!outPath) throw new Error("screenshot requires an output path");
    const targets = await listTargets();
    const target = pickTarget(targets, pattern);
    const client = await connect(target);
    try {
      const result = await client.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      writeFileSync(outPath, Buffer.from(result.data, "base64"));
      console.log(JSON.stringify({ saved: outPath, target: target.title, url: target.url }));
    } finally {
      client.close();
    }
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(String(error?.stack ?? error));
  process.exit(1);
});
