import { NextResponse } from "next/server";
import { gunzipSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";
import { cellText, readPdfLines } from "../_lib/report-pdf";

export const runtime = "nodejs";
export const maxDuration = 60;

type XmlValue = string | number | XmlObject | XmlValue[] | null | undefined;
type XmlObject = { [key: string]: XmlValue };

const ALLOWED_CODES = new Set([
  "1010", "1012", "1014", "1019", "1020", "1025",
  "4500", "4501", "5001", "5003", "5005", "5008", "5009", "5086", "1022"
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === "G_FIRST" || name === "G_TRX_CHAR_DATE",
});


async function readXmlText(file: File, compressed: boolean): Promise<string> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const xml = compressed ? gunzipSync(bytes) : bytes;
  if (xml.byteLength > 20 * 1024 * 1024) {
    throw new Error("حجم ملف XML بعد فك الضغط يجب ألا يتجاوز 20 ميجابايت.");
  }
  return xml.toString("utf8");
}

function textValue(value: XmlValue): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (Array.isArray(value)) return value.length ? textValue(value[0]) : "";
  const object = value as XmlObject;
  return object["#text"] == null ? "" : textValue(object["#text"]);
}

function descendants(node: XmlValue, key: string): XmlValue[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((item) => descendants(item, key));
  const found: XmlValue[] = [];
  for (const [name, value] of Object.entries(node as XmlObject)) {
    if (name === key) {
      if (Array.isArray(value)) found.push(...value);
      else if (value != null) found.push(value);
    } else {
      found.push(...descendants(value, key));
    }
  }
  return found;
}

function findTransactionGroups(node: XmlValue, groups: { code: string; description: string; records: XmlValue[] }[] = []) {
  if (node == null || typeof node !== "object") return groups;
  if (Array.isArray(node)) {
    for (const item of node) findTransactionGroups(item, groups);
    return groups;
  }

  const record = node as XmlObject;
  if (record.FIRST !== undefined && record.LIST_SECOND !== undefined) {
    const label = textValue(record.FIRST);
    const match = label.match(/^\s*(\d{4})\s*(.*)$/);
    if (match && ALLOWED_CODES.has(match[1])) {
      groups.push({
        code: match[1],
        description: match[2].trim(),
        records: descendants(record.LIST_SECOND, "G_TRX_CHAR_DATE"),
      });
    }
  }

  for (const value of Object.values(record)) findTransactionGroups(value, groups);
  return groups;
}

async function extractJournalPdf(file: File) {
  const pages = await readPdfLines(file);
  const rows: { code: string; description: string; room: string; guestName: string; debit: string; credit: string; date: string; time: string }[] = [];

  for (const lines of pages) {
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const code = cellText(line, 230, 285).match(/^\s*(\d{4})\s*$/)?.[1] || "";
      if (!ALLOWED_CODES.has(code)) continue;

      const guestName = cellText(line, 110, 240);
      const description = cellText(line, 280, 490);
      const debit = cellText(line, 580, 680).replace(/,/g, "");
      const credit = cellText(line, 680, 700).replace(/,/g, "");
      const date = cellText(line, 0, 40);
      const time = cellText(line, 40, 78);
      // The actual Room No. is in its own column on the transaction row.
      // The following line under the guest name is P.Room (e.g. [NA P.Room]),
      // which is a different field and must never be used as the room number.
      const room = cellText(line, 70, 110).match(/^\s*(\d{3,4})\s*$/)?.[1] || "";

      if (!guestName && !Number(debit) && !Number(credit)) continue;
      rows.push({
        code,
        description,
        room,
        guestName,
        debit: debit || "0",
        credit: credit || "0",
        date,
        time,
      });
    }
  }
  return rows;
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "من فضلك ارفع تقرير Journal by Cashier and Transaction Code بصيغة XML أو PDF." }, { status: 400 });
    }
    const compressed = form.get("compression") === "gzip";
    const isPdf = file.name.toLowerCase().endsWith(".pdf");
    const isXml = file.name.toLowerCase().endsWith(".xml");
    if (!isPdf && !isXml) {
      return NextResponse.json({ error: "الملف يجب أن يكون بصيغة XML أو PDF." }, { status: 400 });
    }
    if (file.size > 20 * 1024 * 1024) {
      return NextResponse.json({ error: "حجم الملف يجب ألا يتجاوز 20 ميجابايت." }, { status: 413 });
    }

    let rows: { code: string; description: string; room: string; guestName: string; debit: string; credit: string; date: string; time: string }[];
    if (isPdf) {
      try {
        rows = await extractJournalPdf(file);
      } catch {
        return NextResponse.json({ error: "تعذر قراءة ملف PDF. تأكد أن التقرير يحتوي على نص قابل للاستخراج وليس صورة ممسوحة ضوئيًا." }, { status: 400 });
      }
    } else {
      let root: XmlValue;
      try {
        root = parser.parse(await readXmlText(file, compressed));
      } catch {
        return NextResponse.json({ error: "تعذر قراءة ملف XML. تأكد أن التقرير سليم." }, { status: 400 });
      }

      const groups = findTransactionGroups(root);
      rows = groups.flatMap((group) => group.records.map((item) => {
        const row = item && typeof item === "object" && !Array.isArray(item) ? item as XmlObject : {};
        return {
          code: group.code,
          description: textValue(row.TRX_DESC) || group.description,
          room: textValue(row.ROOM),
          guestName: textValue(row.GUEST_FULL_NAME),
          debit: textValue(row.CASHIER_DEBIT) || "0",
          credit: textValue(row.CASHIER_CREDIT) || "0",
          date: textValue(row.BUSINESS_FORMAT_DATE),
          time: textValue(row.BUSINESS_TIME),
        };
      })).filter((row) => /^\d+$/.test(row.room) && (row.guestName || Number(row.debit) !== 0 || Number(row.credit) !== 0));

      if (!groups.length) {
        return NextResponse.json({ error: "لم يتم العثور على أي كود من الأكواد المحددة داخل التقرير." }, { status: 404 });
      }
    }

    if (!rows.length) {
      return NextResponse.json({ error: "لم يتم العثور على حركات مطابقة للأكواد المحددة داخل التقرير." }, { status: 404 });
    }

    const summary = [...new Set(rows.map((row) => row.code))].sort().map((code) => ({
      code,
      description: rows.find((row) => row.code === code)?.description || "",
      count: rows.filter((row) => row.code === code).length,
    }));

    return NextResponse.json({
      rows,
      summary,
      count: rows.length,
      codesFound: summary.length,
      allowedCodes: [...ALLOWED_CODES],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "حدث خطأ أثناء استخراج بيانات التقرير.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
