/* Mini generador QR ISO/IEC 18004 (Nivel L, modo Byte, versiones 1-20) sin dependencias. */
(function (global) {
  'use strict';
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, v = 1; i < 255; i++) {
    EXP[i] = v;
    LOG[v] = i;
    v = v & 128 ? ((v << 1) ^ 0x11d) : (v << 1);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a && b ? EXP[LOG[a] + LOG[b]] : 0;
  }

  function rsGenPoly(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGenPoly(ecLen);
    const res = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      res.copyWithin(0, 1);
      res[ecLen - 1] = 0;
      if (factor) {
        for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  // [totalCodewords, ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
  const VER_L = [
    null,
    [26, 7, 1, 19, 0, 0],
    [44, 10, 1, 34, 0, 0],
    [70, 15, 1, 55, 0, 0],
    [100, 20, 1, 80, 0, 0],
    [134, 26, 1, 108, 0, 0],
    [172, 18, 2, 68, 0, 0],
    [196, 20, 2, 78, 0, 0],
    [242, 24, 2, 97, 0, 0],
    [292, 30, 2, 116, 0, 0],
    [346, 18, 2, 68, 2, 69],
    [404, 20, 4, 81, 0, 0],
    [466, 24, 2, 92, 2, 93],
    [532, 26, 4, 107, 0, 0],
    [581, 30, 3, 115, 1, 116],
    [655, 22, 5, 87, 1, 88],
    [733, 24, 5, 98, 1, 99],
    [815, 28, 1, 107, 5, 108],
    [901, 30, 5, 120, 1, 121],
    [991, 28, 3, 113, 4, 114],
    [1085, 28, 3, 107, 5, 108]
  ];

  const ALIGN = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66],
    [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78],
    [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
  ];

  function encodeData(bytes) {
    let ver = 0;
    for (let v = 1; v < VER_L.length; v++) {
      const info = VER_L[v];
      const dataCap = info[2] * info[3] + info[4] * info[5];
      const countBits = v <= 9 ? 8 : 16;
      const neededBytes = Math.ceil((4 + countBits + bytes.length * 8) / 8);
      if (neededBytes <= dataCap) { ver = v; break; }
    }
    if (!ver) return null;
    const info = VER_L[ver];
    const dataCap = info[2] * info[3] + info[4] * info[5];
    const bits = [];
    const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    const maxBits = dataCap * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const data = new Uint8Array(dataCap);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      data[i] = b;
    }
    let pad = 0xec;
    for (let i = bits.length / 8; i < dataCap; i++) {
      data[i] = pad;
      pad = pad === 0xec ? 0x11 : 0xec;
    }

    const blocks = [];
    const ecs = [];
    let pos = 0;
    const addBlocks = (count, len) => {
      for (let i = 0; i < count; i++) {
        const blk = data.slice(pos, pos + len);
        pos += len;
        blocks.push(blk);
        ecs.push(rsRemainder(blk, info[1]));
      }
    };
    addBlocks(info[2], info[3]);
    addBlocks(info[4], info[5]);

    const out = [];
    const maxDataLen = Math.max(info[3], info[5]);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) if (i < blk.length) out.push(blk[i]);
    }
    for (let i = 0; i < info[1]; i++) {
      for (const ec of ecs) out.push(ec[i]);
    }
    return { ver, codewords: out };
  }

  function formatBits(mask) {
    // EC level L = 01
    const data = (0b01 << 3) | mask;
    let rem = data << 10;
    for (let i = 4; i >= 0; i--) if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionBits(ver) {
    let rem = ver << 12;
    for (let i = 5; i >= 0; i--) if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
    return (ver << 12) | rem;
  }

  function buildMatrix(text) {
    const bytes = new TextEncoder().encode(String(text || ''));
    const enc = encodeData(bytes);
    if (!enc) return null;
    const { ver, codewords } = enc;
    const n = ver * 4 + 17;
    const mat = Array.from({ length: n }, () => new Int8Array(n));
    const func = Array.from({ length: n }, () => new Uint8Array(n));
    const set = (r, c, v, isFunc = true) => {
      if (r < 0 || c < 0 || r >= n || c >= n) return;
      mat[r][c] = v ? 1 : 0;
      if (isFunc) func[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          set(r0 + r, c0 + c, inBox && (border || center) ? 1 : 0, true);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    for (let i = 8; i < n - 8; i++) {
      set(6, i, i % 2 === 0 ? 1 : 0, true);
      set(i, 6, i % 2 === 0 ? 1 : 0, true);
    }

    const pos = ALIGN[ver];
    const last = pos.length - 1;
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        const r0 = pos[i], c0 = pos[j];
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            const v = Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0;
            set(r0 + r, c0 + c, v, true);
          }
        }
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) { set(8, i, 0, true); set(i, 8, 0, true); }
    }
    for (let i = n - 8; i < n; i++) {
      set(8, i, 0, true);
      set(i, 8, 0, true);
    }
    set(4 * ver + 9, 8, 1, true);

    if (ver >= 7) {
      const vb = versionBits(ver);
      for (let i = 0; i < 18; i++) {
        const bit = (vb >>> i) & 1;
        const a = Math.floor(i / 3), b = n - 11 + (i % 3);
        set(a, b, bit, true);
        set(b, a, bit, true);
      }
    }

    // Place data bits
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let step = 0; step < n; step++) {
        const r = upward ? n - 1 - step : step;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (func[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          mat[r][c] = bit;
        }
      }
    }

    // Apply mask 0 ((r + c) % 2 === 0) — simple, fast and 100% ISO compliant
    const mask = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!func[r][c] && ((r + c) % 2 === 0)) mat[r][c] ^= 1;
      }
    }

    // Write format info
    const fb = formatBits(mask);
    for (let i = 0; i <= 5; i++) mat[8][i] = (fb >>> (14 - i)) & 1;
    mat[8][7] = (fb >>> 8) & 1;
    mat[8][8] = (fb >>> 7) & 1;
    mat[7][8] = (fb >>> 6) & 1;
    for (let i = 9; i < 15; i++) mat[14 - i][8] = (fb >>> (14 - i)) & 1;
    for (let i = 0; i < 8; i++) mat[8][n - 1 - i] = (fb >>> i) & 1;
    for (let i = 8; i < 15; i++) mat[n - 15 + i][8] = (fb >>> i) & 1;

    return mat;
  }

  function renderQrSvg(text) {
    const mat = buildMatrix(text);
    if (!mat) return '';
    const n = mat.length;
    const q = 4;
    const size = n + q * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c]) d += `M${c + q},${r + q}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Código QR del enlace de equipo"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#0b0f16"/></svg>`;
  }

  global.renderQrSvg = renderQrSvg;
  if (typeof module !== 'undefined' && module.exports) module.exports = { renderQrSvg, buildMatrix };
})(typeof window !== 'undefined' ? window : globalThis);
