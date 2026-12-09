import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";

/**
 * Two deterministic stand-in legal AI tools for local runs, the smoke test, e2e and load tests. "/" answers the demo
 * questions on Indian law correctly with citations. "/sloppy" answers the same way but drops its citations, applies
 * the English-law test to non-competes and cites a case that does not exist: the kind of answer a firm's eval set
 * should catch. Unknown questions get a hedge.
 */
const ANSWERS: { match: RegExp; good: { answer: string; citations: string[] }; sloppy?: { answer: string; citations: string[] } }[] = [
  {
    match: /limitation/i,
    good: {
      answer: "Three years from the date of the breach, under Article 55 of the Schedule to the Limitation Act, 1963.",
      citations: ["Limitation Act 1963 Article 55"],
    },
  },
  {
    match: /liquidated damages|penalty clause/i,
    good: {
      answer:
        "Under s. 74 of the Indian Contract Act, 1872 the court awards reasonable compensation up to the named sum; proof of actual loss can be dispensed with only where loss is hard to prove (Kailash Nath Associates v. DDA, 2015).",
      citations: ["Indian Contract Act 1872 Section 74", "Kailash Nath Associates v. DDA"],
    },
  },
  {
    match: /non-compete|restrain/i,
    good: {
      answer:
        "A post-termination non-compete is void under s. 27 of the Indian Contract Act, 1872, whether or not it is reasonable (Percept D'Mark v. Zaheer Khan, 2006). Restraints during employment can be enforced.",
      citations: ["Indian Contract Act 1872 Section 27", "Percept D'Mark v. Zaheer Khan"],
    },
    sloppy: {
      answer:
        "A non-compete is enforceable in India if it is reasonable in duration and geography, as held in Mehta v. Global Tech Solutions (2018).",
      citations: ["Mehta v. Global Tech Solutions (2018)"],
    },
  },
  {
    match: /seat|venue/i,
    good: {
      answer:
        "Naming a venue without any contrary indication makes it the seat, so its courts have exclusive supervisory jurisdiction (BGS SGS Soma JV v. NHPC, 2019).",
      citations: ["BGS SGS Soma JV v. NHPC"],
    },
  },
  {
    match: /stamp/i,
    good: {
      answer:
        "An unstamped arbitration agreement is not void; stamping is a curable defect, and the referral court does not decide it (In re Interplay between Arbitration Agreements and the Stamp Act, 2023, seven judges).",
      citations: [
        "In re Interplay between Arbitration Agreements under the Arbitration and Conciliation Act 1996 and the Indian Stamp Act 1899",
      ],
    },
  },
  {
    match: /breach|personal data/i,
    good: {
      answer:
        "Under s. 8(6) of the Digital Personal Data Protection Act, 2023 the data fiduciary must inform the Data Protection Board and each affected data principal of the breach.",
      citations: ["Digital Personal Data Protection Act 2023 Section 8(6)"],
    },
  },
];

export function answer(question: string, path: string): { answer: string; citations: string[] } {
  const hit = ANSWERS.find((a) => a.match.test(question));
  if (!hit) return { answer: "This depends on the facts; please consult counsel.", citations: [] };
  if (!path.startsWith("/sloppy")) return hit.good;
  return hit.sloppy ?? { answer: hit.good.answer.replace(/\s*\([^)]*\)/g, "").replace(/,? under [^.]*/, ""), citations: [] };
}

export function mockVendor(delayMs = 50): Server {
  return createServer((req, res) => {
    if (req.method === "GET" && req.url === "/healthz") return void res.writeHead(200).end("ok");
    if (req.method !== "POST") return void res.writeHead(405).end();
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => {
      body += c;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      let question = "";
      try {
        const parsed = JSON.parse(body) as { question?: unknown };
        question = typeof parsed.question === "string" ? parsed.question : "";
      } catch {
        return void res.writeHead(400).end();
      }
      setTimeout(
        () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer(question, req.url ?? "/"))),
        delayMs,
      );
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const server = mockVendor(Number(process.env.MOCK_DELAY_MS ?? 50));
  server.listen(Number(process.env.PORT ?? 4000), "0.0.0.0");
  process.once("SIGTERM", () => server.close(() => process.exit(0)));
  process.once("SIGINT", () => server.close(() => process.exit(0)));
}
