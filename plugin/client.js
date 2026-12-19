(() => {
  // plugin/src/file-references.js
  var FILE = /\.(?:xlsx?|xlsm|ods|csv|tsv|docx?|pptx?|pdf|mdx?|markdown|txt|rtf|log|jsonl?|ya?ml|toml|xml|html?|css|js|mjs|ts|tsx|jsx|py|go|java|rs|sql|sh|zip|tar|gz|png|jpe?g|gif|webp|svg|bmp|mp[34]|wav|mov)$/i;
  var PREFIX = /^(?:\/(?!\/)|[a-z]:[\\/]|\.{1,2}[\\/])/i;
  var BOUNDARY = /[\s:：,，。；;、（(【"'\u201c\u2018]/;
  var END = /[\s<>"'~|，。；：！？、）】\u201c\u201d\u2018\u2019\x60[\]]/;
  var SUFFIX = /(?:#L[1-9]\d*(?:-L[1-9]\d*)?|:[1-9]\d*(?::\d+)?)$/;
  function target(raw, quoted) {
    const location = raw.match(SUFFIX)?.[0] ?? "";
    const path = raw.slice(0, raw.length - location.length).replace(/\\/g, "/");
    if (/[\ud800-\udfff]/u.test(path) || !path || path.length > 4096 || !FILE.test(path) || /^(?:\/\/|~\/)/.test(path)) return;
    if (/[\p{Cc}<>|?*"\x60\u202a-\u202e\u2066-\u2069]/u.test(path) || path.replace(/^[a-z]:\//i, "").includes(":")) return;
    if (!PREFIX.test(raw) && (!quoted || /^[-@$]/.test(path) || /\s/.test(path.split("/")[0]))) return;
    const name2 = path.split("/").pop();
    if (!name2 || name2.startsWith(".") && !name2.slice(1).includes(".")) return;
    return { path, name: name2, location };
  }
  function fileReferences(text, { images: images2 = false } = {}) {
    const files = [];
    if (!text || !text.includes(".")) return files;
    let fence = null;
    let offset = 0;
    for (const line of text.split("\n")) {
      const base = offset;
      offset += line.length + 1;
      const marker = /^(?:\s*>)*\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = null;
        continue;
      }
      if (marker) {
        fence = marker;
        continue;
      }
      if (/^(?: {4}|\t|\s*\[[^\]]+\]:)/.test(line)) continue;
      const add = (i2, end, file, kind) => {
        if (file) files.push({ ...file, start: base + i2, end: base + end, kind });
      };
      let i = 0;
      while (i < line.length) {
        const ch = line[i];
        if (ch === "[") {
          const close = line.indexOf("]", i + 1);
          if (close === -1) break;
          if (line[close + 1] === "(") {
            let depth = 1;
            let end = close + 2;
            while (end < line.length && depth) {
              if (line[end] === "(") depth++;
              if (line[end] === ")") depth--;
              end++;
            }
            if (!depth && images2 && line[i - 1] === "!" && line[i - 2] !== "\\") {
              const dest = line.slice(close + 2, end - 1).trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, "").replace(/^<(.+)>$/, "$1");
              try {
                const file = target(decodeURIComponent(dest.replace(/[?#].*$/, "")), true);
                if (file && /\.(png|jpe?g|gif|webp)$/i.test(file.name)) {
                  add(i - 1, end, { ...file, alt: line.slice(i + 1, close) }, "image");
                }
              } catch {
              }
            } else if (!depth && line[i - 1] !== "!") {
              const dest = line.slice(close + 2, end - 1).trim().replace(/^<(.+)>$/, "$1");
              try {
                add(i, end, target(decodeURIComponent(dest), true), "markdown");
              } catch {
              }
            }
            i = end;
          } else i = close + 1;
          continue;
        }
        if (ch === "`") {
          let from = i + 1;
          while (line[from] === ch) from++;
          const ticks = line.slice(i, from);
          const close = line.indexOf(ticks, from);
          if (close === -1) break;
          add(i, close + ticks.length, target(line.slice(from, close).trim(), true), "code");
          i = close + ticks.length;
          continue;
        }
        if ((i === 0 || BOUNDARY.test(line[i - 1])) && PREFIX.test(line.slice(i, i + 4))) {
          let end = i;
          while (end < line.length && !END.test(line[end])) end++;
          let raw = line.slice(i, end).replace(/[.,;!]+$/, "");
          if (raw.endsWith(")") && !raw.includes("(")) raw = raw.slice(0, -1);
          add(i, i + raw.length, target(raw, false), "plain");
          i = end;
          continue;
        }
        i++;
      }
    }
    return files;
  }

  // plugin/src/sheet.js
  var limit = 3 * 1024 * 1024;
  var decoder = new TextDecoder("utf-8", { fatal: true });
  function archive(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const u16 = (i) => view.getUint16(i, true), u32 = (i) => view.getUint32(i, true);
    let e = bytes.length - 22;
    while (e >= 0 && e >= bytes.length - 65557 && u32(e) !== 101010256) e--;
    if (e < 0 || u32(e) !== 101010256 || u16(e + 10) > 2048) throw Error();
    let cursor = u32(e + 16);
    const files = /* @__PURE__ */ new Map();
    for (let n = u16(e + 10); n > 0; n--) {
      if (u32(cursor) !== 33639248) throw Error();
      const length = u16(cursor + 28);
      const name2 = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + length));
      files.set(name2, cursor);
      cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32);
    }
    return async (name2) => {
      const pos = files.get(name2);
      if (pos === void 0) return null;
      const size = u32(pos + 24), compressed = u32(pos + 20), method = u16(pos + 10);
      const local = u32(pos + 42);
      if (size > limit || u16(pos + 8) & 1 || u32(local) !== 67324752 || ![0, 8].includes(method)) throw Error();
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      if (start + compressed > e) throw Error();
      const data = bytes.subarray(start, start + compressed);
      let xml;
      if (method === 0) {
        if (data.length !== size) throw Error();
        xml = decoder.decode(data);
      } else {
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        const result = new Uint8Array(size);
        let i = 0;
        try {
          for (; ; ) {
            const { done, value } = await reader.read();
            if (done) break;
            result.set(value, i);
            i += value.length;
          }
        } finally {
          await reader.cancel();
        }
        if (i !== size) throw Error();
        xml = decoder.decode(result);
      }
      if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml) || xml.split("<", 100001).length > 1e5) throw Error();
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror")) throw Error();
      return doc;
    };
  }
  async function sheetPreview(bytes) {
    const read = archive(bytes);
    const book = await read("xl/workbook.xml");
    const sheet = book?.querySelector('sheet:not([state]),sheet[state="visible"]');
    if (!sheet) throw Error();
    const rel = await read("xl/_rels/workbook.xml.rels");
    const link = Array.from(rel?.getElementsByTagName("Relationship") || []).find((x) => x.getAttribute("Id") === sheet.getAttribute("r:id"));
    const path = link?.getAttribute("Target")?.replace(/^\/?xl\//, "");
    if (!/^worksheets\/[^/]+\.xml$/.test(path)) throw Error();
    const doc = await read("xl/" + path);
    const strings = await read("xl/sharedStrings.xml");
    const shared = Array.from(strings?.getElementsByTagName("si") || [], (x) => x.textContent);
    const rows = [];
    let cols = 0, chars = 0, truncated = false;
    for (const row of doc.querySelectorAll("sheetData > row")) {
      if (row.getAttribute("hidden") === "1") continue;
      if (rows.length === 100) {
        truncated = true;
        break;
      }
      const cells = [];
      for (const c of row.getElementsByTagName("c")) {
        const ref = c.getAttribute("r")?.match(/^[A-Z]{1,3}/)?.[0];
        const col = ref ? Array.from(ref).reduce((v, k) => v * 26 + k.charCodeAt(0) - 64, 0) - 1 : cells.length;
        if (col >= 30) {
          truncated = true;
          continue;
        }
        const raw = c.querySelector("v")?.textContent || "";
        const type = c.getAttribute("t");
        const text = type === "s" ? shared[Number(raw)] || "" : type === "inlineStr" ? c.querySelector("is")?.textContent || "" : raw;
        if (text.length > 500) truncated = true;
        cells[col] = text.slice(0, 500);
        chars += cells[col].length;
        if (chars > 2e5) throw Error();
      }
      cols = Math.max(cols, cells.length);
      rows.push(cells);
    }
    return { name: sheet.getAttribute("name"), rows, cols, truncated };
  }

  // plugin/src/message-files.jsx
  var images = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
  var textFile = /^(?:mdx?|markdown|txt|csv|tsv|log|jsonl?|ya?ml|toml|xml|html?|css|js|mjs|ts|tsx|jsx|py|go|java|rs|sql|sh)$/;
  function fileUI(React, Icon, Tool, { local, attachment, download, size }) {
    const { useRef, useState, useEffect } = React;
    const photo = (m) => ["image/png", "image/jpeg", "image/webp"].includes(m?.mime);
    function Picture({ src, blob, alt, failed }) {
      const [inline, setInline] = useState("");
      const [fallback, start] = useState(false);
      useEffect(() => {
        if (!fallback) return;
        const reader = new FileReader();
        reader.onload = () => setInline(reader.result);
        reader.onerror = () => setInline(null);
        reader.readAsDataURL(blob);
        return () => reader.abort();
      }, [fallback, blob]);
      useEffect(() => {
        if (inline === null) failed();
      }, [inline, failed]);
      if (fallback && !inline) return /* @__PURE__ */ React.createElement("span", null, "正在加载图片…");
      return /* @__PURE__ */ React.createElement(
        "img",
        {
          src: inline || src,
          alt,
          decoding: "async",
          onError: () => {
            if (fallback || blob.size > 12 * 1024 * 1024) failed();
            else start(true);
          }
        }
      );
    }
    function Thumbnail({ entry, open }) {
      const ref = useRef(null);
      const [src, setSrc] = useState("");
      const [attempt, retry] = useState(0);
      const { shared, path, name: name2, alt } = entry;
      useEffect(() => {
        const request = new AbortController();
        const { signal } = request;
        let url, started = false;
        async function load() {
          if (started || signal.aborted) return;
          started = true;
          try {
            const blob = shared ? await attachment(shared, signal) : await local(path, signal);
            if (signal.aborted) return;
            const type = shared ? shared.mime : images[name2.split(".").pop().toLowerCase()];
            const image = blob.slice(0, blob.size, type);
            url = URL.createObjectURL(image);
            setSrc({ url, blob: image });
          } catch {
            if (!signal.aborted) setSrc(null);
          }
        }
        const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver((rows) => {
          if (rows.some((row) => row.isIntersecting)) {
            observer.disconnect();
            void load();
          }
        }, { rootMargin: "160px" }) : null;
        if (observer) observer.observe(ref.current);
        else void load();
        return () => {
          observer?.disconnect();
          request.abort();
          if (url) URL.revokeObjectURL(url);
        };
      }, [shared?.seq, shared?.mime, path, name2, attempt]);
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          className: "cc-thumbnail",
          ref,
          "aria-label": (src === null ? "重试图片 " : "放大图片 ") + name2,
          onClick: () => {
            if (src === null) {
              setSrc("");
              retry((n) => n + 1);
            } else if (src) open(entry);
          }
        },
        src ? /* @__PURE__ */ React.createElement(Picture, { key: src.url, src: src.url, blob: src.blob, alt: alt || name2, failed: () => setSrc(null) }) : /* @__PURE__ */ React.createElement("span", null, src === null ? "图片加载失败，点击重试" : "正在加载图片…")
      );
    }
    function Preview({ file, close }) {
      const ref = useRef();
      const [data, show] = useState(null);
      useEffect(() => {
        const dialog = ref.current;
        const request = new AbortController();
        const { signal } = request;
        let url;
        async function load() {
          const blob = file.shared ? await attachment(file.shared, signal) : await local(file.path, signal);
          if (signal.aborted) return;
          const ext = file.name.split(".").pop().toLowerCase();
          const image = photo(file.shared) ? file.shared.mime : images[ext];
          if (image && (!file.shared || image === file.shared.mime)) {
            const picture = blob.slice(0, blob.size, image);
            url = URL.createObjectURL(picture);
            show({ url, blob: picture });
          } else if (textFile.test(ext)) {
            const head = await blob.slice(0, 256 * 1024).text();
            if (head.includes("\0")) throw Error();
            show({ text: head, truncated: blob.size > 256 * 1024 });
          } else if (ext === "xlsx") {
            show({ table: await sheetPreview(new Uint8Array(await blob.arrayBuffer())) });
          } else show({ error: "暂不支持此格式的预览。" });
        }
        dialog.showModal();
        load().catch((e) => {
          if (!signal.aborted) show({ error: e.userMessage || "无法预览，请检查文件格式、大小或访问权限。" });
        });
        return () => {
          request.abort();
          dialog.close();
          if (url) URL.revokeObjectURL(url);
        };
      }, [file]);
      const table = data?.table;
      return /* @__PURE__ */ React.createElement(
        "dialog",
        {
          className: "cc-viewer",
          ref,
          "aria-label": "预览 " + file.name,
          onKeyDown: (e) => e.stopPropagation(),
          onCancel: (e) => {
            e.preventDefault();
            close();
          }
        },
        /* @__PURE__ */ React.createElement("header", { className: "cc-row" }, /* @__PURE__ */ React.createElement(Icon, { i: "file" }), /* @__PURE__ */ React.createElement("div", { className: "cc-space" }, /* @__PURE__ */ React.createElement("b", null, file.name), /* @__PURE__ */ React.createElement("small", { title: file.path }, file.shared ? "会话附件" : file.path)), file.shared && /* @__PURE__ */ React.createElement(Tool, { name: "下载原件 " + file.name, i: "download", onClick: () => download(file.shared) }), /* @__PURE__ */ React.createElement(Tool, { name: "关闭文件预览", i: "close", onClick: close })),
        /* @__PURE__ */ React.createElement("div", { className: "cc-view-content" }, !data && /* @__PURE__ */ React.createElement("p", null, "正在读取文件…"), data?.error && /* @__PURE__ */ React.createElement("p", { role: "alert" }, data.error, file.shared ? " 可以下载原件。" : ""), data?.url && /* @__PURE__ */ React.createElement(Picture, { key: data.url, src: data.url, blob: data.blob, alt: file.name, failed: () => show({ error: "图片加载失败。" }) }), data?.text !== void 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("pre", null, data.text || "空文件"), data.truncated && /* @__PURE__ */ React.createElement("small", null, "仅显示前 256 KiB。")), table && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, table.name, " · 仅显示单元格内容", table.truncated ? "，已截断" : ""), /* @__PURE__ */ React.createElement("table", null, /* @__PURE__ */ React.createElement("tbody", null, table.rows.map((row, i) => /* @__PURE__ */ React.createElement("tr", { key: i }, Array.from({ length: table.cols }, (_, j) => /* @__PURE__ */ React.createElement("td", { key: j }, row[j]))))))))
      );
    }
    return function MessageFiles({ text = "", shared, own = false }) {
      const [file, open] = useState(null);
      const chunks = [];
      let pos = 0;
      const link = (entry, key) => /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          key,
          className: "cc-file-link",
          title: entry.shared ? "预览会话附件 · " + entry.name : "在当前 DSH 会话中预览 · " + entry.path,
          onClick: () => open(entry)
        },
        /* @__PURE__ */ React.createElement(Icon, { i: "file" }),
        /* @__PURE__ */ React.createElement("span", null, entry.name)
      );
      let embedded = false;
      for (const ref of fileReferences(text, { images: true })) {
        const match2 = shared?.filename === ref.name;
        if (!match2 && !own) continue;
        const entry = { ...ref, shared: match2 ? shared : null };
        chunks.push(text.slice(pos, ref.start));
        if (ref.kind === "image" && (match2 ? photo(shared) : own)) {
          embedded = embedded || match2;
          chunks.push(/* @__PURE__ */ React.createElement(Thumbnail, { key: ref.start + ":" + (match2 ? shared.seq : ref.path), entry, open }));
        } else chunks.push(link(entry, ref.start));
        pos = ref.end;
      }
      return /* @__PURE__ */ React.createElement(React.Fragment, null, chunks, text.slice(pos), photo(shared) && !embedded && /* @__PURE__ */ React.createElement(Thumbnail, { key: "photo" + shared.seq, entry: { shared, name: shared.filename }, open }), shared && /* @__PURE__ */ React.createElement("div", { className: "cc-file cc-row" }, /* @__PURE__ */ React.createElement("div", { className: "cc-space" }, link({ shared, name: shared.filename }, "attachment"), /* @__PURE__ */ React.createElement("small", null, size(shared.size))), /* @__PURE__ */ React.createElement(Tool, { i: "download", name: "下载 " + shared.filename, onClick: () => download(shared) })), file && /* @__PURE__ */ React.createElement(Preview, { file, close: () => open(null) }));
    };
  }

  // plugin/src/selection.js
  function counts(rows, selected) {
    let total = 0, on = 0;
    for (const row of rows) if (!row.private) {
      total++;
      if (selected.has(row.id)) on++;
    }
    return { total, on, all: !!total && total === on, some: on > 0 && on < total };
  }
  function change(rows, selected, on) {
    const next = new Set(selected);
    for (const r of rows) {
      if (r.private || !on) next.delete(r.id);
      else next.add(r.id);
    }
    return next;
  }
  function match(rows, query, view, selected) {
    const s = query.trim().toLowerCase();
    return rows.filter((r) => (!s || [r.kind, r.workspace, r.title].join(" ").toLowerCase().includes(s)) && (view === "all" || (view === "private" ? r.private : selected.has(r.id) && !r.private)));
  }
  function groups(rows) {
    const sets = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const key = JSON.stringify([row.kind, row.workspace]);
      if (!sets.has(key)) sets.set(key, { key, kind: row.kind, workspace: row.workspace, rows: [] });
      sets.get(key).rows.push(row);
    }
    return [...sets.values()];
  }
  function combine(parts) {
    const freq = /* @__PURE__ */ new Map();
    for (const part of parts) {
      const lines2 = new Set(part.split("\n").map((s) => s.trim()).filter(Boolean));
      for (const line of lines2) freq.set(line, (freq.get(line) || 0) + 1);
    }
    const lines = [...freq.keys()];
    if (lines.join("\n").length <= 4e3) return { text: lines.join("\n"), omitted: 0 };
    lines.sort((a, b) => freq.get(b) - freq.get(a));
    let text = "", omitted = 0;
    for (const line of lines) {
      const next = text ? text + "\n" + line : line;
      if (next.length <= 4e3) text = next;
      else omitted++;
    }
    return { text, omitted };
  }

  // plugin/src/studio.jsx
  function initializeUI(React, Icon, Tool) {
    const { useEffect, useRef, useState } = React;
    const logos = { "DSH": "D", "Codex": "C", "Claude Code": "A", "OpenClaw": "O", "OMP": "π" };
    const short = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
    function Check({ label, rows, selected, pick }) {
      const { total, all, some } = counts(rows, selected);
      return /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "checkbox",
          "aria-label": label,
          checked: all,
          disabled: !total,
          "aria-checked": some ? "mixed" : all,
          ref: (e) => {
            if (e) e.indeterminate = some;
          },
          onChange: (e) => pick(rows, e.target.checked)
        }
      );
    }
    function Mark({ locked }) {
      return /* @__PURE__ */ React.createElement("svg", { width: "15", height: "15", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round" }, /* @__PURE__ */ React.createElement("rect", { width: "15", height: "11", x: "4.5", y: "10", rx: "2.5" }), /* @__PURE__ */ React.createElement("path", { d: locked ? "M7.5 10V7a4.5 4.5 0 0 1 9 0v3" : "M7.5 10V7a4.5 4.5 0 0 1 9 0" }), /* @__PURE__ */ React.createElement("path", { d: "M12 14v3" }));
    }
    function Workspace({ group: g, selected, pick, preview, lock, busy }) {
      const [open, expand] = useState(true);
      const [limit2, more] = useState(50);
      const { rows, workspace, kind } = g;
      const n = counts(rows, selected);
      return /* @__PURE__ */ React.createElement("div", { className: "cs-group" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cs-groupbar" }, /* @__PURE__ */ React.createElement(Check, { label: "选择工作区 " + workspace, ...{ rows, selected, pick } }), /* @__PURE__ */ React.createElement("button", { className: "cc-row cc-space", title: workspace, "aria-expanded": open, onClick: () => expand(!open) }, /* @__PURE__ */ React.createElement(Icon, { i: "down" }), /* @__PURE__ */ React.createElement("b", { className: "cs-title" }, short(workspace)), /* @__PURE__ */ React.createElement("small", null, kind, " · ", workspace)), /* @__PURE__ */ React.createElement("small", null, n.on, " / ", n.total)), open && rows.slice(0, limit2).map((r) => /* @__PURE__ */ React.createElement("div", { key: r.id, className: "cs-entry cc-row" + (r.private ? " cs-locked" : selected.has(r.id) ? " cs-on" : "") }, /* @__PURE__ */ React.createElement(Check, { label: "选择会话 " + r.title, rows: [r], ...{ selected, pick } }), /* @__PURE__ */ React.createElement("button", { className: "cc-space cs-topic", title: r.title, disabled: r.private, onClick: () => pick([r], !selected.has(r.id)) }, r.title), /* @__PURE__ */ React.createElement("small", { className: "cs-date" }, r.time ? new Date(r.time).toLocaleDateString("zh-CN") : ""), !r.private && /* @__PURE__ */ React.createElement("button", { className: "cs-preview", onClick: () => preview(r), disabled: busy }, "预览"), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "cs-private",
          disabled: busy,
          title: r.private ? "解除私人标记，仍保持未选" : "标为私人，后续全选将跳过",
          "aria-label": (r.private ? "解除私人 " : "标为私人 ") + r.title,
          onClick: () => lock(r)
        },
        /* @__PURE__ */ React.createElement(Mark, { locked: r.private }),
        r.private ? "已排除" : "私人"
      ))), open && rows.length > limit2 && /* @__PURE__ */ React.createElement("button", { onClick: () => more(limit2 + 50) }, "再显示 50 条 · 剩余 ", rows.length - limit2));
    }
    return function Studio({ rpc, exit, sessions }) {
      const [stage, step] = useState("intro"), [profile, update] = useState(null);
      const [all, setAll] = useState([]), [kind, focus] = useState("全部"), [sources, setSources] = useState([]);
      const [query, search] = useState(""), [view, filter] = useState("all"), [selected, choose] = useState(/* @__PURE__ */ new Set());
      const [mode, method] = useState("notes"), [busy, doing] = useState(false), [error, fail] = useState("");
      const [omitted, setOmitted] = useState(0);
      const [sample, peek] = useState(null), [progress, show] = useState(0), [summary, edit] = useState(""), [report, record] = useState([]);
      const key = useRef(""), abort = useRef(null);
      const call = (fn, data = {}) => rpc(fn, { ...data, key: key.current }, abort.current?.signal);
      const job = async (fn) => {
        if (busy) return;
        const run = new AbortController();
        abort.current = run;
        doing(true);
        fail("");
        try {
          await fn(run.signal);
        } catch (e) {
          if (!run.signal.aborted) fail(e.message || "操作中断，请重试");
        } finally {
          if (abort.current === run) {
            abort.current = null;
            doing(false);
          }
        }
      };
      useEffect(() => {
        job(async () => update(await call("profile")));
        return () => {
          abort.current?.abort();
          if (key.current) rpc("close", { key: key.current }).catch(() => {
          });
        };
      }, []);
      const rows = all.filter((r) => kind === "全部" || r.kind === kind);
      const visible = match(rows, query, view, selected);
      const chosen = all.filter((r) => !r.private && selected.has(r.id));
      const locked = all.filter((r) => r.private).length;
      const n = chosen.length;
      const pick = (items, on) => choose((prev) => change(items, prev, on));
      const reset = () => {
        search("");
        filter("all");
        focus("全部");
        peek(null);
      };
      const scan = () => job(async (signal) => {
        if (key.current) await call("close");
        const init = await call("start");
        key.current = init.key;
        reset();
        setAll([]);
        choose(/* @__PURE__ */ new Set());
        record([]);
        edit("");
        setSources(init.kinds.map((kind2) => ({ kind: kind2, status: "扫描中" })));
        method(init.model ? "model" : "notes");
        step("choose");
        const results = await Promise.all(init.kinds.map(async (k) => {
          const { rows: rows2, status } = await call("list", { kind: k });
          if (k === "DSH") {
            const byId = sessions?.list?.getSnapshot()?.byId || {};
            for (const r of rows2) {
              const meta = byId[r.session];
              if (meta?.title) r.title = meta.title;
              if (meta?.updatedAt) r.time = meta.updatedAt;
            }
          }
          if (!signal.aborted) setSources((old) => old.map((s) => s.kind === k ? { kind: k, status } : s));
          return rows2;
        }));
        const items = results.flat();
        setAll(items);
      });
      const privacy = (row) => job(async () => {
        if (!row.private && row.included && !window.confirm("标为私人会清除这台主机上所有引用此会话的 Chief 档案，之后可重新生成。继续吗？")) return;
        peek(null);
        const result = await call("privacy", { id: row.id, locked: !row.private });
        setAll((prev) => prev.map((r) => r.id === row.id ? { ...r, private: !r.private, included: false } : r));
        pick([row], false);
        if (result.invalidated) {
          update(await call("profile"));
          fail("已清除引用这段私人会话的本机档案。");
        }
      });
      const preview = (r) => job(async () => peek({ row: r, text: (await call("preview", { id: r.id })).text }));
      const generate = () => job(async (signal) => {
        step("run");
        show(0);
        peek(null);
        try {
          await call("reset");
        } catch (e) {
          if (!signal.aborted) step("choose");
          throw e;
        }
        const logs = [], parts = [];
        for (const r of chosen) {
          if (signal.aborted) return;
          try {
            const result = await call("extract", { id: r.id, mode });
            if (result.text) parts.push(result.text);
            logs.push({ row: r, reason: result.skip });
          } catch (e) {
            if (signal.aborted) return;
            logs.push({ row: r, reason: e.message });
          }
          show(logs.length);
        }
        if (signal.aborted) return;
        record(logs);
        const draft = combine(parts);
        edit(draft.text);
        setOmitted(draft.omitted);
        step("review");
      });
      const back = () => {
        abort.current?.abort();
        doing(false);
        step("choose");
        edit("");
        record([]);
        fail("");
      };
      const save = () => job(async () => {
        await call("save", { text: summary });
        key.current = "";
        update(await call("profile"));
        step("saved");
      });
      const forget = () => job(async () => {
        if (window.confirm("清除本机的 Chief 档案？私人排除名单会保留。")) {
          await call("forget");
          update(await call("profile"));
        }
      });
      const intro = stage === "intro" || stage === "saved";
      const tabs = [["all", "全部"], ["picked", "已选"], ["private", "私人"]];
      const ok = report.filter((x) => !x.reason).length;
      const countLabel = n + " 段会话 · " + groups(chosen).length + " 个工作区";
      const exitSafe = () => {
        if (stage === "run" || stage === "review") {
          if (!window.confirm("退出会丢弃尚未保存的草稿，是否继续？")) return;
        }
        exit();
      };
      return /* @__PURE__ */ React.createElement("div", { className: "cc cs", onKeyDown: (e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          if (sample) peek(null);
          else exitSafe();
        }
      } }, /* @__PURE__ */ React.createElement("header", { className: "cc-row cs-head" }, /* @__PURE__ */ React.createElement(Icon, { i: "shield" }), /* @__PURE__ */ React.createElement("b", { className: "cc-space" }, "创建自己的数字分身-初始化"), /* @__PURE__ */ React.createElement("div", { className: "cc-row cs-steps" }, ["选择会话", "生成草稿", "确认档案"].map((s, i) => /* @__PURE__ */ React.createElement("span", { key: s, className: i === (stage === "review" || stage === "saved" ? 2 : stage === "run" ? 1 : 0) ? "cs-active" : "" }, i + 1, "　", s))), /* @__PURE__ */ React.createElement(Tool, { name: "关闭初始化", i: "close", onClick: exitSafe })), error && /* @__PURE__ */ React.createElement("div", { className: "cc-error", role: "alert" }, error), intro && /* @__PURE__ */ React.createElement("div", { className: "cs-intro" }, /* @__PURE__ */ React.createElement("span", { className: "cc-logo" }, /* @__PURE__ */ React.createElement(Icon, { i: "shield" })), /* @__PURE__ */ React.createElement("h2", null, profile?.text ? stage === "saved" ? "Chief 档案已保存" : "我的本机档案" : "让 Chief 了解你的工作"), profile?.text ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, new Date(profile.updated).toLocaleDateString("zh-CN"), " · 来自 ", profile.count, " 段会话 · 仅用于私下起草"), /* @__PURE__ */ React.createElement("div", { className: "cs-result" }, profile.text)) : /* @__PURE__ */ React.createElement("p", null, "选择想让 Chief 学习的工作对话，提炼你的职责、协作习惯和表达偏好。"), /* @__PURE__ */ React.createElement("div", { className: "cs-tips" }, /* @__PURE__ */ React.createElement("b", null, "由你决定从哪些会话学习"), /* @__PURE__ */ React.createElement("p", null, "点击扫描后，读取 DSH 主机上的会话目录，以及 Codex、Claude Code、OpenClaw、OMP 的索引和日志开头（可能含对话片段）。只有你选定的会话才会用于生成档案。"), /* @__PURE__ */ React.createElement("b", null, "私人会话始终跳过"), /* @__PURE__ */ React.createElement("p", null, "标记保存在本机。其他会话默认不勾选，批量选择不会覆盖私人标记。"), /* @__PURE__ */ React.createElement("b", null, "档案仅供本人使用"), /* @__PURE__ */ React.createElement("p", null, "记录与档案不上传团队服务器。保存前可修改，不会更改公开问答或自动代答权限。")), /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: busy || !profile, onClick: scan }, profile?.text ? "重新选择会话" : "扫描本机会话"), /* @__PURE__ */ React.createElement("button", { onClick: exitSafe }, profile?.text ? "完成" : "稍后设置"), profile?.text && /* @__PURE__ */ React.createElement("button", { className: "cs-remove", onClick: forget }, "清除档案"))), stage === "choose" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "cs-bar cc-row" }, /* @__PURE__ */ React.createElement("div", { className: "cc-space" }, /* @__PURE__ */ React.createElement("h2", null, "选择让分身学习的会话"), /* @__PURE__ */ React.createElement("p", null, "按来源或工作区批量选择，也可以逐条勾选。")), /* @__PURE__ */ React.createElement("button", { className: "cc-outline", disabled: busy, onClick: scan }, "重新扫描")), /* @__PURE__ */ React.createElement("div", { className: "cs-columns" }, /* @__PURE__ */ React.createElement("nav", { className: "cs-nav" }, /* @__PURE__ */ React.createElement("div", { className: "cs-kicker" }, "会话来源"), ["全部", ...sources.map((s) => s.kind)].map((k, i) => {
        const list = all.filter((r) => k === "全部" || r.kind === k), stat = counts(list, selected);
        return /* @__PURE__ */ React.createElement("div", { key: k, className: "cc-row cs-source" + (kind === k ? " cs-current" : "") }, /* @__PURE__ */ React.createElement(Check, { label: "全选来源 " + k, rows: list, ...{ selected, pick } }), /* @__PURE__ */ React.createElement("button", { className: "cc-row cc-space", "aria-pressed": kind === k, onClick: () => {
          focus(k);
          filter("all");
          search("");
          peek(null);
        } }, /* @__PURE__ */ React.createElement("span", { className: "cs-sign cs-sign" + i }, logos[k] || "Σ"), /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, i ? k : "全部来源", i > 0 && sources[i - 1].status && /* @__PURE__ */ React.createElement("small", null, sources[i - 1].status)), /* @__PURE__ */ React.createElement("small", null, stat.on ? stat.on + "/" : "", stat.total)));
      }), /* @__PURE__ */ React.createElement("div", { className: "cs-privacy" }, /* @__PURE__ */ React.createElement(Mark, { locked: true }), /* @__PURE__ */ React.createElement("b", null, locked, " 段私人会话"), /* @__PURE__ */ React.createElement("p", null, "左侧勾选整个来源，不受搜索限制。计数不含私人会话。"))), /* @__PURE__ */ React.createElement("div", { className: "cs-list" }, /* @__PURE__ */ React.createElement("div", { className: "cs-filters" }, /* @__PURE__ */ React.createElement("input", { type: "search", "aria-label": "搜索工作区或会话", placeholder: "搜索工作区或会话", value: query, onChange: (e) => search(e.target.value) }), /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, /* @__PURE__ */ React.createElement("button", { disabled: !counts(visible, selected).total, onClick: () => pick(visible, !counts(visible, selected).all) }, counts(visible, selected).all ? "取消当前选择" : "全选当前结果")), tabs.map(([key2, label]) => /* @__PURE__ */ React.createElement("button", { key: key2, "aria-pressed": key2 === view, onClick: () => filter(key2) }, label, " ", match(rows, query, key2, selected).length)))), /* @__PURE__ */ React.createElement("div", { className: "cs-scroll", key: kind + view + query }, !visible.length && /* @__PURE__ */ React.createElement("div", { className: "cs-blank" }, busy ? "正在读取会话目录…" : all.length ? "当前筛选下没有会话" : "没有找到支持的会话，请检查 DSH 主机上的来源目录。"), groups(visible).map((g) => /* @__PURE__ */ React.createElement(Workspace, { key: g.key, group: g, ...{ selected, pick, preview, busy }, lock: privacy }))), sample && /* @__PURE__ */ React.createElement("div", { className: "cs-sample" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("b", { className: "cc-space" }, "本人文本预览 · ", sample.row.title), /* @__PURE__ */ React.createElement(Tool, { name: "关闭预览", i: "close", onClick: () => peek(null) })), /* @__PURE__ */ React.createElement("p", null, sample.text)))), /* @__PURE__ */ React.createElement("footer", { className: "cs-foot cc-row" }, /* @__PURE__ */ React.createElement("div", { className: "cc-space" }, /* @__PURE__ */ React.createElement("b", null, "已选 ", countLabel), /* @__PURE__ */ React.createElement("small", null, mode === "model" ? "仅发送给 DSH 主机的本地模型" : "本机摘录自述和偏好，不调用模型", " · 每段最多 6,000 字")), /* @__PURE__ */ React.createElement("button", { disabled: !n, onClick: () => choose(/* @__PURE__ */ new Set()) }, "清空选择"), /* @__PURE__ */ React.createElement("select", { value: mode, "aria-label": "档案生成方式", onChange: (e) => method(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "notes" }, "本机摘录"), /* @__PURE__ */ React.createElement("option", { value: "model", disabled: !profile?.model }, profile?.model ? "本地模型" : "模型未配置")), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: busy || !n, onClick: generate }, "生成档案草稿"))), stage === "run" && /* @__PURE__ */ React.createElement("div", { className: "cs-intro" }, /* @__PURE__ */ React.createElement("h2", null, "正在本机整理"), /* @__PURE__ */ React.createElement("p", null, progress, " / ", n, " 段会话"), /* @__PURE__ */ React.createElement("progress", { max: n, value: progress }), /* @__PURE__ */ React.createElement("p", null, chosen[progress]?.title), /* @__PURE__ */ React.createElement("button", { className: "cc-outline", onClick: back }, "停止并返回")), stage === "review" && /* @__PURE__ */ React.createElement("div", { className: "cs-intro" }, /* @__PURE__ */ React.createElement("h2", null, "核对 Chief 的本机档案"), /* @__PURE__ */ React.createElement("p", null, "提取 ", ok, " 段，跳过 ", n - ok, " 段。请删除不准确或敏感的信息，再确认保存。"), omitted > 0 && /* @__PURE__ */ React.createElement("p", null, "草稿已优先保留重复出现的内容，有 ", omitted, " 条摘录因长度限制未写入。可以返回缩小范围后重试。"), /* @__PURE__ */ React.createElement("details", { open: !ok }, /* @__PURE__ */ React.createElement("summary", null, "查看处理明细"), /* @__PURE__ */ React.createElement("div", { className: "cs-log" }, report.map(({ row, reason }) => /* @__PURE__ */ React.createElement("p", { key: row.id }, row.kind, " · ", row.title, "　", reason || "已提取")))), /* @__PURE__ */ React.createElement("textarea", { "aria-label": "档案草稿", rows: 10, value: summary, onChange: (e) => edit(e.target.value), placeholder: "未提取到本人自述，请返回调整选择或配置本机模型。" }), /* @__PURE__ */ React.createElement("small", null, summary.length > 4e3 ? "请精简至 4000 字内再保存。" : "", summary.length, " / 4000 字 · 仅保存在本机，重新保存将替换上一版。"), /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("button", { onClick: back }, "返回选择"), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: busy || !ok || !summary.trim() || summary.length > 4e3, onClick: save }, "确认保存到本机"))));
    };
  }

  // plugin/src/studio.css
  var studio_default = ".cc.cs{display:flex;flex:1;flex-direction:column;min-height:0;width:100%;height:100%;color:var(--ink);background:var(--base);min-width:0;container:studio / inline-size;overflow:hidden}\n.cc.cs .cs-head,.cc.cs .cs-foot{flex:none;padding:14px 24px;border-bottom:1px solid var(--line);gap:12px}\n.cc.cs .cs-head>svg,.cc .cc-init,.cc.cs .cs-active,.cc.cs .cs-filters button[aria-pressed=true]{color:var(--accent)}\n.cc.cs .cs-steps{font-size:13px;gap:22px;margin-right:18px;color:var(--muted)}\n.cc.cs .cs-active{font-weight:600}\n.cs-intro{width:min(620px,92%);overflow-y:auto;margin:auto;padding:28px 12px;display:flex;flex-direction:column;gap:15px;scrollbar-width:thin}\n.cs-intro>*{flex:none}\n.cs-intro h2,.cs-bar h2{font-size:22px;letter-spacing:-.4px;font-weight:600}\n.cs-tips{border:1px solid var(--line);padding:18px 22px;border-radius:14px}\n.cs-tips p{font-size:13px;margin-top:5px;line-height:1.7}\n.cs-tips b{display:block}\n.cs-tips p+b{margin-top:15px}\n.cs-result,.cs-log{font-size:14px;line-height:1.75;overflow:auto;max-height:215px;border-radius:12px;padding:16px;background:var(--wash);white-space:pre-wrap;overflow-wrap:anywhere}\n.cs-intro textarea,.cs-filters input{display:block;width:100%;font:inherit;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--wash);color:var(--ink);outline-color:var(--a);resize:vertical}\n.cs-intro progress{accent-color:var(--a);width:100%;height:10px}\n.cs-intro summary{cursor:pointer}\n.cc.cs .cs-remove{color:#d46354;margin-left:auto}\n.cc.cs .cs-bar{padding:22px 30px 18px}\n.cs-bar p{font-size:13px;margin-top:4px}\n.cs-columns{display:grid;grid-template-columns:minmax(198px,24%) 1fr;overflow:hidden;flex:1;min-height:0;margin:0 28px 20px;border:1px solid var(--line);border-radius:16px}\n.cs-nav{display:flex;flex-direction:column;gap:4px;overflow:auto;padding:18px 12px;border-right:1px solid var(--line);background:color-mix(in srgb,var(--ink) 2%,transparent)}\n.cs-kicker{font-size:12px;margin:0 10px 10px;color:var(--muted);font-weight:600}\n.cs input[type=checkbox]{width:15px;height:15px;flex:none;accent-color:var(--a);cursor:pointer;margin:0}\n.cs input[type=checkbox]:disabled{cursor:default;opacity:.4}\n.cc.cs .cs-source{padding:0 10px;border-radius:9px;gap:9px}\n.cc.cs .cs-source:first-of-type{margin-bottom:6px}\n.cc.cs .cs-source button{padding:9px 0;min-height:44px;gap:9px;font-size:14px}\n.cc.cs .cs-source button:hover{background:transparent}\n.cs-source:hover{background:var(--wash)}\n.cs-source.cs-current,.cs-filters button[aria-pressed=true]{background:var(--soft)}\n.cs-source.cs-current button{font-weight:600}\n.cs-sign{display:grid;place-items:center;width:25px;height:25px;flex:none;border-radius:8px;font-size:13px;font-weight:600;color:var(--accent);background:var(--soft)}\n.cs-sign2{color:var(--ink);background:var(--wash)}\n.cs-sign3,.cs-sign4{background:#e9825222;color:#d17540}\n.cs-sign3{font-size:15px}\n.cs-sign4{color:#cd5956;background:#d858581c}\n.cs-sign5{color:#339d87;background:#39ad9521}\n.cs-privacy{margin-top:auto;font-size:12px;padding:20px 9px 4px;color:var(--muted)}\n.cs-privacy svg{display:inline;vertical-align:middle;margin-right:5px}\n.cs-privacy p{margin-top:5px}\n.cs-list{display:flex;flex-direction:column;min-height:0;min-width:0}\n.cs-filters{padding:16px 18px 9px;display:flex;flex-direction:column;gap:10px}\n.cc.cs .cs-filters input{padding:8px 12px}\n.cs-filters .cc-space button{color:var(--accent)}\n.cc.cs .cs-filters button{padding:4px 9px}\n.cs-scroll{overflow:auto;flex:1;scrollbar-width:thin}\n.cs-blank{text-align:center;padding:56px 12px;color:var(--muted)}\n.cs-group{padding:0 16px;margin-bottom:10px}\n.cc.cs .cs-groupbar{gap:9px;background:var(--wash);border-radius:9px;padding:4px 12px}\n.cc.cs .cs-groupbar button{padding:6px 0}\n.cs-groupbar .cs-title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:55%}\n.cs-groupbar .cc-space svg{width:14px}\n.cs-groupbar button[aria-expanded=false] svg{transform:rotate(-90deg)}\n.cs-groupbar small{font-weight:400;min-width:0}\n.cs-groupbar>small{flex:none}\n.cc.cs .cs-entry{min-height:45px;gap:9px;padding:3px 8px 3px 34px;border-bottom:1px solid var(--line)}\n.cc.cs .cs-entry:last-child{border-bottom:0}\n.cc.cs .cs-entry .cs-topic{justify-content:start;display:block;padding:6px 0;font-size:14px}\n.cc.cs .cs-entry.cs-on .cs-topic{color:var(--accent)}\n.cc.cs .cs-entry .cs-topic:hover{background:none}\n.cc.cs .cs-entry .cs-date{min-width:72px;text-align:right}\n.cc.cs .cs-entry .cs-private,.cc.cs .cs-entry .cs-preview{font-size:12px;padding:5px;color:var(--muted)}\n.cc.cs .cs-entry.cs-locked .cs-private{color:var(--ink);background:var(--wash)}\n.cs-sample{padding:12px 20px 16px;border-top:1px solid var(--line);max-height:35%;overflow:auto}\n.cs-sample p{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}\n.cc.cs .cs-foot{border-top:1px solid var(--line);border-bottom:0;padding:16px 28px}\n.cc.cs .cs-foot select{max-width:115px}\n@container studio (max-width:800px){\n  .cc.cs .cs-steps,.cs-date,.cs-privacy,.cs-kicker{display:none}\n  .cs-columns{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr);margin:0 12px 12px}\n  .cs-nav{flex-direction:row;overflow-x:auto;padding:6px 8px;border-right:0;border-bottom:1px solid var(--line)}\n  .cs-source{flex:none}\n  .cc.cs .cs-bar,.cc.cs .cs-foot{padding:12px 16px;gap:5px}\n  .cc.cs .cs-entry{padding-left:14px}\n  .cs-foot{flex-wrap:wrap}\n  .cs-foot .cc-space{flex-basis:100%}\n}\n@container studio (max-width:480px){\n  .cc.cs .cs-head{padding:9px}\n  .cs-group{padding-inline:6px}\n  .cc.cs .cs-entry{gap:5px;padding:2px 5px}\n  .cc.cs .cs-filters{padding:9px}\n  .cc.cs .cs-filters .cc-row{flex-wrap:wrap;gap:3px}\n  .cc.cs .cs-filters button{padding-inline:4px}\n  .cs-bar p{display:none}\n  .cs-bar h2{font-size:17px}\n}\n";

  // plugin/src/service.js
  var ID = "chiefchat.endpoint";
  function endpoint() {
    try {
      return localStorage.getItem(ID) || "";
    } catch {
      return "";
    }
  }
  function service() {
    let controller, token = "", base = "", generation = 0;
    const subs = /* @__PURE__ */ new Set();
    const fresh = () => ({ data: null, room: null, side: "", error: "", connecting: false, offline: false });
    let state = fresh();
    const set = (patch) => {
      state = { ...state, ...patch };
      for (const fn of subs) fn();
    };
    const api = async (path, body, blob = false, signal) => {
      const gen = generation;
      const form = body instanceof FormData;
      const r = await fetch(base + "/v1/" + path, {
        method: body ? "POST" : "GET",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { Authorization: "Bearer " + token, ...body && !form ? { "Content-Type": "application/json" } : {} },
        body: body ? form ? body : JSON.stringify(body) : void 0,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
      });
      if (gen !== generation) throw new DOMException("Stopped", "AbortError");
      if (!r.ok) throw Object.assign(Error((await r.json().catch(() => null))?.error || "请求失败 " + r.status), { status: r.status });
      const result = await (blob ? r.blob() : r.json());
      if (gen !== generation) throw new DOMException("Stopped", "AbortError");
      return result;
    };
    const logout = (error = "") => {
      generation++;
      controller?.abort();
      token = "";
      set({ ...fresh(), error });
    };
    async function watch(gen) {
      let pause = 1e3;
      while (gen === generation) {
        try {
          const result = await api("sync?since=" + (state.data?.rev ?? -1));
          if (gen !== generation) return;
          if (result.rooms) {
            const selected = state.room ?? result.rooms[0]?.id;
            set({ data: result, connecting: false, offline: false, room: selected });
          } else if (state.offline) set({ offline: false });
          pause = 1e3;
        } catch (e) {
          if (gen !== generation) return;
          if (!state.data || e.status === 401 || e.status === 403) return logout(e.status ? e.message : "连接失败，请检查服务地址、证书和网络。");
          set({ offline: true });
          await new Promise((resolve) => setTimeout(resolve, pause));
          pause = Math.min(15e3, pause * 2);
        }
      }
    }
    return {
      api,
      set,
      logout,
      origin: () => base,
      get: () => state,
      subscribe(fn) {
        subs.add(fn);
        return () => subs.delete(fn);
      },
      login(address, code) {
        try {
          const url = new URL(address.trim());
          if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw Error();
          if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw Error();
          base = url.origin;
        } catch {
          return set({ error: "请输入 HTTPS 服务根地址。本机测试可用 http://127.0.0.1:8787" });
        }
        if (!/^[\w-]{43}$/.test(code.trim())) return set({ error: "接入码格式不正确，请向管理员获取。" });
        logout();
        controller = new AbortController();
        token = code.trim();
        try {
          localStorage.setItem(ID, base);
        } catch {
        }
        set({ connecting: true });
        watch(generation);
      },
      async refresh() {
        const result = await api("sync");
        if (!state.data || state.data.rev <= result.rev) set({ data: result, offline: false });
      }
    };
  }

  // plugin/src/style.css
  var style_default = ".cc{--ink:var(--dsw-alias-label-primary,#24272b);--muted:var(--dsw-alias-label-secondary,#787d84);--base:var(--dsw-alias-bg-base,white);--line:var(--dsw-alias-border-l3,#8883);--wash:color-mix(in srgb,var(--ink) 5%,transparent);--a:#4972df;--accent:color-mix(in srgb,#5385ff 72%,var(--ink));--soft:color-mix(in srgb,#5585f7 14%,transparent);color:var(--ink);font-size:14px;line-height:1.55;min-width:0}\n.cc *{box-sizing:border-box}\n.cc :is(h2,h3,p){margin:0}\n.cc button,.cc input,.cc select,.cc textarea{font:inherit;color:inherit}\n.cc button{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;border:none;background:none;min-width:0;border-radius:8px;padding:6px 10px;flex:none;font-size:13px}\n.cc button:not(:disabled):hover{background:var(--wash)}\n.cc button:disabled{opacity:.46;cursor:default}\n.cc button.cc-primary{background:var(--a);color:white;padding:8px 15px;font-weight:500}\n.cc button.cc-primary:hover{background:#365cc4}\n.cc button.cc-outline{border:1px solid var(--line)}\n.cc .cc-icon{padding:5px}\n.cc svg{flex:none;display:block}\n.cc .cc-row{display:flex;align-items:center;gap:8px;min-width:0}\n.cc .cc-space{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}\n.cc .cc-row.cc-space,.cc .cc-person{justify-content:flex-start}\n.cc .cc-muted,.cc p,.cc small,.cc-meta{color:var(--muted)}\n.cc small{font-size:12px;display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:100%}\n.cc-stack{display:flex;flex-direction:column;gap:15px}\n.cc-side{flex:none;order:-1;margin:6px 4px;max-height:min(36vh,360px);overflow-y:auto;scrollbar-width:thin;padding:4px 0;border-block:1px solid var(--line)}\n.cc-side button{padding:5px 7px;line-height:1.45}\n.cc-side .cc-muted{font-size:12px}\n.cc-side .cc-contact{width:100%;justify-content:flex-start}\n.cc button[aria-current=page],.cc button.cc-person[aria-pressed=true]{background:var(--soft)}\n.cc button[aria-expanded=false] svg{transform:rotate(-90deg)}\n.cc-presence{width:7px;height:7px;background:#33b383;border-radius:50%}\n.cc-off{background:#d48c35}\n.cc-count{background:var(--a);color:white;border-radius:16px;padding:1px 6px;font-size:11px}\n.cc-avatar,.cc-logo{display:grid;place-items:center;flex:none;width:33px;height:33px;border-radius:11px;background:color-mix(in srgb,#2aa884 15%,transparent);color:color-mix(in srgb,#2aa884 65%,var(--ink));font-weight:600}\n.cc-team,.cc-logo,.cc-chip{background:var(--soft);color:var(--accent)}\n.cc-logo,.cc-empty .cc-avatar{width:56px;height:56px;border-radius:17px;font-size:24px}\n.cc-logo svg,.cc-empty svg{width:29px;height:29px}\n.cc-root{container:chat / inline-size;position:relative;display:flex;flex:1;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--base)}\n.cc-main,.cc-thread,.cc-aside{min-width:0;min-height:0;display:flex;flex-direction:column;flex:1;overflow:auto}\n.cc-top,.cc-toolbar{min-height:52px;padding:10px 20px;border-bottom:1px solid var(--line);flex:none}\n.cc-top{font-size:13px}\n.cc-toolbar{min-height:67px}\n.cc-toolbar .cc-avatar{margin-right:4px}\n.cc-aside{flex:0 0 clamp(306px,32%,400px);border-left:1px solid var(--line);background:var(--base)}\n.cc-drawer{padding:20px;overflow:auto}\n.cc-error{background:color-mix(in srgb,#e28a39 13%,var(--base));padding:10px 16px;font-size:13px;text-align:center}\n.cc-toast{position:absolute;max-width:min(480px,96%);top:52px;left:50%;transform:translateX(-50%);border-radius:12px;border:1px solid var(--line);z-index:2}\n.cc-login,.cc-empty{width:min(355px,90%);margin:auto;padding:24px 0}\n.cc-empty{display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center}\n.cc-login h2{margin-bottom:-10px;font-size:23px}\n.cc-login p,.cc-note p{font-size:13px}\n.cc-login small,.cc-stack small,.cc-message>small{white-space:normal;overflow-wrap:anywhere}\n.cc-stack label{font-size:13px}\n.cc-stack :is(input:not([type=checkbox]),textarea),.cc select{width:100%;border:1px solid var(--line);border-radius:9px;padding:10px 12px;background:var(--wash);outline-color:var(--a);margin-top:5px;resize:vertical}\n.cc select{margin:0;font-size:12px;max-width:160px;padding:5px}\n.cc option{background:var(--base)}\n.cc-note,.cc-rule{padding:14px;background:var(--wash);border-radius:12px}\n.cc-note{background:color-mix(in srgb,#2aa884 10%,transparent)}\n.cc-note p{margin-top:6px}\n.cc-auto span{padding:3px;width:30px;background:color-mix(in srgb,var(--ink) 17%,transparent);border-radius:20px}\n.cc-auto span:before{content:'';display:block;background:white;border-radius:50%;width:12px;height:12px}\n.cc-auto[aria-pressed=true] span{background:var(--a)}\n.cc-auto[aria-pressed=true] span:before{margin-left:auto}\n.cc-feed{flex:1;min-height:90px;overflow:auto;scrollbar-width:thin}\n.cc-width{max-width:860px;width:100%;margin:0 auto;padding:0 28px}\n.cc-feed .cc-width{display:flex;flex-direction:column;min-height:100%}\n.cc button.cc-center{margin:12px auto}\n.cc-message{max-width:80%;margin:13px 0;display:flex;flex-direction:column;align-items:flex-start;gap:6px;overflow-wrap:anywhere}\n.cc-message.cc-mine{align-self:flex-end;align-items:flex-end}\n.cc-meta{font-size:12px;flex-wrap:wrap}\n.cc-chip{padding:1px 6px;border-radius:5px}\n.cc-quote{border-left:2px solid var(--line);padding-left:8px}\n.cc-bubble{background:var(--wash);padding:11px 15px;border-radius:4px 16px 16px 16px;white-space:pre-wrap;max-width:100%}\n.cc-mine .cc-bubble{background:var(--soft);border-radius:16px 4px 16px 16px}\n.cc-file{width:min(292px,100%);margin-top:4px;white-space:normal}\n.cc-file img{max-width:100%;max-height:260px;border-radius:10px;object-fit:contain}\n.cc-file .cc-space{white-space:normal}\n.cc-ops{flex-wrap:wrap}\n.cc-ops button{background:var(--wash);padding:4px 8px;font-size:12px}\n.cc-ops button:first-child{color:var(--accent);background:var(--soft)}\n.cc-bottom{padding-bottom:20px;padding-top:8px}\n.cc-compose{border:1px solid var(--line);padding:12px 14px;border-radius:17px;background:color-mix(in srgb,var(--ink) 3%,transparent)}\n.cc-compose:focus-within{border-color:var(--accent)}\n.cc-compose textarea{border:0;outline:0;resize:none;background:transparent;width:100%;padding:4px;color:var(--ink)}\n@container chat (max-width:850px){.cc-aside{position:absolute;inset:0 0 0 auto;width:min(100%,360px);box-shadow:-8px 0 32px #0001}.cc-width{padding-inline:15px}.cc-top,.cc-toolbar{padding:8px 12px;gap:3px}.cc-top button{padding:5px}.cc-message{max-width:94%}}\n@container chat (max-width:460px){.cc-top,.cc-toolbar,.cc-compose .cc-row{flex-wrap:wrap}.cc-top>.cc-space{flex-basis:100%}.cc-compose small{display:none}.cc select{max-width:125px}}\n.cc-private{position:absolute;inset:0 0 0 auto;width:min(100%,360px);box-shadow:-10px 0 42px #0002}\n.cc-file{min-width:min(260px,48cqw);width:auto}\n.cc-message{margin:10px 0}\n.cc-ops button{background:none;color:var(--muted);font-size:12px}\n.cc-ops button:first-child{color:var(--accent)}\n.cc-feed .cc-message.cc-mine{align-items:flex-end}\n.cc-root .cc-toolbar .cc-space{font-size:15px}\n.cc button.cc-file-link{max-width:100%;gap:4px;vertical-align:baseline;color:var(--accent);padding:0 2px;font-size:inherit;text-align:left;white-space:normal;overflow-wrap:anywhere;text-decoration:underline;text-underline-offset:3px}\n.cc .cc-file-link svg{width:15px;height:15px}\n.cc .cc-file-link span{min-width:0}\n.cc .cc-viewer{margin:auto;padding:0;width:min(820px,92vw);max-height:86vh;overflow:hidden;border:1px solid var(--line);border-radius:14px;background:var(--base);color:var(--ink);box-shadow:0 12px 48px #0002;white-space:normal}\n.cc .cc-viewer::backdrop{background:#10131b66}\n.cc .cc-viewer header{padding:14px 18px;border-bottom:1px solid var(--line)}\n.cc .cc-view-content{overflow:auto;max-height:calc(86vh - 85px);padding:20px}\n.cc .cc-view-content img{display:block;max-width:100%;max-height:68vh;margin:auto;object-fit:contain}\n.cc .cc-view-content pre{margin:0;font:inherit;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere}\n.cc .cc-view-content table{width:100%;margin-top:12px;border-collapse:collapse;font-size:14px}\n.cc .cc-view-content td{padding:10px 14px;border:1px solid var(--line);min-width:90px;max-width:420px;white-space:pre-wrap;overflow-wrap:anywhere}\n.cc .cc-view-content tr:first-child{background:var(--wash);font-weight:600}\n\n.cc.cc-index{order:1;flex:none;margin:4px 8px;max-height:min(25vh,240px);overflow:auto;scrollbar-width:thin;border-top:1px solid var(--line)}\n.cc-index summary{cursor:pointer;padding:9px 5px;color:var(--muted);font-size:13px}\n.cc-index button{width:100%;padding:5px 8px;text-align:left}\n.cc-index .cc-space{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.cc button.cc-thumbnail{display:block;max-width:100%;padding:0;min-height:32px;min-width:90px;margin:5px 0;cursor:zoom-in;overflow:hidden;border-radius:9px}\n.cc-thumbnail img{display:block;max-width:min(100%,420px,55cqw);max-height:300px;object-fit:contain}\n.cc-thumbnail span{font-size:12px;padding:4px 8px}\n";

  // plugin/package.json
  var name = "@yangyuchen/chiefchat";

  // plugin/src/client.jsx
  window.__ModuleLoader__.load({ id: name, factory(require2) {
    const React = require2("react");
    const { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } = React;
    const { createPortal } = require2("react-dom");
    const panel = "yangyuchen-chiefchat";
    const store = service();
    const { set, api } = store;
    const useChat = () => useSyncExternalStore(store.subscribe, store.get);
    let ctx;
    const show = (patch = {}) => {
      set({ side: "", error: "", ...patch });
      ctx.layout.selectPanel(panel);
    };
    const report = (e) => {
      if (e.name !== "AbortError") set({ error: e.status ? e.message : "请求未完成，请检查网络后重试。" });
    };
    const run = async (fn) => {
      set({ error: "" });
      try {
        await fn();
      } catch (e) {
        report(e);
      }
    };
    const who = (db, u) => db.contacts.find((c) => c.id === u)?.name || u;
    const title = (db, r) => r.title || who(db, r.members.find((x) => x !== db.me));
    const stamp = (n) => new Date(n).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const size = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.ceil(n / 1024) + " KB";
    const paths = {
      file: "M5 3h9l5 5v13H5z M14 3v6h5",
      chat: "M4 4h16v12H9l-5 4z M8 9h8m-8 3h5",
      plus: "M12 5v14M5 12h14",
      close: "M6 6l12 12M18 6 6 18",
      group: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20q0-6 7-6t7 6M16 5q6 3 0 6m3 4q3 1 3 5",
      shield: "M12 3l8 3v6q0 5-8 9-8-4-8-9V6z M8 12l3 3 5-6",
      attach: "M8 13l7-7a3 3 0 1 1 4 4L9 20a5 5 0 0 1-7-7L13 2M8 13a1.5 1.5 0 1 0 2 2l6-6",
      send: "M5 12l7-7 7 7M12 5v15",
      down: "M5 9l7 7 7-7",
      download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"
    };
    function Icon({ i }) {
      return /* @__PURE__ */ React.createElement("svg", { "aria-hidden": "true", width: "17", height: "17", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7", strokeLinecap: "round", strokeLinejoin: "round" }, /* @__PURE__ */ React.createElement("path", { d: paths[i] }));
    }
    function Tool({ name: name2, i, onClick }) {
      return /* @__PURE__ */ React.createElement("button", { className: "cc-icon", type: "button", "aria-label": name2, title: name2, onClick }, /* @__PURE__ */ React.createElement(Icon, { i }));
    }
    function Avatar({ text, group }) {
      return /* @__PURE__ */ React.createElement("span", { className: "cc-avatar" + (group ? " cc-team" : "") }, group ? /* @__PURE__ */ React.createElement(Icon, { i: "group" }) : Array.from(text)[0]);
    }
    const Studio = initializeUI(React, Icon, Tool);
    const identity = (db) => JSON.stringify([store.origin(), db.me]);
    function Setup({ db }) {
      const rpc = async (method, params, signal) => {
        const result = await ctx.get("connection").rpc.call("/chiefchat-local", method, { ...params, account: identity(db) }, signal || AbortSignal.timeout(7e4));
        if (!result.ok) throw Error(result.error.message || "本机组件不可用，请重新启用插件。");
        return result.value;
      };
      return /* @__PURE__ */ React.createElement(Studio, { sessions: ctx.get("sessions"), rpc, exit: () => set({ side: "" }) });
    }
    function Sidebar() {
      const { data, room, offline } = useChat();
      const [fold, setFold] = useState({});
      const active = useSyncExternalStore(ctx.layout.panelInfo.subscribe, ctx.layout.panelInfo.getSnapshot).activePanelId === panel;
      return /* @__PURE__ */ React.createElement("div", { className: "cc cc-side" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("button", { className: "cc-space cc-row", onClick: () => show() }, /* @__PURE__ */ React.createElement(Icon, { i: "chat" }), /* @__PURE__ */ React.createElement("b", null, "团队通讯"), data && /* @__PURE__ */ React.createElement("span", { className: "cc-presence" + (offline ? " cc-off" : "") })), data && /* @__PURE__ */ React.createElement(Tool, { i: "shield", name: "接待设置", onClick: () => show({ side: "chief" }) })), data && [0, 1].map((g) => {
        const list = data.rooms.filter((r) => r.grouped === g);
        return /* @__PURE__ */ React.createElement("div", { key: g }, /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("button", { className: "cc-row cc-space cc-muted", "aria-expanded": !fold[g], onClick: () => setFold({ ...fold, [g]: !fold[g] }) }, /* @__PURE__ */ React.createElement(Icon, { i: "down" }), g ? "同事群聊" : "同事单聊", " · ", list.length), /* @__PURE__ */ React.createElement(Tool, { i: "plus", name: g ? "创建群聊" : "发起单聊", onClick: () => show({ side: g ? "group" : "person" }) })), !fold[g] && list.map((r) => /* @__PURE__ */ React.createElement("button", { className: "cc-contact cc-row", "aria-current": active && room === r.id ? "page" : void 0, onClick: () => show({ room: r.id }), key: r.id }, /* @__PURE__ */ React.createElement(Avatar, { text: title(data, r), group: r.grouped }), /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, title(data, r), /* @__PURE__ */ React.createElement("small", null, r.preview?.body || r.preview?.filename || "开始聊天")), r.unread > 0 && /* @__PURE__ */ React.createElement("span", { className: "cc-count" }, r.unread))));
      }));
    }
    function TeamIndex() {
      const { data, room } = useChat();
      const active = useSyncExternalStore(ctx.layout.panelInfo.subscribe, ctx.layout.panelInfo.getSnapshot).activePanelId === panel;
      if (!data?.rooms.length) return null;
      return /* @__PURE__ */ React.createElement("details", { className: "cc cc-index" }, /* @__PURE__ */ React.createElement("summary", null, "团队会话 · ", data.rooms.length), data.rooms.map((r) => /* @__PURE__ */ React.createElement(
        "button",
        {
          key: r.id,
          className: "cc-row",
          "aria-current": active && room === r.id ? "page" : void 0,
          onClick: () => show({ room: r.id })
        },
        /* @__PURE__ */ React.createElement(Icon, { i: r.grouped ? "group" : "chat" }),
        /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, title(data, r)),
        r.unread > 0 && /* @__PURE__ */ React.createElement("span", { className: "cc-count" }, r.unread)
      )));
    }
    function Layer({ wide, children }) {
      const anchor = useRef(null);
      const [column, setColumn] = useState(null);
      useLayoutEffect(() => {
        const box = anchor.current?.closest('[data-slot="sidebar"]') || anchor.current?.closest('[data-slot="sidebar.session.action"]')?.parentElement?.parentElement;
        if (!wide || !box) return;
        const locate = () => box.querySelector('[data-slot="sidebar.workspaces"]')?.parentElement;
        let node = locate();
        setColumn(node);
        const obs = new MutationObserver(() => {
          if (node && box.contains(node)) return;
          node = locate();
          setColumn(node);
        });
        obs.observe(box, { childList: true, subtree: true });
        return () => obs.disconnect();
      }, [wide]);
      return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { ref: anchor, style: { display: "contents" } }, children), wide && column && createPortal(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Sidebar, null), /* @__PURE__ */ React.createElement(TeamIndex, null)), column));
    }
    function Login() {
      const { connecting } = useChat();
      const [base, address] = useState(endpoint);
      const [code, update] = useState("");
      return /* @__PURE__ */ React.createElement("form", { className: "cc-login cc-stack", onSubmit: (e) => {
        e.preventDefault();
        store.login(base, code);
      } }, /* @__PURE__ */ React.createElement("span", { className: "cc-logo" }, /* @__PURE__ */ React.createElement(Icon, { i: "chat" })), /* @__PURE__ */ React.createElement("h2", null, "连接团队通讯"), /* @__PURE__ */ React.createElement("p", null, "使用管理员提供的服务地址和个人接入码登录。"), /* @__PURE__ */ React.createElement("label", null, "服务地址", /* @__PURE__ */ React.createElement("input", { type: "url", required: true, value: base, placeholder: "https://chat.example.com", onChange: (e) => address(e.target.value) })), /* @__PURE__ */ React.createElement("label", null, "个人接入码", /* @__PURE__ */ React.createElement("input", { type: "password", autoComplete: "off", required: true, value: code, placeholder: "仅在当前窗口使用", onChange: (e) => update(e.target.value) })), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: connecting }, connecting ? "正在连接…" : "连接团队"), /* @__PURE__ */ React.createElement("small", null, "仅保存服务地址。关闭或刷新后需重新登录，接入码不会写入插件配置。"));
    }
    function Create({ db, group }) {
      const [query, search] = useState("");
      const [name2, rename] = useState("");
      const [people, pick] = useState([]);
      const [busy, lock] = useState(false);
      const create = (members) => run(async () => {
        if (busy) return;
        lock(true);
        try {
          const result = await api("rooms", { group, members, title: name2 });
          await store.refresh();
          show({ room: result.id });
        } finally {
          lock(false);
        }
      });
      return /* @__PURE__ */ React.createElement("div", { className: "cc-stack" }, group && /* @__PURE__ */ React.createElement("label", null, "群聊名称", /* @__PURE__ */ React.createElement("input", { value: name2, maxLength: 50, onChange: (e) => rename(e.target.value) })), /* @__PURE__ */ React.createElement("input", { "aria-label": "搜索同事", placeholder: "按姓名或工号查找", value: query, onChange: (e) => search(e.target.value) }), group && /* @__PURE__ */ React.createElement("small", null, "选择至少两位同事，建群后成员固定。"), db.contacts.filter((u) => u.active && u.id !== db.me && (u.name + " " + u.id).includes(query)).map((u) => /* @__PURE__ */ React.createElement("button", { key: u.id, disabled: busy, className: "cc-row cc-person", "aria-pressed": people.includes(u.id), onClick: () => group ? pick(people.includes(u.id) ? people.filter((p) => p !== u.id) : [...people, u.id]) : create([u.id]) }, /* @__PURE__ */ React.createElement(Avatar, { text: u.name }), /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, u.name, /* @__PURE__ */ React.createElement("small", null, u.id)), people.includes(u.id) && "✓")), group && /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: busy || people.length < 2 || !name2.trim(), onClick: () => create(people) }, "创建群聊 · ", people.length + 1, " 人"));
    }
    function Chief({ db }) {
      const [rules, edit] = useState(db.rules);
      const [share, toggle] = useState(db.shareGroup);
      const save = () => run(async () => {
        await api("chief", { rules, shareGroup: share });
        await store.refresh();
        set({ side: "" });
      });
      return /* @__PURE__ */ React.createElement("div", { className: "cc-stack" }, /* @__PURE__ */ React.createElement("button", { className: "cc-outline", onClick: () => set({ side: "studio" }) }, "创建自己的数字分身-初始化"), /* @__PURE__ */ React.createElement("div", { className: "cc-note" }, /* @__PURE__ */ React.createElement("b", null, "只回答你批准的问题"), /* @__PURE__ */ React.createElement("p", null, "问题完全匹配时，Chief 才能发送下方答案。无法操作电脑、读取私人 Bot 或处理附件。")), /* @__PURE__ */ React.createElement("label", { className: "cc-row" }, /* @__PURE__ */ React.createElement("input", { type: "checkbox", checked: share, onChange: (e) => toggle(e.target.checked) }), "允许群内点名时使用"), rules.map((r, i) => /* @__PURE__ */ React.createElement("div", { key: i, className: "cc-rule cc-stack" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("b", { className: "cc-space" }, "公开问答 ", i + 1), /* @__PURE__ */ React.createElement("button", { onClick: () => edit(rules.filter((_, n) => n !== i)) }, "移除")), /* @__PURE__ */ React.createElement("label", null, "问题", /* @__PURE__ */ React.createElement("input", { value: r.q, maxLength: 200, onChange: (e) => edit(rules.map((v, n) => n === i ? { ...v, q: e.target.value } : v)) })), /* @__PURE__ */ React.createElement("label", null, "允许发送的答复", /* @__PURE__ */ React.createElement("textarea", { rows: 3, maxLength: 1200, value: r.a, onChange: (e) => edit(rules.map((v, n) => n === i ? { ...v, a: e.target.value } : v)) })))), /* @__PURE__ */ React.createElement("button", { className: "cc-outline", disabled: rules.length >= 40, onClick: () => edit([...rules, { q: "", a: "" }]) }, "＋ 添加问答"), /* @__PURE__ */ React.createElement("small", null, "问答保存在团队服务器，适用于所有同事。保存将暂停所有会话的自动代答。仅填写可以公开的内容。"), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", onClick: save }, "保存并暂停自动代答"));
    }
    function Private({ db, put, initial }) {
      const [question, change2] = useState(initial || "");
      const [style, prefer] = useState("简短、友好，不确定的内容先向我确认。");
      const [answer, display] = useState("");
      const [busy, lock] = useState(false);
      const [error, warn] = useState("");
      const ask = async () => {
        lock(true);
        warn("");
        display("");
        try {
          const result = await ctx.get("connection").rpc.call("/chiefchat-local", "draft", { question, style, account: identity(db) }, AbortSignal.timeout(65e3));
          if (!result.ok) return warn(result.error.message);
          const text = result.value.text || db.rules.find((r) => r.q === question.trim())?.a;
          if (text) display(text);
          else warn("本机未配置模型，也没有匹配的公开问答。请在 DSH 主机设置 CHIEFCHAT_LOCAL_MODEL。");
        } catch {
          warn("起草失败。请检查本机模型与 DSH 连接。");
        } finally {
          lock(false);
        }
      };
      return /* @__PURE__ */ React.createElement("div", { className: "cc-stack" }, /* @__PURE__ */ React.createElement("div", { className: "cc-note" }, /* @__PURE__ */ React.createElement("b", null, "仅本人可见"), /* @__PURE__ */ React.createElement("p", null, "下方内容和已保存的 Chief 档案会交给 DSH 主机上的本地模型。未配置时仅查自己的公开问答。不会读取附件或执行操作。")), /* @__PURE__ */ React.createElement("label", null, "回复偏好", /* @__PURE__ */ React.createElement("textarea", { rows: 2, maxLength: 600, value: style, onChange: (e) => prefer(e.target.value) })), /* @__PURE__ */ React.createElement("label", null, "私下提问", /* @__PURE__ */ React.createElement("textarea", { rows: 5, maxLength: 4e3, value: question, onChange: (e) => change2(e.target.value) })), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", disabled: busy || !question.trim(), onClick: ask }, busy ? "起草中…" : "仅问本机"), error && /* @__PURE__ */ React.createElement("p", null, error), answer && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "cc-rule", style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, /* @__PURE__ */ React.createElement(MessageFiles, { text: answer, own: true })), /* @__PURE__ */ React.createElement("button", { className: "cc-outline", onClick: () => put(answer) }, "放入外发草稿"), /* @__PURE__ */ React.createElement("small", null, "请核对内容，发送后对方会看到本人身份。")));
    }
    const attachment = (m, signal) => api("files/" + m.seq, null, true, signal);
    const MessageFiles = fileUI(React, Icon, Tool, {
      attachment,
      size,
      download: (m) => run(async () => {
        const address = URL.createObjectURL(await attachment(m));
        const a = document.createElement("a");
        a.href = address;
        a.download = m.filename;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(address), 3e4);
      }),
      async local(path, signal) {
        const id = Object.values(ctx.get("sessions").list.getSnapshot().byId).find((s) => s.retainedBy?.mainView)?.id;
        if (!id) throw Object.assign(Error(), { userMessage: "请先在 DSH 打开对应工作区的会话，再返回团队通讯预览本机文件。" });
        const result = await ctx.get("remote").workspaceFiles.readBytes(id, path, {}, signal);
        if (!result.ok) throw Object.assign(Error(), { userMessage: "无法读取本机文件，请检查当前工作区、文件路径和访问权限。" });
        return new Blob([result.value.data]);
      }
    });
    function Thread({ db, r }) {
      const path = "rooms/" + r.id + "/";
      const { side } = useChat();
      const [question, ask] = useState("");
      const [rows, list] = useState([]), [more, hasMore] = useState(false);
      const [text, write] = useState(""), [file, attach] = useState(null), [target2, mention] = useState(""), [reply, quote] = useState(null);
      const [busy, lock] = useState(false), [offlineError, setError] = useState(false);
      const field = useRef(), scroll = useRef(), bottom = useRef(true);
      const picker = useRef(), retry = useRef(null);
      const control = (action, extra = {}) => api(path + "control", { action, ...extra });
      const refresh = async () => {
        await store.refresh();
      };
      useEffect(() => {
        if (side === "studio") return;
        let live = true;
        api(path + "messages").then(({ items, more: more2 }) => {
          if (!live) return;
          list((old) => [...old.filter((v) => v.seq < (items[0]?.seq ?? 0)), ...items]);
          hasMore(more2);
          setError(false);
          if (r.unread && items.length && document.visibilityState === "visible") control("read", { seq: items.at(-1).seq }).catch(report);
        }).catch((e) => {
          if (live) {
            setError(true);
            report(e);
          }
        });
        const read = () => {
          if (document.visibilityState === "visible" && r.unread && r.last) control("read", { seq: r.last }).catch(report);
        };
        document.addEventListener("visibilitychange", read);
        return () => {
          live = false;
          document.removeEventListener("visibilitychange", read);
        };
      }, [db.rev, side === "studio"]);
      useLayoutEffect(() => {
        if (scroll.current && bottom.current) scroll.current.scrollTop = scroll.current.scrollHeight;
      }, [rows]);
      const previous = () => run(async () => {
        const { items, more: more2 } = await api(path + "messages?before=" + rows[0].seq);
        bottom.current = false;
        list((old) => [...items.filter((v) => v.seq < old[0].seq), ...old]);
        hasMore(more2);
      });
      const act = (m, action) => run(async () => {
        await control(action, { seq: m.seq });
        if (action === "take") {
          quote(m);
          field.current?.focus();
        }
        await refresh();
      });
      const choose = (f) => {
        if (!f || busy) return;
        if (f.size > 12582912 || !f.size) return set({ error: "附件大小须在 1 字节和 12 MiB 之间。" });
        attach(f);
        set({ error: "" });
      };
      const send = () => run(async () => {
        if (busy || !text.trim() && !file) return;
        lock(true);
        try {
          const key = JSON.stringify([text, target2, reply?.seq]);
          if (retry.current?.key !== key || retry.current?.file !== file) {
            const client = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, "0")).join("");
            retry.current = { client, key, file };
          }
          const payload = { body: text.trim(), target: target2, reply: reply?.seq, client: retry.current.client };
          let body = payload;
          if (file) {
            body = new FormData();
            body.set("message", JSON.stringify(payload));
            body.set("file", file);
          }
          await api(path + "messages", body);
          write("");
          quote(null);
          attach(null);
          mention("");
          retry.current = null;
          bottom.current = true;
          await refresh();
        } finally {
          lock(false);
          field.current?.focus();
        }
      });
      const confirmAuto = () => run(async () => {
        if (!r.auto && !window.confirm("开启后，即使关闭 DSH，服务器也会在 5 秒后以 Chief 身份回复匹配的公开问答。确认开启？")) return;
        await control("auto", { on: !r.auto });
        await refresh();
      });
      return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "cc-thread" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-toolbar" }, /* @__PURE__ */ React.createElement(Avatar, { text: title(db, r), group: r.grouped }), /* @__PURE__ */ React.createElement("div", { className: "cc-space" }, /* @__PURE__ */ React.createElement("b", null, title(db, r)), /* @__PURE__ */ React.createElement("small", null, r.grouped ? r.members.map((x) => who(db, x)).join("、") : "工号 " + r.members.find((x) => x !== db.me))), /* @__PURE__ */ React.createElement("button", { className: "cc-row cc-auto", title: "仅命中已批准的公开问答才会代答", "aria-pressed": !!r.auto, onClick: confirmAuto }, "自动代答", /* @__PURE__ */ React.createElement("span", null)), /* @__PURE__ */ React.createElement("button", { onClick: () => {
        ask("");
        set({ side: "private" });
      } }, "私下问"), /* @__PURE__ */ React.createElement(Tool, { name: "Chief 接待设置", i: "shield", onClick: () => set({ side: "chief" }) })), /* @__PURE__ */ React.createElement("div", { ref: scroll, className: "cc-feed", onScroll: (e) => {
        const s = e.currentTarget;
        bottom.current = s.scrollHeight - s.scrollTop - s.clientHeight < 50;
      } }, /* @__PURE__ */ React.createElement("div", { className: "cc-width" }, more && rows.length > 0 && /* @__PURE__ */ React.createElement("button", { className: "cc-center", onClick: previous }, "更早的消息"), offlineError && /* @__PURE__ */ React.createElement("button", { className: "cc-center", onClick: () => run(refresh) }, "重试加载"), !rows.length && !offlineError && /* @__PURE__ */ React.createElement("div", { className: "cc-empty" }, /* @__PURE__ */ React.createElement(Avatar, { text: title(db, r), group: r.grouped }), /* @__PURE__ */ React.createElement("h3", null, title(db, r)), /* @__PURE__ */ React.createElement("p", null, "开始对话，或发送图片和文件。")), rows.map((m) => {
        const original = rows.find((x) => x.seq === m.reply);
        return /* @__PURE__ */ React.createElement("div", { key: m.seq, className: "cc-message" + (m.sender === db.me ? " cc-mine" : "") }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-meta" }, who(db, m.sender), /* @__PURE__ */ React.createElement("span", { className: m.kind === "chief" ? "cc-chip" : "" }, m.kind === "chief" ? "Chief 代答" : "本人"), /* @__PURE__ */ React.createElement("small", null, stamp(m.at))), m.reply && /* @__PURE__ */ React.createElement("small", { className: "cc-quote" }, "回复 · ", original?.body?.slice(0, 65) || original?.filename || "#" + m.reply), /* @__PURE__ */ React.createElement("div", { className: "cc-bubble" }, !!r.grouped && m.target && /* @__PURE__ */ React.createElement("b", null, "@", who(db, m.target), "的 Chief "), /* @__PURE__ */ React.createElement(MessageFiles, { text: m.body, own: m.sender === db.me && m.kind === "human", shared: m.filename ? m : null })), !!m.pending && /* @__PURE__ */ React.createElement(React.Fragment, null, m.approved && /* @__PURE__ */ React.createElement("small", null, m.due ? "即将代答" : "授权答复", " · ", m.approved), /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-ops" }, m.approved && !m.due && /* @__PURE__ */ React.createElement("button", { onClick: () => act(m, "answer") }, "让 Chief 回答"), /* @__PURE__ */ React.createElement("button", { onClick: () => act(m, "take") }, m.due ? "本人接管" : "本人回复"), m.body && /* @__PURE__ */ React.createElement("button", { onClick: () => {
          ask(m.body);
          set({ side: "private" });
        } }, "私下问"), /* @__PURE__ */ React.createElement("button", { onClick: () => act(m, "ignore") }, "忽略"))));
      }))), /* @__PURE__ */ React.createElement("div", { className: "cc-width cc-bottom" }, /* @__PURE__ */ React.createElement("div", { className: "cc-compose", onDragOver: (e) => e.preventDefault(), onDrop: (e) => {
        e.preventDefault();
        choose(e.dataTransfer.files[0]);
      } }, reply && /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-meta" }, /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, "回复 · ", reply.body || reply.filename), /* @__PURE__ */ React.createElement(Tool, { name: "取消回复", i: "close", onClick: () => quote(null) })), file && /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-meta" }, /* @__PURE__ */ React.createElement(Icon, { i: "attach" }), /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, file.name, " · ", size(file.size)), /* @__PURE__ */ React.createElement(Tool, { name: "移除附件", i: "close", onClick: () => attach(null) })), /* @__PURE__ */ React.createElement(
        "textarea",
        {
          rows: 2,
          "aria-label": "消息",
          ref: field,
          value: text,
          disabled: busy,
          maxLength: 4e3,
          placeholder: "发送消息，或粘贴截图、拖入文件",
          onChange: (e) => write(e.target.value),
          onPaste: (e) => {
            const f = e.clipboardData.files[0];
            if (f) {
              e.preventDefault();
              choose(f);
            }
          },
          onKeyDown: (e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              send();
            }
          }
        }
      ), /* @__PURE__ */ React.createElement("div", { className: "cc-row" }, /* @__PURE__ */ React.createElement("input", { ref: picker, hidden: true, "aria-label": "选择文件", type: "file", onChange: (e) => {
        choose(e.target.files[0]);
        e.target.value = "";
      } }), /* @__PURE__ */ React.createElement(Tool, { i: "attach", name: "图片或文件", onClick: () => picker.current.click() }), r.grouped ? /* @__PURE__ */ React.createElement("select", { "aria-label": "点名分身", value: target2, disabled: busy, onChange: (e) => mention(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "@ 指定 Chief"), r.members.filter((x) => x !== db.me).map((x) => /* @__PURE__ */ React.createElement("option", { key: x, value: x }, who(db, x), " · ", x))) : /* @__PURE__ */ React.createElement("small", null, "本人发送"), /* @__PURE__ */ React.createElement("span", { className: "cc-space" }), /* @__PURE__ */ React.createElement("small", null, "12 MiB"), /* @__PURE__ */ React.createElement("button", { className: "cc-primary cc-row", onClick: send, disabled: busy || !file && !text.trim() }, /* @__PURE__ */ React.createElement(Icon, { i: "send" }), busy ? "发送中" : "发送"))))), side === "private" && /* @__PURE__ */ React.createElement("aside", { className: "cc-aside cc-private" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-top" }, /* @__PURE__ */ React.createElement("b", { className: "cc-space" }, "私下问 · 起草回复"), /* @__PURE__ */ React.createElement(Tool, { i: "close", name: "关闭私下问", onClick: () => set({ side: "" }) })), /* @__PURE__ */ React.createElement("div", { className: "cc-drawer" }, /* @__PURE__ */ React.createElement(Private, { db, key: question, initial: question, put: (answer) => {
        write((t) => (t ? t + "\n" + answer : answer).slice(0, 4e3));
        set({ side: "" });
        field.current?.focus();
      } }))));
    }
    function Panel() {
      const { data, side, room, error, offline } = useChat();
      const current = data?.rooms.find((r) => r.id === room);
      const setup = data && side === "studio";
      const close = () => set({ side: "", error: "" });
      return /* @__PURE__ */ React.createElement("div", { className: "cc cc-root", onKeyDown: (e) => {
        e.stopPropagation();
        if (e.key === "Escape") close();
      } }, /* @__PURE__ */ React.createElement("div", { className: "cc-main", style: setup ? { display: "none" } : void 0 }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-top" }, /* @__PURE__ */ React.createElement("span", { className: "cc-space" }, /* @__PURE__ */ React.createElement("b", null, "团队通讯"), data && "   /   " + data.name + " · " + data.me), data && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { className: "cc-init", onClick: () => show({ side: "studio" }) }, /* @__PURE__ */ React.createElement(Icon, { i: "shield" }), "我的 Chief"), /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "person" }) }, "发起单聊"), /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "group" }) }, "建群"), /* @__PURE__ */ React.createElement("button", { onClick: () => store.logout() }, "退出")), /* @__PURE__ */ React.createElement(Tool, { i: "close", name: "返回 DSH", onClick: () => ctx.layout.selectPanel(null) })), data && offline && /* @__PURE__ */ React.createElement("div", { className: "cc-error" }, "与服务断开，正在重连…"), !data ? /* @__PURE__ */ React.createElement(Login, null) : current ? /* @__PURE__ */ React.createElement(Thread, { key: current.id, db: data, r: current }) : /* @__PURE__ */ React.createElement("div", { className: "cc-empty" }, /* @__PURE__ */ React.createElement("span", { className: "cc-logo" }, /* @__PURE__ */ React.createElement(Icon, { i: "group" })), /* @__PURE__ */ React.createElement("h2", null, "你好，", data.name), /* @__PURE__ */ React.createElement("p", null, "从通讯录选择一位同事，或创建工作群。"), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", onClick: () => show({ side: "person" }) }, "选择同事"), /* @__PURE__ */ React.createElement("button", { className: "cc-outline", onClick: () => show({ side: "studio" }) }, "创建自己的数字分身-初始化"))), setup && /* @__PURE__ */ React.createElement(Setup, { db: data }), data && !setup && side && side !== "private" && /* @__PURE__ */ React.createElement("aside", { className: "cc-aside" }, /* @__PURE__ */ React.createElement("div", { className: "cc-row cc-top" }, /* @__PURE__ */ React.createElement("b", { className: "cc-space" }, { chief: "Chief 接待设置", person: "发起单聊", group: "创建群聊" }[side]), /* @__PURE__ */ React.createElement(Tool, { i: "close", name: "关闭侧栏", onClick: close })), /* @__PURE__ */ React.createElement("div", { className: "cc-drawer" }, side === "chief" ? /* @__PURE__ */ React.createElement(Chief, { db: data }) : /* @__PURE__ */ React.createElement(Create, { key: side, group: side === "group", db: data }))), error && /* @__PURE__ */ React.createElement("div", { role: "alert", className: "cc-error cc-toast cc-row" }, error, /* @__PURE__ */ React.createElement(Tool, { name: "关闭提示", i: "close", onClick: () => set({ error: "" }) })));
    }
    function Options({ close }) {
      const { data } = useChat();
      return /* @__PURE__ */ React.createElement("div", { className: "cc cc-stack" }, /* @__PURE__ */ React.createElement("h2", null, "团队通讯"), /* @__PURE__ */ React.createElement("p", null, data ? data.name + " · " + data.me : "连接内网 ChiefChat 服务，收发同事消息。"), /* @__PURE__ */ React.createElement("button", { className: "cc-primary", onClick: () => {
        close?.();
        show({ side: data ? "chief" : "" });
      } }, data ? "Chief 接待设置" : "连接团队"));
    }
    function TeamDashboard() {
      const { data, offline } = useChat();
      const rooms = data?.rooms ?? [];
      const groups2 = rooms.filter((r) => r.grouped);
      const unread = rooms.reduce((sum, r) => sum + (r.unread || 0), 0);
      return /* @__PURE__ */ React.createElement("div", { className: "bt-board-grid" }, /* @__PURE__ */ React.createElement("section", { className: "bt-board-box" }, /* @__PURE__ */ React.createElement("div", { className: "bt-board-line" }, /* @__PURE__ */ React.createElement("strong", null, "团队通讯"), /* @__PURE__ */ React.createElement("span", null, !data ? "未连接" : offline ? "连接中断" : "已连接")), data ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "bt-board-rule" }, /* @__PURE__ */ React.createElement("span", null, "同事单聊 ", rooms.length - groups2.length, "　同事群聊 ", groups2.length), /* @__PURE__ */ React.createElement("b", null, "未读 ", unread)), rooms.map((r) => /* @__PURE__ */ React.createElement("div", { className: "bt-board-rule", key: r.id }, /* @__PURE__ */ React.createElement("button", { className: "bt-board-more", onClick: () => show({ room: r.id }) }, title(data, r)), /* @__PURE__ */ React.createElement("span", null, r.grouped ? "群聊" : "单聊", " · 未读 ", r.unread || 0)))) : /* @__PURE__ */ React.createElement("p", null, "连接团队后可查看同事会话和未读消息。"), /* @__PURE__ */ React.createElement("div", { className: "bt-board-tools" }, /* @__PURE__ */ React.createElement("button", { onClick: () => show() }, data ? "打开团队通讯" : "连接团队"), data && /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "person" }) }, "发起单聊"), data && /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "group" }) }, "创建群聊"))), /* @__PURE__ */ React.createElement("section", { className: "bt-board-box" }, /* @__PURE__ */ React.createElement("strong", null, "我的 Chief"), /* @__PURE__ */ React.createElement("p", null, "本地 Bot 和群聊可独立使用。团队代答只使用你已批准的公开问答。"), data && /* @__PURE__ */ React.createElement("div", { className: "bt-board-tools" }, /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "chief" }) }, "Chief 接待设置"), /* @__PURE__ */ React.createElement("button", { onClick: () => show({ side: "studio" }) }, "创建自己的数字分身-初始化"))));
    }
    return { TeamDashboard, inject: ["slots", "layout", "connection", "sessions", "remote", "remote.workspaceFiles"], apply(context) {
      ctx = context;
      ctx.effect(() => {
        const style = document.createElement("style");
        style.textContent = style_default + "\n" + studio_default;
        document.head.append(style);
        const add = (name2, component, extra) => ctx.slots.inject(name2, () => ctx.slots.register({ name: name2, id: name, registrant: name, ...extra }, component));
        const off = [add("main", Panel, { key: panel, priority: 0 }), add("sidebar.session.action", Layer, {}), add("settings.section", Options, { label: () => "团队通讯", order: 57 })];
        return () => {
          if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null);
          for (const fn of off) fn();
          style.remove();
          store.logout();
        };
      });
    } };
  } });
})();
