/* Lector de actas FBM en PDF. Se carga solo al importar un PDF; no depende de ninguna librería.
   Devuelve las mismas filas que readXlsx(): [Num., Nombre, MIN, PTS, …], para que parseGame() sea común. */
'use strict';
(() => {
  const latin = bytes => { let out = ''; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return out; };
  const toBytes = str => Uint8Array.from(str, c => c.charCodeAt(0) & 255);
  const fail = message => { throw Error(message); };
  const BAD_PDF = 'No se pudo leer este PDF. Descárgalo otra vez o usa el Excel del acta.';

  /* ── Cifrado estándar de PDF con contraseña de apertura vacía (RC4) ── */
  const MD5_K = Array.from({length:64}, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  const MD5_S = [7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21];
  function md5(data) {
    const size = ((data.length + 8) >> 6) + 1, buffer = new Uint8Array(size * 64), view = new DataView(buffer.buffer);
    buffer.set(data); buffer[data.length] = 128; view.setUint32(size * 64 - 8, data.length * 8, true);
    let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (let block = 0; block < size; block++) {
      let [a, b, c, d] = h;
      for (let i = 0; i < 64; i++) {
        const round = i >> 4;
        const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
        const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
        const x = (a + f + MD5_K[i] + view.getUint32(block * 64 + g * 4, true)) | 0, s = MD5_S[round * 4 + i % 4];
        a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
      }
      h = [h[0] + a, h[1] + b, h[2] + c, h[3] + d].map(v => v | 0);
    }
    const out = new Uint8Array(16), outView = new DataView(out.buffer);
    h.forEach((v, i) => outView.setInt32(i * 4, v, true));
    return out;
  }
  function rc4(key, data) {
    const s = Uint8Array.from({length:256}, (_, i) => i), out = new Uint8Array(data.length);
    for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
    for (let n = 0, i = 0, j = 0; n < data.length; n++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[n] = data[n] ^ s[(s[i] + s[j]) & 255]; }
    return out;
  }
  const PAD = toBytes('\x28\xBF\x4E\x5E\x4E\x75\x8A\x41\x64\x00\x4E\x56\xFF\xFA\x01\x08\x2E\x2E\x00\xB6\xD0\x68\x3E\x80\x2F\x0C\xA9\xFE\x64\x53\x69\x7A');
  const joinBytes = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; parts.forEach(p => { out.set(p, at); at += p.length; }); return out; };
  function fileKey(encrypt, id) {
    const R = encrypt.R, size = R >= 3 ? (encrypt.Length || 40) / 8 : 5;
    if (encrypt.Filter?.name !== 'Standard' || ![1, 2].includes(encrypt.V)) fail('Este PDF usa una protección que la app no puede abrir. Usa el Excel del acta.');
    const P = encrypt.P | 0;
    let key = md5(joinBytes(PAD, toBytes(encrypt.O.str).subarray(0, 32), Uint8Array.of(P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255), toBytes(id))).subarray(0, size);
    if (R >= 3) for (let i = 0; i < 50; i++) key = md5(key).subarray(0, size);
    // Se comprueba que se abre sin contraseña; nunca se intenta adivinar una.
    let check = R >= 3 ? rc4(key, md5(joinBytes(PAD, toBytes(id)))) : rc4(key, PAD);
    if (R >= 3) for (let i = 1; i <= 19; i++) check = rc4(key.map(b => b ^ i), check);
    if (latin(check.subarray(0, 16)) !== encrypt.U.str.slice(0, 16)) fail('Este PDF tiene contraseña. Usa el Excel del acta.');
    return key;
  }

  /* ── Objetos PDF ── */
  const WHITE = /[\0\t\n\f\r ]/, DELIM = /[\0\t\n\f\r ()<>[\]{}/%]/;
  const ESCAPES = {n:'\n', r:'\r', t:'\t', b:'\b', f:'\f'};
  class Reader {
    constructor(text, pos = 0) { this.t = text; this.p = pos; }
    skip() {
      for (;;) {
        while (this.p < this.t.length && WHITE.test(this.t[this.p])) this.p++;
        if (this.t[this.p] !== '%') return;
        while (this.p < this.t.length && !/[\r\n]/.test(this.t[this.p])) this.p++;
      }
    }
    /* Devuelve número, {name}, {str}, array, {dict}, {ref} u operador {op}; undefined al terminar. */
    next(refs = true) {
      this.skip();
      const t = this.t, c = t[this.p];
      if (c === undefined) return undefined;
      if (c === '/') { let e = ++this.p; while (e < t.length && !DELIM.test(t[e])) e++; const name = t.slice(this.p, e).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); this.p = e; return {name}; }
      if (c === '(') return this.string();
      if (c === '<' && t[this.p + 1] === '<') {
        this.p += 2; const dict = {};
        for (;;) { const key = this.next(refs); if (key === undefined || key.op === '>>') return {dict}; if (key.name === undefined) continue; dict[key.name] = this.next(refs); }
      }
      if (c === '<') { const e = t.indexOf('>', this.p); let hex = t.slice(this.p + 1, e < 0 ? t.length : e).replace(/[^0-9a-f]/gi, ''); this.p = e < 0 ? t.length : e + 1; if (hex.length % 2) hex += '0'; return {str:hex.replace(/../g, h => String.fromCharCode(parseInt(h, 16)))}; }
      if (c === '>' && t[this.p + 1] === '>') { this.p += 2; return {op:'>>'}; }
      if (c === '[') { this.p++; const list = []; for (;;) { const v = this.next(refs); if (v === undefined || v.op === ']') return list; list.push(v); } }
      if (c === ']' || c === '{' || c === '}' || c === ')' || c === '>') { this.p++; return {op:c}; }
      let e = this.p; while (e < t.length && !DELIM.test(t[e])) e++;
      const word = t.slice(this.p, e); this.p = e;
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
        if (refs && /^\d+$/.test(word)) { const m = /^[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![A-Za-z])/.exec(t.slice(e, e + 24)); if (m) { this.p = e + m[0].length; return {ref:+word}; } }
        return +word;
      }
      return {op:word};
    }
    string() {
      const t = this.t; let out = '', depth = 1; this.p++;
      while (this.p < t.length) {
        let c = t[this.p++];
        if (c === '\\') {
          c = t[this.p++];
          if (/[0-7]/.test(c)) { let oct = c; while (oct.length < 3 && /[0-7]/.test(t[this.p] || '')) oct += t[this.p++]; out += String.fromCharCode(parseInt(oct, 8) & 255); }
          else if (c === '\r') { if (t[this.p] === '\n') this.p++; }
          else if (c !== '\n') out += ESCAPES[c] ?? c;
          continue;
        }
        if (c === '(') depth++;
        if (c === ')' && !--depth) break;
        out += c;
      }
      return {str:out};
    }
  }

  async function inflate(bytes) {
    if (typeof DecompressionStream !== 'function') fail('Este navegador es antiguo y no puede leer PDF. Actualízalo o usa el Excel del acta.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function loadDocument(bytes) {
    const text = latin(bytes), objects = new Map(), streams = [], header = /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj/g;
    let trailer = {}, key = null, m;
    while ((m = header.exec(text))) {
      const reader = new Reader(text, header.lastIndex), value = reader.next(), entry = {num:+m[1], gen:+m[2], value};
      reader.skip();
      if (value?.dict && text.startsWith('stream', reader.p)) {
        let start = reader.p + 6; if (text[start] === '\r') start++; if (text[start] === '\n') start++;
        entry.start = start; streams.push(entry);
        const length = value.dict.Length, close = Number.isFinite(length) && /^[\0\t\n\f\r ]*endstream/.test(text.slice(start + length, start + length + 14)) ? start + length : text.indexOf('endstream', start);
        entry.end = close < 0 ? text.length : close; reader.p = entry.end;
      }
      objects.set(entry.num, entry); header.lastIndex = Math.max(header.lastIndex, reader.p);
    }
    for (const t of text.matchAll(/trailer/g)) { const dict = new Reader(text, t.index + 7).next()?.dict; if (dict) trailer = {...trailer, ...dict}; }
    for (const s of streams) if (s.value.dict.Type?.name === 'XRef') trailer = {...s.value.dict, ...trailer};
    const doc = {objects, get:v => v?.ref !== undefined ? doc.get(objects.get(v.ref)?.value) : v, dict:v => doc.get(v)?.dict || {}};
    doc.data = async ref => {
      const entry = ref?.entry || objects.get(ref?.ref); if (!entry?.start) return new Uint8Array();
      const dict = entry.value.dict, length = doc.get(dict.Length);
      let data = bytes.subarray(entry.start, Number.isFinite(length) && entry.start + length <= bytes.length ? entry.start + length : entry.end);
      if (key && dict.Type?.name !== 'XRef') data = rc4(md5(joinBytes(key, Uint8Array.of(entry.num & 255, (entry.num >> 8) & 255, (entry.num >> 16) & 255, entry.gen & 255, (entry.gen >> 8) & 255))).subarray(0, Math.min(16, key.length + 5)), data);
      const filters = [doc.get(dict.Filter)].flat().filter(Boolean).map(f => doc.get(f).name);
      if (filters.some(f => f !== 'FlateDecode')) fail(BAD_PDF);
      for (const _ of filters) data = await inflate(data);
      return data;
    };
    doc.open = async () => {
      if (trailer.Encrypt) key = fileKey(doc.dict(trailer.Encrypt), doc.get(trailer.ID)?.[0]?.str || '');
      for (const s of streams) if (s.value.dict.Type?.name === 'ObjStm') {
        const body = latin(await doc.data({entry:s})), index = new Reader(body), first = doc.get(s.value.dict.First), count = doc.get(s.value.dict.N);
        const pairs = Array.from({length:count}, () => [index.next(false), index.next(false)]);
        for (const [num, offset] of pairs) if (!objects.has(num)) objects.set(num, {num, gen:0, value:new Reader(body, first + offset).next()});
      }
      const root = trailer.Root ? doc.dict(trailer.Root) : [...objects.values()].find(o => o.value?.dict?.Type?.name === 'Catalog')?.value.dict;
      const pages = [], walk = (node, inherited, depth) => { const d = doc.dict(node), resources = d.Resources || inherited; if (depth > 12) return; if (d.Kids) doc.get(d.Kids).forEach(kid => walk(kid, resources, depth + 1)); else if (d.Contents) pages.push({contents:d.Contents, resources}); };
      if (root?.Pages) walk(root.Pages, null, 0);
      return pages;
    };
    return doc;
  }

  /* ── Texto con posición ── */
  const utf16 = str => { let out = ''; for (let i = 0; i + 1 < str.length; i += 2) out += String.fromCharCode(str.charCodeAt(i) << 8 | str.charCodeAt(i + 1)); return out; };
  const code = str => [...str].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  async function loadFont(doc, ref) {
    const font = doc.dict(ref), map = new Map(), wide = font.Subtype?.name === 'Type0';
    if (font.ToUnicode) {
      const reader = new Reader(latin(await doc.data(font.ToUnicode)));
      let args = [], token;
      while ((token = reader.next(false)) !== undefined) {
        if (token.op === 'beginbfchar' || token.op === 'beginbfrange') { args = []; continue; }
        if (token.op === 'endbfchar') for (let i = 0; i + 1 < args.length; i += 2) map.set(code(args[i].str), utf16(args[i + 1].str));
        if (token.op === 'endbfrange') for (let i = 0; i + 2 < args.length; i += 3) {
          const from = code(args[i].str), to = Math.min(code(args[i + 1].str), from + 65535), target = args[i + 2];
          for (let c = from; c <= to; c++) {
            if (Array.isArray(target)) { if (target[c - from]) map.set(c, utf16(target[c - from].str)); }
            else { const base = utf16(target.str); map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - from)); }
          }
        }
        args.push(token);
      }
    }
    return str => { if (!wide) return [...str].map(c => map.get(c.charCodeAt(0)) ?? c).join(''); let out = ''; for (let i = 0; i + 1 < str.length; i += 2) out += map.get(str.charCodeAt(i) << 8 | str.charCodeAt(i + 1)) ?? ''; return out; };
  }
  const multiply = (a, b) => [a[0]*b[0]+a[1]*b[2], a[0]*b[1]+a[1]*b[3], a[2]*b[0]+a[3]*b[2], a[2]*b[1]+a[3]*b[3], a[4]*b[0]+a[5]*b[2]+b[4], a[4]*b[1]+a[5]*b[3]+b[5]];
  // El guion de Arial llega como guion blando (U+00AD): es el signo menos de VAL y +/-.
  const clean = s => s.replace(/[\u00AD\u2010-\u2015\u2212]/g, '-').replace(/[\u00A0\s]+/g, ' ');
  async function pageText(doc, page, fonts) {
    const items = [];
    const run = async (data, resources, ctm, depth) => {
      const res = doc.dict(resources), fontRefs = doc.dict(res.Font), forms = doc.dict(res.XObject), reader = new Reader(latin(data)), stack = [];
      let args = [], token, tm = [1,0,0,1,0,0], line = tm, font = null, size = 1, leading = 0, fresh = true;
      const move = (x, y) => { line = multiply([1,0,0,1,x,y], line); tm = line; fresh = true; };
      const show = str => {
        const text = clean(font ? font(str) : str), at = multiply(tm, ctm);
        if (!fresh && items.length) items.at(-1).s += text; else items.push({s:text, x:at[4], y:at[5], h:Math.abs(size * at[3]) || Math.abs(size)});
        fresh = false;
      };
      while ((token = reader.next(false)) !== undefined) {
        if (token.op === undefined) { args.push(token); continue; }
        const a = args; args = [];
        switch (token.op) {
          case 'q': stack.push([ctm, font, size, leading]); break;
          case 'Q': if (stack.length) [ctm, font, size, leading] = stack.pop(); break;
          case 'cm': ctm = multiply(a, ctm); break;
          case 'BT': tm = line = [1,0,0,1,0,0]; fresh = true; break;
          case 'Tf': { const ref = fontRefs[a[0]?.name], id = ref?.ref ?? ref; if (ref && !fonts.has(id)) fonts.set(id, await loadFont(doc, ref)); font = fonts.get(id) || null; size = a[1]; break; }
          case 'TL': leading = a[0]; break;
          case 'Td': move(a[0], a[1]); break;
          case 'TD': leading = -a[1]; move(a[0], a[1]); break;
          case 'Tm': tm = line = a; fresh = true; break;
          case 'T*': move(0, -leading); break;
          case 'Tj': show(a[0].str); break;
          case "'": move(0, -leading); show(a[0].str); break;
          case '"': move(0, -leading); show(a[2].str); break;
          case 'TJ': show(a[0].map(v => v.str !== undefined ? v.str : '').join('')); break;
          case 'Do': { const form = forms[a[0]?.name], dict = doc.dict(form); if (dict.Subtype?.name === 'Form' && depth < 8) await run(await doc.data(form), dict.Resources || resources, multiply(doc.get(dict.Matrix) || [1,0,0,1,0,0], ctm), depth + 1); break; }
        }
      }
    };
    const parts = [];
    for (const ref of [page.contents.ref !== undefined && Array.isArray(doc.get(page.contents)) ? doc.get(page.contents) : page.contents].flat()) parts.push(await doc.data(ref), toBytes('\n'));
    await run(joinBytes(...parts), page.resources, [1,0,0,1,0,0], 0);
    return items.map(item => ({...item, s:item.s.trim()})).filter(item => item.s);
  }

  /* ── De texto suelto a filas del acta ── */
  const isMinutes = s => /^\d{1,3}:\d{2}$/.test(s);
  const sameLine = (a, b) => Math.abs(a.y - b.y) < Math.min(a.h, b.h) * .4;
  function toRows(items) {
    const lines = [];
    [...items].sort((a, b) => b.y - a.y || a.x - b.x).forEach(item => { const line = lines.at(-1); if (line && sameLine(line[0], item)) line.push(item); else lines.push([item]); });
    lines.forEach(line => line.sort((a, b) => a.x - b.x));
    const heads = lines.filter(line => line.some(i => i.s === 'MIN') && line.some(i => i.s === 'PTS') && line.some(i => i.s === 'VAL'));
    if (heads.length < 2) fail('No parece un acta FBM.');
    // Un título o un nombre de equipo largo puede ocupar varias líneas seguidas del mismo tamaño.
    const block = (from, step) => { const out = [lines[from]]; for (let i = from + step; lines[i] && Math.abs(lines[i][0].h - lines[from][0].h) < .5 && Math.abs(lines[i][0].y - lines[i - step][0].y) < lines[from][0].h * 1.5; i += step) out.push(lines[i]); return (step < 0 ? out.reverse() : out).map(line => line.map(i => i.s).join(' ')).join(' '); };
    const titleAt = lines.findIndex(line => /^Estad[ií]sticas -/.test(line.map(i => i.s).join(' ')));
    const rows = titleAt < 0 ? [] : [[block(titleAt, 1)]];
    let open = false; // Tabla sin TOTALES todavía: la cabecera siguiente es su continuación en otra página.
    heads.forEach((head, index) => {
      const at = lines.indexOf(head), end = index + 1 < heads.length ? lines.indexOf(heads[index + 1]) : lines.length;
      let teamAt = at - 1;
      const floor = index ? lines.indexOf(heads[index - 1]) : titleAt;
      const coachAt = lines.findIndex((line, i) => i > floor && i < at && /^Entrenador/i.test(line[0].s));
      if (coachAt > 0) teamAt = coachAt - 1; else while (teamAt > floor && lines[teamAt][0].h < head[0].h * 1.4) teamAt--;
      if (!open && teamAt > floor) rows.push([block(teamAt, -1)]);
      const minX = head.find(i => i.s === 'MIN').x, columns = head.filter(i => i.x >= minX - 1);
      if (!open) rows.push(['Num.', 'Nombre', ...columns.map(i => i.s)]);
      open = true;
      const body = lines.slice(at + 1, end).flat(), anchors = body.filter(i => isMinutes(i.s));
      const left = body.filter(i => !anchors.some(a => sameLine(a, i) && i.x >= a.x));
      const owned = new Map(anchors.map(a => [a, []]));
      // Los nombres largos se parten en dos líneas: cada trozo pertenece a la fila más cercana.
      left.forEach(item => { const near = anchors.reduce((best, a) => !best || Math.abs(a.y - item.y) < Math.abs(best.y - item.y) ? a : best, null); if (near && Math.abs(near.y - item.y) < near.h * 1.3 && item.x < near.x) owned.get(near).push(item); });
      for (const anchor of anchors) {
        const cells = body.filter(i => i.x >= anchor.x && sameLine(anchor, i)).sort((a, b) => a.x - b.x);
        const own = owned.get(anchor).sort((a, b) => b.y - a.y || a.x - b.x), number = own.find(i => sameLine(i, anchor) && /^(\d{1,3}|X)$/i.test(i.s) && own.every(o => o.x >= i.x - 1));
        const name = own.filter(i => i !== number).map(i => i.s).join(' ');
        if (cells.length !== columns.length) fail(`No se pudo leer bien la fila de ${name || 'un jugador'}. Usa el Excel del acta.`);
        rows.push([number?.s ?? '', name, ...cells.map(i => i.s)]);
        if (/^TOTALES$/i.test(name)) { open = false; break; }
      }
    });
    return rows;
  }

  window.readActaPdf = async buffer => {
    const bytes = new Uint8Array(buffer), doc = loadDocument(bytes), fonts = new Map(), items = [];
    let pages;
    try {
      pages = await doc.open(); if (!pages.length) fail(BAD_PDF);
      for (const [index, page] of pages.entries()) items.push(...(await pageText(doc, page, fonts)).map(item => ({...item, y:item.y - index * 10000})));
    } catch (error) { if (/Excel del acta/.test(error.message)) throw error; console.warn(error); fail(BAD_PDF); }
    if (!items.length) fail('Este PDF es una imagen o está vacío. Usa el PDF original de la FBM o el Excel del acta.');
    return toRows(items);
  };
})();
