"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { apiPost, Id } from "@/lib/api";
import { lines } from "@/lib/format";

export type FormState = { error: string | null; done: number };
export type VendorState = FormState & { secret: string | null };

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");

export async function createSet(prev: FormState, form: FormData): Promise<FormState> {
  const res = await apiPost("/v1/eval-sets", { name: str(form.get("name")), practiceArea: str(form.get("practiceArea")) });
  if (!res.ok) return { ...prev, error: res.error };
  revalidatePath("/");
  return { error: null, done: prev.done + 1 };
}

/** The Q&A builder: one question with the firm's reference answer, key points and required authorities. */
export async function addItem(prev: FormState, form: FormData): Promise<FormState> {
  const setId = Id.safeParse(form.get("setId"));
  if (!setId.success) return { ...prev, error: "The form sent invalid data" };
  const item = {
    question: str(form.get("question")),
    context: str(form.get("context")),
    goldAnswer: str(form.get("goldAnswer")),
    keyPoints: lines(form.get("keyPoints")),
    citations: lines(form.get("citations")),
    tags: lines(form.get("tags")),
  };
  const res = await apiPost(`/v1/eval-sets/${setId.data}/items`, { items: [item] });
  if (!res.ok) return { ...prev, error: res.error };
  if (z.object({ full: z.boolean() }).parse(res.data).full) return { ...prev, error: "This eval set is full" };
  revalidatePath(`/sets/${setId.data}`);
  return { error: null, done: prev.done + 1 };
}

/** A vendor's signing secret is returned once; it is shown on the form and never stored by the web app. */
export async function createVendor(prev: VendorState, form: FormData): Promise<VendorState> {
  const url = str(form.get("url"));
  const res = await apiPost("/v1/vendors", { name: str(form.get("name")), ...(url ? { url } : {}) });
  if (!res.ok) return { ...prev, error: res.error, secret: null };
  revalidatePath("/vendors");
  const { signingSecret } = z.object({ signingSecret: z.string().nullable() }).parse(res.data);
  return { error: null, done: prev.done + 1, secret: signingSecret };
}

const RunForm = z.object({ setId: Id, vendorId: Id, label: z.string().max(200) });
const Answers = z.array(z.object({ itemId: z.number(), answer: z.string(), citations: z.array(z.string()).optional() }));

/** Starts a run. For a vendor without an API, the firm pastes the answers it collected as JSON. */
export async function startRun(prev: FormState, form: FormData): Promise<FormState> {
  const parsed = RunForm.safeParse({ setId: form.get("setId"), vendorId: form.get("vendorId"), label: str(form.get("label")) });
  if (!parsed.success) return { ...prev, error: "Pick a vendor" };
  const raw = str(form.get("answers"));
  let answers: z.infer<typeof Answers> | undefined;
  if (raw) {
    try {
      answers = Answers.parse(JSON.parse(raw));
    } catch {
      return { ...prev, error: 'Answers must be a JSON list like [{"itemId": 1, "answer": "...", "citations": []}]' };
    }
  }
  const res = await apiPost("/v1/runs", { ...parsed.data, ...(answers ? { answers } : {}) });
  if (!res.ok) return { ...prev, error: res.error };
  redirect(`/runs/${z.object({ id: z.number() }).parse(res.data).id}`);
}

const ReviewForm = z.object({
  runItemId: Id,
  verdict: z.enum(["correct", "partial", "incorrect"]),
  note: z.string(),
  by: z.string(),
  back: z.string(),
});

/** A reviewer's verdict overrides the judge's. Errors come back on the page as ?error= so this works without JavaScript. */
export async function review(form: FormData): Promise<void> {
  const parsed = ReviewForm.safeParse({
    runItemId: form.get("runItemId"),
    verdict: form.get("verdict"),
    note: str(form.get("note")),
    by: str(form.get("by")),
    back: str(form.get("back")),
  });
  // Only redirect back to our own pages.
  const back = parsed.success && /^\/[a-z0-9/?=&-]*$/i.test(parsed.data.back) ? parsed.data.back : "/review";
  const sep = back.includes("?") ? "&" : "?";
  if (!parsed.success) redirect(`${back}${sep}error=${encodeURIComponent("Pick a verdict and enter your name")}`);
  const { runItemId, verdict, note, by } = parsed.data;
  const res = await apiPost(`/v1/run-items/${runItemId}/review`, { verdict, note, by });
  if (!res.ok) redirect(`${back}${sep}error=${encodeURIComponent(res.error)}`);
  revalidatePath("/review");
  revalidatePath("/runs/[id]", "page");
  redirect(back);
}
