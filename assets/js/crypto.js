/* SHA-256 / HMAC / PBKDF2 thuần JS (WebCrypto không chắc chắn có ở trang file:// trên iOS) */
var Cx = (function () {
    var K = new Int32Array(64), H0 = new Int32Array(8);
    (function () {
        function fr(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
        for (var n = 2, i = 0; i < 64; n++) {
            for (var p = true, f = 2; f * f <= n; f++) if (n % f === 0) { p = false; break; }
            if (p) { if (i < 8) H0[i] = fr(Math.pow(n, 1 / 2)); K[i++] = fr(Math.pow(n, 1 / 3)); }
        }
    })();
    var W = new Int32Array(64);
    function comp(h, m, o) {
        var i, x, y, t1, t2;
        for (i = 0; i < 16; i++) W[i] = m[o + i];
        for (; i < 64; i++) {
            x = W[i - 15]; y = W[i - 2];
            W[i] = (W[i - 16] + W[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10)) | 0;
        }
        var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], j = h[7];
        for (i = 0; i < 64; i++) {
            t1 = (j + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + W[i]) | 0;
            t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
            j = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += j;
    }
    // Băm tiếp từ trạng thái h, đã có pre byte phía trước
    function run(h, bytes, pre) {
        var L = bytes.length, nb = ((L + 8) >> 6) + 1, w = new Int32Array(nb * 16), i;
        for (i = 0; i < L; i++) w[i >> 2] |= bytes[i] << (24 - (i & 3) * 8);
        w[L >> 2] |= 128 << (24 - (L & 3) * 8);
        w[nb * 16 - 1] = (L + pre) * 8;
        for (i = 0; i < nb; i++) comp(h, w, i * 16);
        return h;
    }
    function out(h) { var r = new Uint8Array(32); for (var i = 0; i < 32; i++) r[i] = h[i >> 2] >>> (24 - (i & 3) * 8); return r; }
    function pads(key) {
        if (key.length > 64) key = out(run(H0.slice(), key, 0));
        var a = new Int32Array(16), b = new Int32Array(16), i;
        for (i = 0; i < 64; i++) { var k = key[i] || 0, s = 24 - (i & 3) * 8; a[i >> 2] |= (k ^ 54) << s; b[i >> 2] |= (k ^ 92) << s; }
        var x = H0.slice(), y = H0.slice(); comp(x, a, 0); comp(y, b, 0); return [x, y];
    }
    function mac(p, msg) { return out(run(p[1].slice(), out(run(p[0].slice(), msg, 64)), 64)); }
    function hmac(key, msg) { return mac(pads(key), msg); }
    function pbkdf2(pass, salt, iter) {
        var p = pads(pass), s = new Uint8Array(salt.length + 4); s.set(salt); s[s.length - 1] = 1;
        var u0 = mac(p, s), m = new Int32Array(16), T = new Int32Array(8), h = new Int32Array(8), i, j;
        for (i = 0; i < 32; i++) m[i >> 2] |= u0[i] << (24 - (i & 3) * 8);
        for (j = 0; j < 8; j++) T[j] = m[j];
        m[8] = 0x80000000 | 0; m[15] = 96 * 8;
        for (i = 1; i < iter; i++) {
            h.set(p[0]); comp(h, m, 0); for (j = 0; j < 8; j++) m[j] = h[j];
            h.set(p[1]); comp(h, m, 0); for (j = 0; j < 8; j++) { m[j] = h[j]; T[j] ^= h[j]; }
        }
        return out(T);
    }
    function utf8(s) { return new TextEncoder().encode(s); }
    function hex(b) { return Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join(''); }
    function unhex(s) { var r = new Uint8Array(s.length / 2); for (var i = 0; i < r.length; i++) r[i] = parseInt(s.substr(i * 2, 2), 16); return r; }
    function cat(a, b) { var r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; }
    function xor(key, n, d) {
        var p = pads(hmac(key, utf8('enc'))), r = new Uint8Array(d.length);
        for (var i = 0, c = 0; i < d.length; c++) {
            var k = mac(p, cat(n, new Uint8Array([c >>> 24, c >>> 16, c >>> 8, c])));
            for (var j = 0; j < 32 && i < d.length; j++, i++) r[i] = d[i] ^ k[j];
        }
        return r;
    }
    return {
        utf8: utf8, hex: hex, unhex: unhex, pbkdf2: pbkdf2,
        seal: function (key, obj) {
            var n = crypto.getRandomValues(new Uint8Array(16)), c = xor(key, n, utf8(JSON.stringify(obj)));
            return { n: hex(n), c: hex(c), t: hex(hmac(hmac(key, utf8('mac')), cat(n, c))) };
        },
        open: function (key, box) { // null nếu sai khóa hoặc dữ liệu bị sửa
            var n = unhex(box.n), c = unhex(box.c);
            if (hex(hmac(hmac(key, utf8('mac')), cat(n, c))) !== box.t) return null;
            return JSON.parse(new TextDecoder().decode(xor(key, n, c)));
        }
    };
})();
