import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PricesFooter } from "@/components/prices/extras";
import { formatDayIL, formatPublished } from "@/components/prices/format";
import type { CompareResponse } from "@/lib/prices/types";

describe("price publication dates", () => {
  it("preserves Israel wall time from the service and converts offset timestamps", () => {
    expect(formatPublished("2026-10-01T00:15")).toBe("פרסום מחירים: 01.10.2026 00:15");
    expect(formatDayIL("2026-09-30T21:30:00Z")).toBe("01.10.2026");
    expect(formatDayIL(null)).toBeNull();
    expect(formatDayIL("2026-02-30T10:00")).toBeNull();
    expect(formatDayIL("garbage")).toBeNull();
  });
  it("does not present ingestion timestamps as publication dates", () => {
    const data = {chains:[{key:"x",name:"רשת",lastOk:"2026-10-02T04:00:00Z",lastRunFailed:true,onlineOnly:false}]} as CompareResponse;
    const {container} = render(<PricesFooter data={data}/>);
    expect(container.textContent).toContain("תאריך הפרסום מוצג לכל סניף");
    expect(container.textContent).toContain("העדכון האחרון נכשל");
    expect(container.textContent).not.toContain("02.10.2026");
    expect(container.textContent).toContain("המחירים עשויים להשתנות");
  });
});
