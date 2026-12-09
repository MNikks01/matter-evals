import { describe, expect, it } from "vitest";
import { lines, ms, pct } from "@/lib/format";
import { verdictTone } from "@/app/ui";

describe("format helpers", () => {
  it("formats rates and latency", () => {
    expect(pct(null)).toBe("—");
    expect(pct(0.666)).toBe("67%");
    expect(ms(null)).toBe("—");
    expect(ms(420)).toBe("420 ms");
    expect(ms(12_340)).toBe("12.3 s");
  });

  it("splits builder fields into one entry per line, dropping blanks", () => {
    expect(lines("  void under s. 27 \n\n reasonable or not \n")).toEqual(["void under s. 27", "reasonable or not"]);
    expect(lines(null)).toEqual([]);
  });

  it("colours verdicts", () => {
    expect(verdictTone("correct")).toBe("good");
    expect(verdictTone("partial")).toBe("warn");
    expect(verdictTone("error")).toBe("bad");
    expect(verdictTone(null)).toBe("neutral");
  });
});
