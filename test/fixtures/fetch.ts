import { appendFileSync } from "node:fs";

type Reply = { json: unknown; status?: number } | { text: string; status: number } | { timeout: true };

const replies: Reply[] = JSON.parse(process.env.TEST_REPLIES ?? "[]");
const requestLog = process.env.TEST_REQUEST_LOG;
if (!requestLog) throw new Error("Missing test request log.");

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  let body: unknown;
  if (init?.body instanceof FormData) {
    const form = await request.formData();
    const files = [];
    for (const [field, file] of form) {
      if (field === "payload_json") continue;
      if (!(file instanceof File)) throw new Error(`Expected a file in ${field}.`);
      files.push({ field, name: file.name, type: file.type, bytes: Array.from(new Uint8Array(await file.arrayBuffer())) });
    }
    body = {
      payload: JSON.parse(String(form.get("payload_json"))),
      files,
    };
  } else if (request.body) {
    body = await request.json();
  }
  appendFileSync(requestLog, JSON.stringify({
    url: request.url,
    method: request.method,
    authorization: request.headers.get("authorization"),
    userAgent: request.headers.get("user-agent"),
    contentType: request.headers.get("content-type"),
    body,
  }) + "\n");

  const reply = replies.shift();
  if (!reply) throw new Error("Unexpected fetch.");
  if ("timeout" in reply) throw new DOMException("The operation timed out.", "TimeoutError");
  if ("text" in reply) return new Response(reply.text, { status: reply.status, statusText: "Service Unavailable" });
  return Response.json(reply.json, { status: reply.status });
};
