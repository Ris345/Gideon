import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractPdf, pdfFromTab, readPdf } from "../backend/src/tools/pdf.ts";
import { chooseStrategy } from "../backend/src/strategy.ts";

test("PDF tabs are recognised, ordinary pages are not", () => {
  assert.equal(pdfFromTab({ url: "file:///Users/x/My%20Lease.pdf", title: "My Lease.pdf" })?.source, "/Users/x/My Lease.pdf");
  assert.ok(pdfFromTab({ url: "https://arxiv.org/pdf/1706.03762", title: "Attention" }));
  assert.ok(pdfFromTab({ url: "https://a.com/b.pdf?x=1", title: "" }));
  assert.equal(pdfFromTab({ url: "https://a.com/how-to-pdf", title: "PDF tips" }), null);
  assert.equal(pdfFromTab({ url: "chrome://settings", title: "Settings" }), null);
});
test("unopened links and files outside home are refused", async () => {
  assert.match(await readPdf({ source: "https://example.com/a.pdf" }), /only PDFs open/);
  assert.match(await readPdf({ source: "/etc/passwd" }), /error/);
});
test("analysing documents is planned first", () => {
  assert.equal(chooseStrategy("Hey Gideon analyze the two PDF files that I have open").method, "plan");
});
test("every page is read, in parts when long", { skip: process.platform !== "darwin" }, async () => {
  const page = (n: number, c: number) => `${n} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents ${c} 0 R/Resources<</Font<</F1 7 0 R>>>>>>endobj\n`;
  const body = (n: number, t: string) => { const s = `BT /F1 18 Tf 20 100 Td (${t}) Tj ET`; return `${n} 0 obj<</Length ${s.length}>>stream\n${s}\nendstream endobj\n`; };
  const file = join(mkdtempSync(join(tmpdir(), "pdf-")), "t.pdf");
  writeFileSync(file, `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n${page(3, 5)}${page(4, 6)}${body(5, "Rent is 1200")}${body(6, "Deposit is 900")}7 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n`);
  const all = await extractPdf(file);
  assert.match(all.text, /Rent is 1200[^]*Deposit is 900/);
  assert.equal(all.nextPage, null);
  const part = await extractPdf(file, 1, 15);
  assert.equal(part.nextPage, 2);
  assert.match((await extractPdf(file, 2, 15)).text, /Deposit/);
});
