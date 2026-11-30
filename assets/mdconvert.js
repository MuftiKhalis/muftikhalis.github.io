/* PDF / DOCX / XLSX -> Markdown, and Markdown -> DOCX download. Everything runs in the browser. */
(function () {
  var EN = {
    "tm.imgomitted": "[image omitted]",
    "tm.truncated": "Only the first {n} rows of this sheet are shown.",
    "tm.emptysheet": "This sheet is empty.",
  };
  function T(key, vars) {
    if (typeof window !== "undefined" && typeof window.t === "function") return window.t(key, vars);
    return (EN[key] || key).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? vars[k] : m; });
  }

  /* ---------- tables ---------- */

  function cellText(v) {
    return String(v === null || v === undefined ? "" : v).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
  }

  /* rows: array of arrays. First row becomes the header. */
  function tableToMd(rows) {
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    if (!width || !rows.length) return "";
    var norm = rows.map(function (r) {
      var out = r.map(cellText);
      while (out.length < width) out.push("");
      return out;
    });
    var head = norm[0].map(function (c, i) { return c || "Col " + (i + 1); });
    var lines = ["| " + head.join(" | ") + " |", "| " + head.map(function () { return "---"; }).join(" | ") + " |"];
    norm.slice(1).forEach(function (r) { lines.push("| " + r.join(" | ") + " |"); });
    return lines.join("\n");
  }

  var MAX_ROWS = 2000;
  var STYLE_MAP = [
    "p[style-name='Code'] => pre:separator('\\n')",
    "p[style-name='Source Code'] => pre:separator('\\n')",
    "p[style-name='HTML Preformatted'] => pre:separator('\\n')",
    "p[style-name='Quote'] => blockquote > p:fresh",
    "p[style-name='Block Text'] => blockquote > p:fresh",
    "p[style-name='Intense Quote'] => blockquote > p:fresh",
  ];

  function workbookToMd(wb, XLSX) {
    var parts = [];
    wb.SheetNames.forEach(function (name) {
      var ws = wb.Sheets[name];
      var rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: false });
      while (rows.length && rows[rows.length - 1].every(function (c) { return String(c).trim() === ""; })) rows.pop();
      var width = 0;
      rows.forEach(function (r) {
        for (var i = r.length - 1; i >= 0; i--) if (String(r[i]).trim() !== "") { width = Math.max(width, i + 1); break; }
      });
      rows = rows.map(function (r) { return r.slice(0, width); });
      var block = "## " + cellText(name) + "\n\n";
      if (!rows.length || !width) {
        block += T("tm.emptysheet");
      } else {
        var cut = rows.length > MAX_ROWS;
        block += tableToMd(cut ? rows.slice(0, MAX_ROWS) : rows);
        if (cut) block += "\n\n_" + T("tm.truncated", { n: MAX_ROWS }) + "_";
      }
      parts.push(block);
    });
    return parts.join("\n\n") + "\n";
  }

  /* ---------- PDF text -> Markdown (heuristic) ---------- */

  function median(nums) {
    if (!nums.length) return 0;
    var a = nums.slice().sort(function (x, y) { return x - y; });
    return a[Math.floor(a.length / 2)];
  }

  /* items: [{str, x, y, h, w}] for one page, in PDF coordinates (y grows upwards). Returns lines top to bottom. */
  function groupLines(items) {
    var list = items.filter(function (it) { return it.str !== undefined && (it.str.trim() !== "" || it.w > 0); });
    list.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var lines = [];
    list.forEach(function (it) {
      var line = lines[lines.length - 1];
      var tol = Math.max(2, (it.h || 10) * 0.45);
      if (line && Math.abs(line.y - it.y) <= tol) {
        line.items.push(it);
        line.h = Math.max(line.h, it.h || 0);
      } else {
        lines.push({ y: it.y, h: it.h || 10, items: [it] });
      }
    });
    lines.forEach(function (line) {
      line.items.sort(function (a, b) { return a.x - b.x; });
      var text = "";
      var prevEnd = null;
      line.items.forEach(function (it) {
        if (prevEnd !== null && it.x - prevEnd > (line.h || 10) * 0.2 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += " ";
        text += it.str;
        prevEnd = it.x + (it.w || 0);
      });
      line.text = text.replace(/\s+/g, " ").trim();
      line.x = line.items[0].x;
    });
    return lines.filter(function (l) { return l.text !== ""; });
  }

  function norm(text) { return text.toLowerCase(); }
  var PAGE_NUMBER = /^(?:(?:page|halaman|hal\.?|p\.)\s*)?\d{1,4}(?:\s*(?:of|dari|\/)\s*\d{1,4})?$|^[-\u2013\u2014]\s*\d{1,4}\s*[-\u2013\u2014]$/i;

  /* Split a line into cells wherever the gap between words is wide (a column gap). */
  function splitCells(line) {
    var gap = Math.max(8, line.h * 1.0);
    var cells = [];
    var cur = null;
    line.items.forEach(function (it) {
      var str = String(it.str).trim();
      if (str === "") return;
      var x0 = it.x;
      var x1 = it.x + (it.w || 0);
      if (cur && x0 - cur.x1 <= gap) {
        cur.text += " " + str;
        cur.x1 = Math.max(cur.x1, x1);
      } else {
        cur = { x0: x0, x1: x1, text: str };
        cells.push(cur);
      }
    });
    return cells;
  }

  function columnBands(rows) {
    var iv = [];
    rows.forEach(function (r) { r.cells.forEach(function (c) { iv.push([c.x0, c.x1]); }); });
    iv.sort(function (a, b) { return a[0] - b[0]; });
    var bands = [];
    iv.forEach(function (i) {
      var last = bands[bands.length - 1];
      if (last && i[0] <= last[1]) last[1] = Math.max(last[1], i[1]);
      else bands.push([i[0], i[1]]);
    });
    return bands;
  }

  function tableFromRows(rows) {
    var bands = columnBands(rows);
    if (bands.length < 2) return null;
    var grid = rows.map(function (r) {
      var cells = new Array(bands.length).fill("");
      r.cells.forEach(function (c) {
        var mid = (c.x0 + c.x1) / 2;
        for (var b = 0; b < bands.length; b++) {
          if (mid <= bands[b][1] + 1) {
            cells[b] = cells[b] ? cells[b] + " " + c.text : c.text;
            break;
          }
        }
      });
      return cells;
    });
    var filled = bands.map(function (_, b) { return grid.filter(function (row) { return row[b] !== ""; }).length; });
    if (filled.some(function (n) { return n < Math.ceil(rows.length * 0.5); })) return null;
    return tableToMd(grid);
  }

  /* Split a page's lines into plain lines and tables (runs of 2+ lines that each have 2+ cells). */
  function segment(ls) {
    var out = [];
    function push(l) {
      var last = out[out.length - 1];
      if (last && last.lines) last.lines.push(l);
      else out.push({ lines: [l] });
    }
    var i = 0;
    while (i < ls.length) {
      if (splitCells(ls[i]).length < 2) {
        push(ls[i]);
        i++;
        continue;
      }
      var run = [];
      var j = i;
      while (j < ls.length) {
        var c = splitCells(ls[j]);
        if (c.length < 2) break;
        run.push({ line: ls[j], cells: c });
        j++;
      }
      var md = run.length >= 2 ? tableFromRows(run) : null;
      if (md) {
        out.push({ table: md });
        i = j;
      } else {
        push(ls[i]);
        i++;
      }
    }
    return out;
  }

  /* OCR often drops the bullet dot but keeps the indent: 2+ short lines indented the same amount become list items. */
  function markIndentedLists(lines, margin) {
    var BULLET = /^([\u2022\u25e6\u25aa\u25cf\u00b7*+\-\u2013\u2014\u00bb\u00ab\u203a\u00b0\u00a4]|\d{1,3}[.)])\s/;
    var indented = function (l) { return l.x - margin > l.h * 0.9 && l.text.length <= 90 && !BULLET.test(l.text); };
    var i = 0;
    while (i < lines.length) {
      if (!indented(lines[i])) { i++; continue; }
      var j = i + 1;
      while (j < lines.length && indented(lines[j]) && Math.abs(lines[j].x - lines[i].x) <= lines[i].h * 0.5 &&
             lines[j - 1].y - lines[j].y <= lines[j].h * 2.2) j++;
      if (j - i >= 2) for (var k = i; k < j; k++) lines[k].autoBullet = true;
      i = j;
    }
  }

  /* pages: array of arrays of items. Returns Markdown. opts.tables === false switches table detection off. */
  function pdfPagesToMarkdown(pages, opts) {
    opts = opts || {};
    var pageLines = pages.map(groupLines);

    var sizes = [];
    pageLines.forEach(function (ls) {
      ls.forEach(function (l) { for (var i = 0; i < Math.min(l.text.length, 80); i += 8) sizes.push(Math.round(l.h * 2) / 2); });
    });
    var body = median(sizes) || 10;

    // drop running headers/footers and bare page numbers
    if (pageLines.length >= 3) {
      var counts = {};
      pageLines.forEach(function (ls) {
        var seen = {};
        ls.slice(0, 2).concat(ls.slice(-2)).forEach(function (l) {
          var k = norm(l.text);
          if (!seen[k]) { seen[k] = true; counts[k] = (counts[k] || 0) + 1; }
        });
      });
      var need = Math.max(2, Math.ceil(pageLines.length * 0.6));
      pageLines = pageLines.map(function (ls) {
        return ls.filter(function (l, i) {
          var edge = i < 2 || i >= ls.length - 2;
          return !(edge && (counts[norm(l.text)] >= need || PAGE_NUMBER.test(l.text)));
        });
      });
    }

    var out = [];
    pageLines.forEach(function (ls) {
      var para = [];
      var prev = null;
      function flush() {
        if (!para.length) return;
        var text = "";
        para.forEach(function (ln) {
          if (!text) text = ln;
          else if (/[a-z\u00e0-\u00ff]-$/i.test(text) && /^[a-z\u00e0-\u00ff]/i.test(ln)) text += ln; // keep the hyphen: "baris-baris"
          else text += " " + ln;
        });
        out.push(text);
        para = [];
      }
      var margin = ls.length ? Math.min.apply(null, ls.map(function (l) { return l.x; })) : 0;
      function handleLine(l) {
        if (l.autoBullet) {
          flush();
          out.push("- " + l.text);
          prev = l;
          prev.bullet = true;
          return;
        }
        var ratio = l.h / body;
        var gap = prev ? prev.y - l.y : 0;
        var bullet = /^([\u2022\u25e6\u25aa\u25cf\u00b7*+\-\u2013\u2014\u00bb\u00ab\u203a\u00b0\u00a4])\s+(.*)$/.exec(l.text);
        var numbered = /^(\d{1,3})[.)]\s+(.*)$/.exec(l.text);

        if (ratio >= 1.15 && l.text.length <= 120) {
          flush();
          var level = ratio >= 1.8 ? "#" : ratio >= 1.4 ? "##" : "###";
          out.push(level + " " + l.text);
        } else if (bullet) {
          flush();
          para.push("- " + bullet[2]);
          out.push(para.join(" "));
          para = [];
          prev = l;
          prev.bullet = true;
          return;
        } else if (numbered) {
          flush();
          out.push(numbered[1] + ". " + numbered[2]);
          prev = l;
          prev.bullet = true;
          return;
        } else {
          var newPara = !prev || gap > l.h * 1.7 || (prev.heading);
          if (prev && prev.bullet && gap <= l.h * 1.7 && l.x > prev.x + 2 && out.length) {
            out[out.length - 1] += " " + l.text; // wrapped list item
            prev = l;
            prev.bullet = true;
            return;
          }
          if (newPara) flush();
          para.push(l.text);
        }
        prev = l;
        prev.heading = ratio >= 1.15 && l.text.length <= 120;
      }
      var segments = opts.tables === false ? [{ lines: ls }] : segment(ls);
      segments.forEach(function (sg) {
        if (sg.table) {
          flush();
          out.push(sg.table);
          prev = null;
        } else {
          markIndentedLists(sg.lines, margin);
          sg.lines.forEach(handleLine);
        }
      });
      flush();
    });
    var kind = function (s) { return /^- /.test(s) ? "b" : /^\d{1,3}\. /.test(s) ? "n" : ""; };
    var text = "";
    out.forEach(function (block, i) {
      var same = i > 0 && kind(block) && kind(out[i - 1]) === kind(block);
      text += i === 0 ? block : (same ? "\n" : "\n\n") + block;
    });
    return text.replace(/\n{3,}/g, "\n\n") + "\n";
  }

  /* ---------- OCR result -> Markdown ---------- */

  /* Tesseract blocks -> items like PDF text (y grows upwards, measured at the middle of the word). */
  function ocrToItems(blocks, imgH) {
    var items = [];
    (blocks || []).forEach(function (bl) {
      (bl.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (ln) {
          (ln.words || []).forEach(function (w) {
            var text = String(w.text || "").trim();
            if (!text || w.confidence < 20 || !w.bbox) return;
            var b = w.bbox;
            items.push({ str: text, x: b.x0, y: imgH - (b.y0 + b.y1) / 2, h: Math.max(1, b.y1 - b.y0), w: b.x1 - b.x0 });
          });
        });
      });
    });
    return items;
  }

  function ocrToMarkdown(blocks, imgH, opts) {
    var items = ocrToItems(blocks, imgH);
    return items.length ? pdfPagesToMarkdown([items], opts) : "";
  }

  /* Dark screenshots (light text on a dark background) read badly, so we invert them first. */
  function needsInvert(rgba) {
    var step = Math.max(1, Math.floor(rgba.length / 4 / 20000));
    var sum = 0;
    var n = 0;
    for (var i = 0; i < rgba.length; i += 4 * step) {
      sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      n++;
    }
    return n > 0 && sum / n < 105;
  }

  function supportsSimd() {
    try {
      return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (e) {
      return false;
    }
  }

  /* ---------- HTML -> Markdown (from DOCX via mammoth) ---------- */

  function htmlToMd(html, Turndown, gfm, parseHtml) {
    var doc = parseHtml(html);
    doc.querySelectorAll("td, th").forEach(function (cell) {
      var ps = cell.querySelectorAll("p");
      if (ps.length) cell.innerHTML = Array.prototype.map.call(ps, function (p) { return p.innerHTML; }).join(" ");
    });
    doc.querySelectorAll("table").forEach(function (table) {
      var first = table.querySelector("tr");
      if (first) first.querySelectorAll("td").forEach(function (td) {
        var th = doc.createElement("th");
        th.innerHTML = td.innerHTML;
        td.replaceWith(th);
      });
    });
    var svc = new Turndown({ headingStyle: "atx", bulletListMarker: "-", codeBlockStyle: "fenced", emDelimiter: "*" });
    if (gfm) svc.use(gfm);
    svc.addRule("plainPre", {
      filter: function (node) { return node.nodeName === "PRE" && !node.querySelector("code"); },
      replacement: function (content, node) { return "\n\n```\n" + node.textContent.replace(/\n+$/, "") + "\n```\n\n"; },
    });
    svc.addRule("img", { filter: "img", replacement: function () { return "_" + T("tm.imgomitted") + "_"; } });
    return svc.turndown(doc.body.innerHTML)
      .replace(/^(\s*)([-*+]|\d+\.)[ \t]{2,}/gm, "$1$2 ")
      .replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  if (typeof module !== "undefined") {
    module.exports = { ocrToItems: ocrToItems, ocrToMarkdown: ocrToMarkdown, needsInvert: needsInvert, splitCells: splitCells, STYLE_MAP: STYLE_MAP, tableToMd: tableToMd, workbookToMd: workbookToMd, pdfPagesToMarkdown: pdfPagesToMarkdown, htmlToMd: htmlToMd, groupLines: groupLines };
  }
  if (typeof document === "undefined") return;

  /* ---------- page ---------- */

  var input = document.getElementById("tm-input");
  if (!input) return;
  var runBtn = document.getElementById("tm-run");
  var statusEl = document.getElementById("tm-status");
  var outEl = document.getElementById("tm-out");
  var actions = document.getElementById("tm-actions");
  var nameBase = "document";
  var pending = null; // an image pasted or dropped instead of chosen
  var langEl = document.getElementById("tm-lang");
  var tablesEl = document.getElementById("tm-tables");
  var progEl = document.getElementById("tm-progress");
  var IMAGE_EXT = /^(png|jpe?g|webp|bmp|gif)$/;

  function readBuffer(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsArrayBuffer(file);
    });
  }

  async function fromPdf(buf) {
    var lib = window.pdfjsLib;
    if (!lib) throw new Error(T("tm.nolib"));
    var me = document.querySelector('script[src*="mdconvert.js"]');
    lib.GlobalWorkerOptions.workerSrc = me.src.replace(/mdconvert\.js.*$/, "vendor/pdf.worker.min.js");
    var pdf = await lib.getDocument({ data: new Uint8Array(buf) }).promise;
    var pages = [];
    var chars = 0;
    for (var p = 1; p <= pdf.numPages; p++) {
      var page = await pdf.getPage(p);
      var content = await page.getTextContent();
      var items = content.items.map(function (it) {
        chars += it.str.length;
        return { str: it.str, x: it.transform[4], y: it.transform[5], h: Math.hypot(it.transform[2], it.transform[3]) || it.height, w: it.width };
      });
      pages.push(items);
    }
    if (!chars) throw new Error(T("tm.scanned"));
    return pdfPagesToMarkdown(pages);
  }

  async function fromDocx(buf) {
    if (!window.mammoth || !window.TurndownService) throw new Error(T("tm.nolib"));
    var res = await window.mammoth.convertToHtml({ arrayBuffer: buf }, { styleMap: STYLE_MAP });
    var gfm = window.turndownPluginGfm && window.turndownPluginGfm.gfm;
    return htmlToMd(res.value, window.TurndownService, gfm, function (h) { return new DOMParser().parseFromString(h, "text/html"); });
  }

  async function fromSheet(buf) {
    if (!window.XLSX) throw new Error(T("tm.nolib"));
    var wb = window.XLSX.read(buf, { type: "array" });
    return workbookToMd(wb, window.XLSX);
  }

  /* Draw the image at a good size for OCR, and invert dark screenshots. */
  async function prepareImage(file) {
    var bmp = window.createImageBitmap ? await createImageBitmap(file, { imageOrientation: "from-image" }) : await new Promise(function (res, rej) {
      var u = URL.createObjectURL(file);
      var im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = rej;
      im.src = u;
    });
    var w = bmp.width || bmp.naturalWidth;
    var h = bmp.height || bmp.naturalHeight;
    var scale = Math.min(3, Math.max(1, 1800 / w), 4000 / Math.max(w, h));
    scale = Math.min(scale, 4000 / Math.max(w, h));
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    var img = ctx.getImageData(0, 0, c.width, c.height);
    if (needsInvert(img.data)) {
      for (var i = 0; i < img.data.length; i += 4) {
        img.data[i] = 255 - img.data[i];
        img.data[i + 1] = 255 - img.data[i + 1];
        img.data[i + 2] = 255 - img.data[i + 2];
      }
      ctx.putImageData(img, 0, 0);
    }
    return c;
  }

  async function fromImage(file) {
    if (!window.Tesseract) throw new Error(T("tm.nolib"));
    var me = document.querySelector('script[src*="mdconvert.js"]');
    var base = me.src.replace(/mdconvert\.js.*$/, "vendor/ocr/");
    var langs = (langEl && langEl.value ? langEl.value : "eng").split("+");
    progEl.hidden = false;
    progEl.removeAttribute("value");
    statusEl.textContent = T("tm.ocr.loading");
    var worker = await window.Tesseract.createWorker(langs, 1, {
      workerPath: base + "worker.min.js",
      corePath: base + (supportsSimd() ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js"),
      langPath: base + "lang",
      gzip: true,
      cacheMethod: "none",
      workerBlobURL: false,
      logger: function (m) {
        if (m.status === "recognizing text") {
          progEl.value = Math.round(m.progress * 100);
          statusEl.textContent = T("tm.ocr.reading", { p: Math.round(m.progress * 100) });
        }
      },
    });
    try {
      var canvas = await prepareImage(file);
      var res = await worker.recognize(canvas, {}, { blocks: true });
      var md = ocrToMarkdown(res.data.blocks, canvas.height, { tables: !tablesEl || tablesEl.checked });
      if (!md.trim()) throw new Error(T("tm.ocr.empty"));
      return md;
    } finally {
      progEl.hidden = true;
      await worker.terminate();
    }
  }

  async function run() {
    var f = pending || (input.files && input.files[0]);
    if (!f) return;
    var ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!ext && /^image\//.test(f.type)) ext = "png";
    nameBase = f.name.replace(/\.[^.]+$/, "") || "document";
    statusEl.textContent = T("tm.reading");
    outEl.value = "";
    actions.hidden = true;
    try {
      var md;
      var buf = IMAGE_EXT.test(ext) ? null : await readBuffer(f);
      if (IMAGE_EXT.test(ext)) md = await fromImage(f);
      else if (ext === "pdf") md = await fromPdf(buf);
      else if (ext === "docx") md = await fromDocx(buf);
      else if (ext === "xlsx" || ext === "xls" || ext === "csv") md = await fromSheet(buf);
      else throw new Error(T("tm.unsupported"));
      outEl.value = md;
      actions.hidden = false;
      statusEl.textContent = T("tm.done", { n: md.length });
    } catch (e) {
      statusEl.textContent = e && e.message ? e.message : T("tm.fail");
      if (progEl) progEl.hidden = true;
    }
  }

  function download(name, data, mime) {
    var a = document.createElement("a");
    var url = URL.createObjectURL(new Blob([data], { type: mime }));
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  input.addEventListener("change", function () {
    pending = null;
    runBtn.disabled = !(input.files && input.files.length);
    statusEl.textContent = "";
  });

  /* Paste a screenshot (Ctrl+V) or drop an image anywhere on the tool. */
  function takeImage(file) {
    if (!file || !/^image\//.test(file.type)) return false;
    pending = file;
    if (!file.name || file.name === "image.png") nameBase = "screenshot";
    runBtn.disabled = false;
    statusEl.textContent = T("tm.pasted");
    run();
    return true;
  }
  document.addEventListener("paste", function (e) {
    var files = e.clipboardData && e.clipboardData.files;
    if (files && files.length && takeImage(files[0])) e.preventDefault();
  });
  var card = input.closest(".panel") || document.body;
  card.addEventListener("dragover", function (e) { e.preventDefault(); });
  card.addEventListener("drop", function (e) {
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      e.preventDefault();
      var f = files[0];
      if (!takeImage(f)) {
        pending = null;
        Object.defineProperty(input, "files", { value: files, configurable: true });
        input.dispatchEvent(new Event("change"));
        run();
      }
    }
  });
  runBtn.addEventListener("click", run);
  document.getElementById("tm-md").addEventListener("click", function () {
    download(nameBase + ".md", outEl.value, "text/markdown;charset=utf-8");
  });
  document.getElementById("tm-docx").addEventListener("click", function () {
    try {
      download(nameBase + ".docx", window.Md2Docx.build(outEl.value), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    } catch (e) {
      statusEl.textContent = T("tm.fail");
    }
  });
  document.getElementById("tm-copy").addEventListener("click", function () {
    var b = this;
    var done = function (k) { b.textContent = T(k); setTimeout(function () { b.textContent = T("tm.copy"); }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(outEl.value).then(function () { done("tm.copied"); }, function () { done("tm.copyfail"); });
    else done("tm.copyfail");
  });
  document.getElementById("tm-editor").addEventListener("click", function () {
    try {
      localStorage.setItem("md-text", outEl.value);
      localStorage.setItem("md-name", nameBase + ".md");
    } catch (e) {}
    location.href = this.getAttribute("data-href");
  });
})();
