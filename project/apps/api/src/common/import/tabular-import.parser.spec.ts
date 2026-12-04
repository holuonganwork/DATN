import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseTabularImportInput,
} from "./tabular-import.parser";

describe("tabular-import.parser (unit)", () => {
  it("parses UTF-8 BOM CSV with quoted commas and escaped quotes", () => {
    const csv =
      '\uFEFFsubjectRef,displayName,cohort,result\r\nHV-001,"Nguyễn, ""Văn"" An",K15,"9.0 / 10, Xuất sắc"\r\n';
    const parsed = parseTabularImportInput(csv, "text/csv");

    expect(parsed.sourceFormat).toBe("csv");
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toEqual({
      rowNumber: 2,
      raw: {
        subjectref: "HV-001",
        displayname: 'Nguyễn, "Văn" An',
        cohort: "K15",
        result: "9.0 / 10, Xuất sắc",
      },
    });
  });

  it("parses JSON { rows } payloads and enforces 2,000-row and 5 MB limits", () => {
    const ok = parseTabularImportInput({
      rows: [{ subjectRef: "HV-1", displayName: "Trần Bình" }],
    });
    expect(ok.sourceFormat).toBe("json");
    expect(ok.rows).toHaveLength(1);

    const tooManyRows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, idx) => ({
      subjectRef: `HV-${idx}`,
      displayName: "A",
    }));
    expect(() => parseTabularImportInput({ rows: tooManyRows })).toThrow(/2000/);

    const oversizedCsv = `subjectRef,displayName\nHV-1,${"A".repeat(MAX_IMPORT_BYTES + 100)}`;
    expect(() => parseTabularImportInput(oversizedCsv, "text/csv")).toThrow(/5 MB/);
  });

  it("rejects empty datasets and malformed CSV quotes", () => {
    expect(() => parseTabularImportInput({ rows: [] })).toThrow();
    expect(() =>
      parseTabularImportInput('subjectRef,displayName\n"unclosed', "text/csv"),
    ).toThrow();
  });
});
