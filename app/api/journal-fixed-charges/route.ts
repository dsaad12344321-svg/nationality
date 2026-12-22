import { NextResponse } from "next/server";
import { gunzipSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";
import { cellText, lineText, readPdfLines } from "../_lib/report-pdf";

export const runtime = "nodejs";
export const maxDuration = 60;

type XmlValue = string | number | XmlObject | XmlValue[] | null | undefined;
type XmlObject = { [key: string]: XmlValue };

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === "G_RESERVATION" || name === "G_FIXED_CHARGES",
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

function collect(node: XmlValue, key: string): XmlObject[] {
  if (node == null || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((item) => collect(item, key));
  const object = node as XmlObject;
  const found: XmlObject[] = [];
  for (const [name, value] of Object.entries(object)) {
    if (name === key) {
      const items = Array.isArray(value) ? value : value == null ? [] : [value];
      found.push(...items.filter((item): item is XmlObject => !!item && typeof item === "object" && !Array.isArray(item)));
    } else {
      found.push(...collect(value, key));
    }
  }
  return found;
}

function extractFixedChargesPdf(pages: Awaited<ReturnType<typeof readPdfLines>>) {
  const rows: { room: string; guestName: string; code: string; description: string; price: string; quantity: string; frequency: string; beginDate: string; endDate: string }[] = [];

  for (const lines of pages) {
    for (const line of lines) {
      // Arrival detail rows and page totals can contain four-digit booking/source codes.
      // Only a line explicitly labelled Fixed Charges is a charge record.
      const fixedChargeMatch = lineText(line).match(/^\s*Fixed Charges:\s*(\d{4})\b/i);
      if (!fixedChargeMatch) continue;
      const code = fixedChargeMatch[1];

      const reservationLine = [...lines]
        .filter((candidate) => candidate.top < line.top && line.top - candidate.top <= 50)
        .filter((candidate) => /^\d{3,4}$/.test(cellText(candidate, 0, 32)) && Boolean(cellText(candidate, 40, 175)))
        .sort((a, b) => b.top - a.top)[0];
      if (!reservationLine) continue;

      const room = cellText(reservationLine, 0, 32);
      const guestName = cellText(reservationLine, 40, 175).replace(/^\*/, "").replace(/,(Mr\.|Mrs\.|Ms\.|Miss\.)$/i, "");
      rows.push({
        room,
        guestName,
        code,
        description: cellText(line, 165, 255),
        quantity: cellText(line, 250, 272),
        price: cellText(line, 272, 325).replace(/,/g, ""),
        frequency: cellText(line, 325, 380),
        beginDate: cellText(line, 380, 425),
        endDate: cellText(line, 425, 480),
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
      return NextResponse.json({ error: "من فضلك ارفع تقرير RES_DETAIL بصيغة XML أو PDF." }, { status: 400 });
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

    let rows: { room: string; guestName: string; code: string; description: string; price: string; quantity: string; frequency: string; beginDate: string; endDate: string }[];
    let reservationsScanned = 0;

    if (isPdf) {
      try {
        const pages = await readPdfLines(file);
        reservationsScanned = pages.reduce((count, lines) => count + lines.filter((line) =>
          Boolean(cellText(line, 40, 175)) && /^\d{2}-\d{2}-\d{2}$/.test(cellText(line, 290, 350))
        ).length, 0);
        rows = extractFixedChargesPdf(pages);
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

      const reservations = collect(root, "G_RESERVATION");
      if (!reservations.length) {
        return NextResponse.json({ error: "لم يتم العثور على سجلات الوصول G_RESERVATION. تأكد أنك رفعت تقرير RES_DETAIL." }, { status: 404 });
      }
      reservationsScanned = reservations.length;
      rows = reservations.flatMap((reservation) => {
        const room = textValue(reservation.ROOM_NO) || textValue(reservation.DISP_ROOM_NO);
        const guestName = textValue(reservation.FULL_NAME) || textValue(reservation.FULL_NAME_NO_SHR_IND);
        const charges = collect(reservation.LIST_G_FIXED_CHARGES, "G_FIXED_CHARGES");
        return charges.map((charge) => ({
          room,
          guestName: guestName.replace(/^\*/, "").replace(/,(Mr\.|Mrs\.|Ms\.|Miss\.)$/i, ""),
          code: textValue(charge.FC_TRX_CODE),
          description: textValue(charge.FC_DESCRIPTION),
          price: textValue(charge.FC_PRICE),
          quantity: textValue(charge.FC_QUANTITY),
          frequency: textValue(charge.FC_FREQUENCY),
          beginDate: textValue(charge.FC_BEGIN_DATE),
          endDate: textValue(charge.FC_END_DATE),
        }));
      }).filter((row) => /^\d+$/.test(row.room));
    }

    const rooms = [...new Set(rows.map((row) => row.room))].sort((a, b) => Number(a) - Number(b));
    return NextResponse.json({ rows, count: rows.length, rooms, roomCount: rooms.length, reservationsScanned });
  } catch (error) {
    const message = error instanceof Error ? error.message : "حدث خطأ أثناء فحص تقرير الوصول.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
