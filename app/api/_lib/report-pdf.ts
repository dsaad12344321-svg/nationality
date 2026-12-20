export type PdfCell = { x: number; text: string };
export type PdfLine = { top: number; cells: PdfCell[] };

export async function readPdfLines(file: File): Promise<PdfLine[][]> {
  // PDF.js v5 expects browser canvas globals in some Node.js environments.
  // Provide them from the native Node canvas package before importing PDF.js.
  const canvas = await import("@napi-rs/canvas");
  Object.assign(globalThis, {
    DOMMatrix: canvas.DOMMatrix,
    ImageData: canvas.ImageData,
    Path2D: canvas.Path2D,
  });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false }).promise;
  const pages: PdfLine[][] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines: PdfLine[] = [];

    for (const item of content.items) {
      if (!("str" in item) || !("transform" in item)) continue;
      const text = String((item as { str: string }).str || "").trim();
      if (!text) continue;
      const transform = (item as { transform: number[] }).transform;
      const x = transform[4];
      const top = page.view[3] - transform[5];
      let line = lines.find((candidate) => Math.abs(candidate.top - top) <= 2);
      if (!line) {
        line = { top, cells: [] };
        lines.push(line);
      }
      line.cells.push({ x, text });
    }

    for (const line of lines) line.cells.sort((a, b) => a.x - b.x);
    lines.sort((a, b) => a.top - b.top);
    pages.push(lines);
    page.cleanup();
  }

  await pdf.destroy();
  return pages;
}

export function cellText(line: PdfLine, minX: number, maxX: number): string {
  return line.cells.filter((cell) => cell.x >= minX && cell.x < maxX).map((cell) => cell.text).join(" ").trim();
}

export function lineText(line: PdfLine): string {
  return line.cells.map((cell) => cell.text).join(" ").trim();
}
