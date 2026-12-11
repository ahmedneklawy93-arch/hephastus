/* Reads Falcon's daily safe sheet (حركة الخزينة) PDF without Claude, for free.
 *
 * The sheet is an Excel page saved as PDF, so it carries real text. This reads
 * the text with its position on the page, finds the columns from the header
 * row, and returns the same shape the Safe tab expects from Claude:
 *   { date, opening, closing, inSafe, holdings:[{name, amount}],
 *     items:[{voucher, desc, person, category, in, out}], doubts:[...] }
 *
 * Nothing is guessed silently: anything that does not add up is listed in
 * "doubts", and the Safe tab shows its own checks before anything is saved.
 *
 * Works in the browser (window.FalconSafeSheet) and in Node (module.exports).
 */
(function (root) {
  "use strict";

  const DIGITS = { "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9, "۰": 0, "۱": 1, "۲": 2, "۳": 3, "۴": 4, "۵": 5, "۶": 6, "۷": 7, "۸": 8, "۹": 9 };
  const MONTHS = { "يناير": 1, "فبراير": 2, "مارس": 3, "ابريل": 4, "أبريل": 4, "إبريل": 4, "مايو": 5, "يونيو": 6, "يونية": 6, "يوليو": 7, "يولية": 7, "اغسطس": 8, "أغسطس": 8, "سبتمبر": 9, "اكتوبر": 10, "أكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12 };

  const westernDigits = (s) => String(s).replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]).replace(/٫/g, ".").replace(/٬/g, ",");
  // Header labels are stretched with tatweel (ـ) and spaces; compare them without.
  const squash = (s) => String(s).replace(/[ـ\s]/g, "");

  function asNumber(str) {
    const t = westernDigits(str).trim();
    if (!/^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/.test(t)) return null;
    return Number(t.replace(/,/g, ""));
  }
  const round2 = (n) => Math.round(n * 100) / 100;

  // Categories: the exact labels the Safe tab uses, matched from Arabic keywords.
  // Order matters: the first rule that matches wins.
  const CATEGORY_RULES = [
    [/عهد/, "Custody (عهدة)"],
    [/سلف/, "Advance (سلفة)"],
    [/جار[ىي]|توزيعات|فوائد شريك|مخصص/, "Partners (جاري / توزيعات)"],
    [/تصاريح|تصريح|رسوم حكوم|شهر عقار|محكم|قضائ|محامي|ضرائب|تأمينات|تامينات/, "Legal & government fees"],
    [/رسوم|انستا|إنستا|تحويل بنك/, "Bank & transfer fees"],
    [/ايداع|إيداع/, "Bank deposit"],
    [/فوائد/, "Other"],
    [/قرض من|^قرض/, "Loan received"],
    [/سداد قرض|رد قرض/, "Loan repaid"],
    [/شيك/, "Cheque cashed / from bank"],
    [/انتقال|سفر|مواصلات|طريق/, "Travel & transport"],
    [/بنزين|سولار|عربي|سيار/, "Vehicles"],
    [/بوفيه|ضياف|مناديل|شاي|مياه/, "Hospitality"],
    [/حالات|علاج|مساعد/, "Welfare (حالات)"],
    [/ايراد|ايراد|ايرد|إيراد|بيع/, "Other income"],
    [/مقاول/, "Subcontractor payment"],
    [/دفع|سداد|مورد/, "Supplier payment"],
    [/كهرباء|تليفون|تلفون|انترنت|نت$|^نت | نت |فاتور|بريد|مكتب|ايميل/, "Office expenses"],
    [/موقع|مشروع/, "Site expenses"],
  ];
  function categoryOf(desc) {
    for (const [re, cat] of CATEGORY_RULES) if (re.test(desc)) return cat;
    return "Other";
  }

  // Who got or gave the money, when the line names one person plainly.
  const LEADING = /^(?:(?:استكمال|رد|عهده|عهدة|سلفه|سلفة|انتقالات|انتقال|بدل|سفر)\s+)+/;
  // Words that end a name: "عهده سعد سالم تحويل من ..." -> "سعد سالم".
  const STOP = /^(?:سفر|تحويل|بيد|من|الى|إلى|استخراج|لنقل|شحن|عن|في|فى|\(|\(.*|\d.*)$/;
  function nameFrom(words, max) {
    const out = [];
    for (const w of words) {
      if (STOP.test(w) || out.length >= max) break;
      out.push(w);
    }
    return out.join(" ");
  }
  function personOf(desc) {
    const slash = desc.match(/(?:^|\s)[اأ]\s*\/\s*(.+)$/);
    if (slash) {
      const name = nameFrom(slash[1].split(/\s+/), 2);
      return name ? "أ/ " + name : "";
    }
    if (!/^(?:استكمال |رد )?(?:عهد|سلف|انتقال)/.test(desc)) return "";
    const rest = desc.replace(LEADING, "").trim();
    return nameFrom(rest.split(/\s+/).filter(Boolean), 3);
  }

  // Joins one row's description pieces (right to left) and splits it into items.
  // A number starts a new item: "5 رسوم انستا + 1000 كهرباء" -> two items.
  function splitItems(tokens) {
    const items = [];
    let cur = null;
    let text = [];
    let depth = 0; // numbers inside ( ) are part of the text, e.g. "رسوم تسيل كروت ( 605000 )"
    const flush = () => {
      if (cur) cur.desc = joinText(text);
      text = [];
    };
    for (const t of tokens) {
      const s = t.str.trim();
      if (s === "+" && !depth) continue;
      const n = depth ? null : asNumber(s);
      depth += (s.match(/\(/g) || []).length - (s.match(/\)/g) || []).length;
      if (depth < 0) depth = 0;
      if (n !== null) {
        flush();
        cur = { amount: n, desc: "" };
        items.push(cur);
      } else {
        if (!cur) { cur = { amount: null, desc: "" }; items.push(cur); }
        text.push(s);
      }
    }
    flush();
    return items;
  }
  function joinText(parts) {
    return parts.join(" ").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();
  }

  function groupRows(items) {
    const rows = [];
    for (const it of [...items].sort((a, b) => b.y - a.y || b.x - a.x)) {
      const row = rows.find((r) => r.page === it.page && Math.abs(r.y - it.y) <= 2.5);
      if (row) row.items.push(it); else rows.push({ page: it.page, y: it.y, items: [it] });
    }
    rows.sort((a, b) => a.page - b.page || b.y - a.y);
    for (const r of rows) r.items.sort((a, b) => b.x - a.x);
    return rows;
  }

  function findHeader(items) {
    const want = {
      date: "التاريخ", outV: "الصرف", inV: "استلام", desc: "البيان",
      cashIn: "استلامالنقدية", cashOut: "صرفالنقدية", balance: "رصيد",
    };
    const h = {};
    for (const it of items) {
      const s = squash(it.str);
      for (const [key, label] of Object.entries(want)) {
        if (s === label && h[key] == null) h[key] = { x: it.x, y: it.y, page: it.page };
      }
    }
    // "رصيد" also appears lower down; the header one is on the header row.
    const missing = Object.keys(want).filter((k) => h[k] == null);
    if (missing.length) return null;
    return h;
  }

  function parse(items, opts) {
    opts = opts || {};
    const doubts = [];
    const h = findHeader(items);
    if (!h) throw Object.assign(new Error("This does not look like the daily safe sheet (حركة الخزينة): its column headings were not found."), { code: "not_a_safe_sheet" });
    const headerY = h.desc.y;

    const isDateX = (x) => x > h.outV.x + 15;
    const isOutV = (x) => Math.abs(x - h.outV.x) <= 9;
    const isInV = (x) => Math.abs(x - h.inV.x) <= 9;
    // Petty-cash columns (أ.ق) sit between the description and the cash columns.
    const pettyLeft = h.cashIn.x + 30;
    const amountCol = (x) => {
      const d = [["in", Math.abs(x - h.cashIn.x)], ["out", Math.abs(x - h.cashOut.x)], ["bal", Math.abs(x - h.balance.x)]].sort((a, b) => a[1] - b[1]);
      return d[0][0];
    };
    const leftEdge = h.balance.x - 25; // anything further left is a helper column

    const rows = groupRows(items.filter((it) => it.page === h.desc.page && it.y < headerY - 3 && it.str.trim()));
    let opening = null, closing = null, inSafe = null, headerDate = null, rowDate = null;
    const holdings = [];
    const vouchers = [];
    let inBreakdown = false;

    for (const it of items) {
      const m = westernDigits(it.str).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (m && it.y > headerY) headerDate = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    }

    for (const row of rows) {
      const flat = squash(row.items.map((i) => i.str).join(""));
      const nums = row.items.filter((i) => asNumber(i.str) !== null && i.x >= leftEdge && i.x < pettyLeft);

      if (flat.includes("رصيداولاليوم") || flat.includes("رصيدأولاليوم")) {
        const b = nums.filter((i) => amountCol(i.x) === "bal");
        if (b.length) opening = asNumber(b[0].str);
        continue;
      }
      if (flat.includes("رصيداخراليوم") || flat.includes("رصيدآخراليوم")) {
        if (nums.length) closing = asNumber(nums.sort((a, b) => a.x - b.x)[0].str);
        inBreakdown = true;
        continue;
      }
      if (inBreakdown) {
        const amt = row.items.filter((i) => asNumber(i.str) !== null && i.x < h.cashOut.x + 5 && i.x >= leftEdge).sort((a, b) => a.x - b.x)[0];
        const names = row.items.filter((i) => i !== amt && !/^\(\s*[-=+]\s*\)$/.test(i.str.trim()) && (!amt || i.x > amt.x + 15) && i.x < h.cashIn.x + 60);
        const isTotal = flat.includes("رصيدالخزينةفعلى") || flat.includes("رصيدالخزينةفعلي") || /\(=\)/.test(flat);
        if (isTotal) {
          if (amt) inSafe = asNumber(amt.str);
          inBreakdown = false;
          continue;
        }
        if (!amt) continue;
        const value = asNumber(amt.str);
        const sign = /\(\+\)/.test(flat) ? -1 : 1; // "(+)" lines add to the safe instead of holding money outside it
        const name = joinText(names.map((n) => westernDigits(n.str)));
        if (value) holdings.push({ name: name || `Line ${holdings.length + 1}`, amount: round2(sign * value) });
        continue;
      }

      const dateTokens = row.items.filter((i) => isDateX(i.x));
      const outV = row.items.find((i) => isOutV(i.x) && asNumber(i.str) !== null);
      const inV = row.items.find((i) => isInV(i.x) && asNumber(i.str) !== null && i !== outV);
      const descTokens = row.items.filter((i) => i.x < h.inV.x - 9 && i.x >= pettyLeft && !isDateX(i.x));
      const cashIn = nums.filter((i) => amountCol(i.x) === "in");
      const cashOut = nums.filter((i) => amountCol(i.x) === "out");
      const bal = nums.filter((i) => amountCol(i.x) === "bal");
      const petty = row.items.filter((i) => i.x < pettyLeft && i.x > h.cashIn.x + 15 && asNumber(i.str) !== null);

      if (dateTokens.length) {
        const d = westernDigits(dateTokens.map((t) => t.str).join(" "));
        const day = d.match(/\b(\d{1,2})\b/);
        const year = d.match(/\b(\d{4})\b/);
        const month = Object.keys(MONTHS).find((k) => d.includes(k));
        if (day && year && month) rowDate = `${year[1]}-${String(MONTHS[month]).padStart(2, "0")}-${day[1].padStart(2, "0")}`;
      }

      if (!outV && !inV && !cashIn.length && !cashOut.length) {
        // A wrapped second line of the previous description, or an empty running-balance row.
        if (descTokens.length && vouchers.length) vouchers[vouchers.length - 1].tokens.push(...descTokens);
        continue;
      }
      if (petty.length) doubts.push(`Voucher ${(outV || inV || {}).str || "?"} has an amount in the petty-cash (أ.ق) column; check it.`);
      vouchers.push({
        voucher: westernDigits((outV || inV || { str: "" }).str),
        isIn: !!inV && !outV,
        tokens: descTokens,
        in: cashIn.length ? asNumber(cashIn[0].str) : 0,
        out: cashOut.length ? asNumber(cashOut[0].str) : 0,
        balance: bal.length ? asNumber(bal[0].str) : null,
      });
    }

    // Running balance check, voucher by voucher.
    let running = opening;
    const out = [];
    for (const v of vouchers) {
      if (running != null) {
        running = round2(running + v.in - v.out);
        if (v.balance != null && Math.abs(running - v.balance) > 0.01) {
          doubts.push(`After voucher ${v.voucher} the sheet shows a balance of ${v.balance} but the lines give ${running}.`);
          running = v.balance;
        }
      }
      const total = v.in || v.out;
      const pieces = splitItems(v.tokens);
      const sum = round2(pieces.reduce((s, p) => s + (p.amount || 0), 0));
      const usable = pieces.length > 0 && pieces.every((p) => p.amount !== null && p.desc) && Math.abs(sum - total) < 0.01;
      let lines = usable ? pieces : null;
      if (!lines) {
        // One line whose amount is written at its start or end: "45000 شيك رقم 0746 ...".
        const words = v.tokens.map((t) => t.str.trim()).filter((s) => s && s !== "+");
        if (words.length > 1 && asNumber(words[0]) === total) words.shift();
        else if (words.length > 1 && asNumber(words[words.length - 1]) === total) words.pop();
        lines = [{ amount: total, desc: joinText(words) }];
      }
      if (!usable && pieces.length > 1 && !(Math.abs((pieces[0].amount || 0) - total) < 0.01 || Math.abs((pieces[pieces.length - 1].amount || 0) - total) < 0.01)) doubts.push(`Voucher ${v.voucher}: its items add up to ${sum}, not ${total}; kept as one line.`);
      for (const p of lines) {
        const desc = westernDigits(p.desc);
        out.push({
          voucher: v.voucher,
          desc,
          person: personOf(desc),
          category: categoryOf(desc),
          in: v.in ? round2(p.amount) : 0,
          out: v.out ? round2(p.amount) : 0,
        });
      }
    }

    const date = rowDate || headerDate || opts.fallbackDate || "";
    if (rowDate && headerDate && rowDate !== headerDate) doubts.push(`The sheet's heading says ${headerDate} but its lines are dated ${rowDate}; used ${rowDate}.`);
    if (opening == null) doubts.push("The opening balance (رصيد اول اليوم) was not found.");
    if (closing == null) doubts.push("The closing balance (رصيد اخر اليوم) was not found.");
    if (opening != null && closing != null) {
      const calc = round2(opening + out.reduce((s, x) => s + x.in - x.out, 0));
      if (Math.abs(calc - closing) > 0.01) doubts.push(`Opening plus the lines gives ${calc}, but the sheet's closing is ${closing}.`);
    }
    return { date, opening: opening ?? 0, closing: closing ?? 0, inSafe, holdings, items: out, doubts };
  }

  // Reads the text and positions from a PDF with pdf.js (the page loads it already).
  async function fromPdf(pdfjsLib, data, opts) {
    const doc = await pdfjsLib.getDocument({ data }).promise;
    const items = [];
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], page: p });
      }
    }
    return parse(items, opts);
  }

  // Date from a file name like "حركه خزينه 3 ديسمبر 2026.pdf" or "2 december safe.pdf".
  function dateFromName(name) {
    const n = westernDigits(String(name || "")).toLowerCase();
    const en = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
    const day = n.match(/\b(\d{1,2})\b/);
    const year = n.match(/\b(20\d{2})\b/);
    const m = Object.keys(MONTHS).find((k) => n.includes(k)) || Object.keys(en).find((k) => n.includes(k));
    if (!day || !m) return "";
    const month = MONTHS[m] || en[m];
    return `${year ? year[1] : new Date().getFullYear()}-${String(month).padStart(2, "0")}-${day[1].padStart(2, "0")}`;
  }

  const api = { parse, fromPdf, dateFromName, categoryOf, personOf, splitItems, westernDigits };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FalconSafeSheet = api;
})(typeof window !== "undefined" ? window : globalThis);
