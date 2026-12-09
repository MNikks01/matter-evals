// k6 run -e BASE_URL=http://localhost:3000 -e API_KEY=mev_... [-e VENDOR_URL=http://localhost:4000] load/k6.js
// Exercises the API itself: console reads (run report, items, review queue, comparison) and firms starting runs. With
// VENDOR_URL, runs call the mock vendor through the worker; without it, they score uploaded answers.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const JSON_AUTH = { headers: { authorization: `Bearer ${__ENV.API_KEY}`, "content-type": "application/json" } };
const ITEMS = 20;

export const options = {
  scenarios: {
    readers: {
      executor: "ramping-vus",
      exec: "read",
      stages: [
        { duration: "10s", target: 50 },
        { duration: "30s", target: 50 },
        { duration: "5s", target: 0 },
      ],
    },
    runs: { executor: "constant-arrival-rate", exec: "startRun", rate: 5, timeUnit: "1s", duration: "40s", preAllocatedVUs: 10 },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{scenario:readers}": ["p(95)<300"],
    "http_req_duration{scenario:runs}": ["p(95)<500"],
  },
};

const post = (path, body) => http.post(`${BASE}${path}`, JSON.stringify(body), JSON_AUTH);

export function setup() {
  const setId = post("/v1/eval-sets", { name: `k6-${Date.now()}` }).json("id");
  const items = Array.from({ length: ITEMS }, (_, i) => ({
    question: `What is the limitation period for breach of contract, scenario ${i}?`,
    goldAnswer: "Three years from the breach.",
    keyPoints: ["three years"],
    citations: ["Limitation Act 1963 Article 55"],
    tags: [i % 2 ? "litigation" : "contracts"],
  }));
  post(`/v1/eval-sets/${setId}/items`, { items });
  const vendorId = post(
    "/v1/vendors",
    __ENV.VENDOR_URL ? { name: `k6-${Date.now()}`, url: __ENV.VENDOR_URL } : { name: `k6-${Date.now()}` },
  ).json("id");
  const itemIds = http
    .get(`${BASE}/v1/eval-sets/${setId}/items?limit=100`, JSON_AUTH)
    .json("items")
    .map((i) => i.id);
  const answers = __ENV.VENDOR_URL
    ? undefined
    : itemIds.map((itemId) => ({ itemId, answer: "Three years, under Article 55 of the Limitation Act 1963." }));
  const runId = post("/v1/runs", answers ? { setId, vendorId, answers } : { setId, vendorId }).json("id");
  return { setId, vendorId, answers, runId };
}

export function read(data) {
  const res = http.batch([
    ["GET", `${BASE}/v1/runs/${data.runId}`, null, JSON_AUTH],
    ["GET", `${BASE}/v1/runs/${data.runId}/items`, null, JSON_AUTH],
    ["GET", `${BASE}/v1/reviews?limit=50`, null, JSON_AUTH],
    ["GET", `${BASE}/v1/eval-sets/${data.setId}/compare`, null, JSON_AUTH],
  ]);
  check(res[0], { "report 200": (r) => r.status === 200 });
  check(res[3], { "compare 200": (r) => r.status === 200 });
  sleep(0.5);
}

export function startRun(data) {
  // k6 turns a missing setup field into null, which the API rejects, so send answers only when there are some.
  const body = data.answers
    ? { setId: data.setId, vendorId: data.vendorId, answers: data.answers }
    : { setId: data.setId, vendorId: data.vendorId };
  check(post("/v1/runs", body), {
    "run 202": (r) => r.status === 202,
  });
}
