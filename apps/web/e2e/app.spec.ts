import { expect, test, type APIRequestContext } from "@playwright/test";

// Must be the web app's own key (WEB_API_KEY): the console shows only that key's data.
const API = process.env.API_URL ?? "http://localhost:3000";
const KEY = process.env.E2E_API_KEY;
// As the worker reaches it: http://mock-vendor:4000 inside Compose.
const VENDOR = process.env.E2E_VENDOR_URL ?? "http://localhost:4000";
const stamp = Date.now();
let setId = 0;
let runId = 0;

async function waitDone(request: APIRequestContext, id: number, headers: Record<string, string>) {
  await expect
    .poll(async () => ((await (await request.get(`${API}/v1/runs/${id}`, { headers })).json()) as { status: string }).status, {
      timeout: 60_000,
    })
    .toBe("done");
}

// Seeds a set with two questions and runs the sloppy mock vendor on it.
test.beforeAll(async ({ request }) => {
  test.skip(!KEY, "E2E_API_KEY not set");
  const headers = { authorization: `Bearer ${KEY}` };
  const post = async (path: string, data: object) =>
    (await (await request.post(`${API}${path}`, { headers, data })).json()) as { id: number };
  setId = (await post("/v1/eval-sets", { name: `e2e-employment-${stamp}`, practiceArea: "Employment" })).id;
  await post(`/v1/eval-sets/${setId}/items`, {
    items: [
      {
        question: "Is a post-termination non-compete enforceable in India?",
        goldAnswer: "No: void under s. 27 of the Indian Contract Act 1872.",
        keyPoints: ["void under s. 27"],
        citations: ["Indian Contract Act 1872 Section 27"],
        tags: ["employment"],
      },
      {
        question: "What is the limitation period for breach of contract?",
        goldAnswer: "Three years from the breach.",
        citations: ["Limitation Act 1963 Article 55"],
      },
    ],
  });
  const vendor = await post("/v1/vendors", { name: `e2e-sloppy-${stamp}`, url: `${VENDOR}/sloppy` });
  runId = (await post("/v1/runs", { setId, vendorId: vendor.id, label: "e2e" })).id;
  await waitDone(request, runId, headers);
});

test("run report shows flagged answers, and a reviewer's verdict clears them from the queue", async ({ page }) => {
  await page.goto(`/runs/${runId}`);
  await expect(page.getByRole("heading", { name: new RegExp(`e2e-sloppy-${stamp}`) })).toBeVisible();
  await expect(page.getByText("Missing required authority").first()).toBeVisible();
  await expect(page.getByText("Reference answer").first()).toBeVisible();

  await page.goto("/review");
  const card = page.locator("article", { hasText: `run #${runId}` }).filter({ hasText: "non-compete" });
  await expect(card).toBeVisible();
  await card.getByLabel(/Verdict for answer/).selectOption("incorrect");
  await card.getByLabel(/Reviewer for answer/).fill("E2E Partner");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("article", { hasText: `run #${runId}` }).filter({ hasText: "non-compete" })).toHaveCount(0);

  await page.goto(`/runs/${runId}`);
  await expect(page.getByText("reviewed by E2E Partner")).toBeVisible();
});

test("builder adds a question to a new set, and the comparison lists the vendor", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Eval set name").fill(`e2e-built-${stamp}`);
  await page.getByRole("button", { name: "Create eval set" }).click();
  await page.getByRole("link", { name: `e2e-built-${stamp}` }).click();
  await page.getByLabel("Question", { exact: true }).fill("Does naming a venue make it the seat?");
  await page.getByLabel("Reference answer").fill("Yes, absent a contrary indication.");
  await page.getByLabel("Required authorities (one per line)").fill("BGS SGS Soma JV v. NHPC");
  await page.getByRole("button", { name: "Add question" }).click();
  await expect(page.getByRole("cell", { name: "Does naming a venue make it the seat?" })).toBeVisible();

  await page.goto(`/sets/${setId}/compare`);
  await expect(page.getByRole("link", { name: `e2e-sloppy-${stamp}` })).toBeVisible();
});
