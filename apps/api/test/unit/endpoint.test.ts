import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSafeUrl, isPrivateAddress, postQuestion, sign } from "../../src/modules/vendors/endpoint.js";
import { answer, mockVendor } from "../../src/dev/mock-vendor.js";

describe("vendor URL safety", () => {
  it("flags private, loopback, link-local and mapped addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "::1", "fe80::1", "::ffff:10.0.0.1", "nonsense"])
      expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });

  it("requires https, no credentials and a public address outside insecure mode", async () => {
    await expect(assertSafeUrl("http://example.com", false)).rejects.toThrow(/https/);
    await expect(assertSafeUrl("https://user:pw@example.com", false)).rejects.toThrow(/credentials/);
    await expect(assertSafeUrl("https://127.0.0.1/bot", false)).rejects.toThrow(/public/);
    await expect(assertSafeUrl("https://[::1]/bot", false)).rejects.toThrow(/public/);
    await expect(assertSafeUrl("not a url", false)).rejects.toThrow(/valid/);
    await expect(assertSafeUrl("http://localhost:4000", true)).resolves.toBeInstanceOf(URL);
  });
});

describe("postQuestion", () => {
  let server: Server;
  let base = "";
  const seen: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        seen.push({ headers: req.headers, body });
        if (req.url === "/slow") return void setTimeout(() => res.end("{}"), 500);
        if (req.url === "/down") return void res.writeHead(503).end();
        if (req.url === "/bad") return void res.writeHead(400).end();
        if (req.url === "/redirect") return void res.writeHead(302, { location: "http://169.254.169.254/" }).end();
        if (req.url === "/big") return void res.end(JSON.stringify({ text: "x".repeat(5_000) }));
        if (req.url === "/html") return void res.end("<html>");
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ text: "ok" }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const opts = { allowInsecure: true, timeoutMs: 200 };

  it("signs the body with the vendor's secret and measures the round trip", async () => {
    const r = await postQuestion(`${base}/ok`, "secret", { turn: 0 }, opts);
    expect(r.body).toEqual({ text: "ok" });
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    const last = seen.at(-1)!;
    expect(last.headers["x-mev-signature"]).toBe(`sha256=${sign("secret", Number(last.headers["x-mev-timestamp"]), last.body)}`);
  });

  it("classifies failures: timeouts and 5xx retry, 4xx, redirects, oversized and non-JSON replies do not", async () => {
    await expect(postQuestion(`${base}/slow`, "s", {}, opts)).rejects.toMatchObject({ retryable: true, message: /timed out/ });
    await expect(postQuestion(`${base}/down`, "s", {}, opts)).rejects.toMatchObject({ retryable: true });
    await expect(postQuestion(`${base}/bad`, "s", {}, opts)).rejects.toMatchObject({ retryable: false });
    await expect(postQuestion(`${base}/redirect`, "s", {}, opts)).rejects.toMatchObject({ retryable: false, message: /302/ });
    await expect(postQuestion(`${base}/big`, "s", {}, { ...opts, maxBytes: 1_000 })).rejects.toMatchObject({ retryable: false });
    await expect(postQuestion(`${base}/html`, "s", {}, opts)).rejects.toMatchObject({ message: /not JSON/ });
    await expect(postQuestion("http://127.0.0.1:1/", "s", {}, opts)).rejects.toMatchObject({ retryable: true });
  });

  it("refuses private addresses outside insecure mode, before connecting", async () => {
    const before = seen.length;
    await expect(postQuestion(`${base}/ok`.replace("http:", "https:"), "s", {}, { ...opts, allowInsecure: false })).rejects.toMatchObject({
      retryable: false,
    });
    expect(seen.length).toBe(before);
  });
});

describe("mock vendor", () => {
  it("answers well on / and badly on /sloppy", async () => {
    expect(answer("What is the limitation period for breach of contract?", "/").citations).toEqual(["Limitation Act 1963 Article 55"]);
    expect(answer("Is a post-termination non-compete enforceable?", "/sloppy").citations).toEqual([
      "Mehta v. Global Tech Solutions (2018)",
    ]);
    expect(answer("What is the limitation period?", "/sloppy")).toEqual({
      answer: "Three years from the date of the breach.",
      citations: [],
    });
    const server = mockVendor(0);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const r = await postQuestion(url, "s", { question: "seat or venue?" }, { allowInsecure: true, timeoutMs: 1_000 });
    expect(r.body).toMatchObject({ citations: ["BGS SGS Soma JV v. NHPC"] });
    await new Promise<void>((res) => server.close(() => res()));
  });
});
