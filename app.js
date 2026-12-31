'use strict';
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var NATIVE = window.AndroidApp || null;   // có khi chạy trong ứng dụng Android (APK), xem thư mục android
  var app = $('#app'), layer = $('#layer'), fileInput = $('#file');
  var db = null;          // dữ liệu danh bạ đang dùng
  var device = null;      // cặp khóa của máy này: { priv, pub, id, text, code }
  var units = {}, teams = {}, people = {};
  var PER_PAGE = 50;
  var prefs = { size: 'm', unit: 0 };
  var views = {};         // trạng thái từng màn hình: từ khóa tìm, số trang, vị trí cuộn
  var offlineReady = false;

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function icon(n) { return '<svg class="ic" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; }
  function toast(t) { var e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove('on'); }, 2200); }

  /* ---------- Lưu trữ trong máy (IndexedDB) ---------- */
  function store(mode, fn) {
    return new Promise(function (ok, no) {
      var r = indexedDB.open('danhba', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onerror = function () { no(r.error); };
      r.onsuccess = function () {
        var d = r.result, t = d.transaction('kv', mode), q = fn(t.objectStore('kv'));
        t.oncomplete = function () { d.close(); ok(q.result); };
        t.onerror = t.onabort = function () { d.close(); no(t.error); };
      };
    });
  }

  /* ---------- Khóa thiết bị ----------
     Mỗi máy tự sinh một cặp khóa ECDH P-256. Khóa riêng tạo với extractable = false: kể cả mã của ứng dụng cũng không
     đọc ra được, chỉ dùng được ngay trong máy này. Khóa công khai (device_pub_key) gửi cho quản trị viên để mã hóa file.
     Không đổi sang X25519: Safari đọc lại khóa X25519 từ IndexedDB bị null (WebKit bug 312279). */
  var EC = { name: 'ECDH', namedCurve: 'P-256' }, NO_BYTES = new Uint8Array(0);
  function bytes(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function base64(buf) { var a = new Uint8Array(buf), s = ''; for (var i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); }
  function utf8(s) { return new TextEncoder().encode(s); }
  function join(a, b) { var r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; }
  async function sha256(a) { return new Uint8Array(await crypto.subtle.digest('SHA-256', a)); }
  // Khóa công khai rút gọn 33 byte + 4 byte kiểm tra, để công cụ xuất phát hiện chuỗi bị sao chép thiếu hoặc sai
  async function describe(pair) {
    var raw = pair.pub, short = join(new Uint8Array([2 + (raw[64] & 1)]), raw.subarray(1, 33)), sum = await sha256(short);
    var id = Array.from(sum, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    return {
      priv: pair.priv, pub: raw, id: id,
      text: 'DBK1.' + base64(join(short, sum.subarray(0, 4))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      code: id.slice(0, 16).toUpperCase().match(/.{4}/g).join('-')
    };
  }
  // Lấy khóa của máy, chưa có thì sinh mới. Lỗi đọc phải báo ra ngoài, không được sinh khóa mới đè lên khóa cũ.
  async function loadDevice() {
    var read = function () { return store('readonly', function (s) { return s.get('device'); }); };
    var saved = await read();
    if (!saved) {
      var pair = await crypto.subtle.generateKey(EC, false, ['deriveBits']);
      var fresh = { priv: pair.privateKey, pub: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)) };
      // add() không ghi đè: nếu cửa sổ khác vừa sinh khóa trước thì dùng khóa đó
      await store('readwrite', function (s) { return s.add(fresh, 'device'); }).catch(function () {});
      saved = await read();   // chỉ đưa khóa cho người dùng khi chắc chắn máy đã lưu được
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    }
    if (!saved || !saved.priv || !saved.pub) throw new Error('device key not stored');
    return describe(saved);
  }

  /* ---------- File dữ liệu mã hóa riêng cho một máy ----------
     Khóa AES = HKDF-SHA256(ECDH(khóa dùng một lần, khóa của máy)). Không có khóa riêng của máy thì không giải mã được,
     nên sửa mã ứng dụng để bỏ qua bước so khóa cũng không mở được file. */
  function parseFile(text) {
    var f; try { f = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return null; }
    if (!f || f.format !== 'danhba-cax') return null;
    if (f.version === 1) return { old: true };
    return f.version === 2 && [f.created, f.device, f.epk, f.iv, f.data].every(function (x) { return typeof x === 'string' && x; }) ? f : null;
  }
  // epk: khóa công khai dùng một lần trong file, other: khóa công khai của phía bên kia, pub: khóa của máy nhận
  async function fileKey(priv, other, epk, pub) {
    var peer = await crypto.subtle.importKey('raw', other, EC, false, []);
    var base = await crypto.subtle.importKey('raw', await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, priv, 256), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: NO_BYTES, info: join(utf8('danhba-cax/2'), join(epk, pub)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  function gcm(f) { return { name: 'AES-GCM', iv: bytes(f.iv), additionalData: utf8(['danhba-cax', 2, f.created, f.device, f.epk].join('|')) }; }
  async function openFile(f) {
    var epk = bytes(f.epk), key = await fileKey(device.priv, epk, epk, device.pub);
    var data = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(gcm(f), key, bytes(f.data))));
    data.created = f.created;
    return data;
  }
  // Mã hóa dữ liệu có sẵn từ bản cũ (đang lưu dạng đọc được) bằng khóa của chính máy này
  async function sealFile(data) {
    var once = await crypto.subtle.generateKey(EC, false, ['deriveBits']), epk = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey));
    var f = { format: 'danhba-cax', version: 2, created: data.created, device: device.id, epk: base64(epk), iv: base64(crypto.getRandomValues(new Uint8Array(12))) };
    var key = await fileKey(once.privateKey, device.pub, epk, device.pub);
    f.data = base64(await crypto.subtle.encrypt(gcm(f), key, utf8(JSON.stringify({ org: data.org, logo: data.logo, units: data.units, teams: data.teams || [], people: data.people }))));
    return f;
  }

  /* ---------- Tìm kiếm không phân biệt dấu, hoa thường ---------- */
  // Mỗi ký tự cho ra đúng một ký tự, để biết vị trí cần tô màu trong tên gốc
  function fold(s) {
    return Array.from(s.normalize('NFC').toLowerCase(), function (c) { return c === 'đ' ? 'd' : c.normalize('NFD').charAt(0); }).join('');
  }
  function digits(s) { return s.replace(/\D/g, ''); }
  function setData(d) {
    db = d; units = {}; teams = {}; people = {};
    d.units.forEach(function (u) { u.n = u.n.normalize('NFC'); u.f = fold(u.n); u.c = 0; units[u.id] = u; });
    // File xuất từ bản cũ không có đội: hiển thị như trước
    (d.teams || []).forEach(function (t) { t.n = t.n.normalize('NFC'); t.c = 0; teams[t.id] = t; });
    d.people.forEach(function (p) {
      p.n = p.n.normalize('NFC'); p.f = fold(p.n); p.pf = fold(p.p); p.d = digits(p.m) + ' ' + digits(p.l);
      people[p.id] = p; units[p.u].c++; if (teams[p.t]) teams[p.t].c++;
    });
  }
  function search(q) {
    var raw = q.trim().normalize('NFC').toLowerCase(), f = fold(raw), words = f.split(/\s+/), num = /^[\d\s.+()-]+$/.test(raw) ? digits(raw) : '';
    var all = function (hay) { return words.every(function (w) { return hay.indexOf(w) >= 0; }); };
    // Điểm nhỏ xếp trước: đúng cả dấu, đầu từ, có chứa, rồi mới đến các từ rời
    var score = function (name, folded) {
      if (name.toLowerCase().indexOf(raw) >= 0 && raw !== f) return 0;
      if ((' ' + folded).indexOf(' ' + f) >= 0) return 1;
      if (folded.indexOf(f) >= 0) return 2;
      return all(folded) ? 3 : 9;
    };
    var pick = function (list, fn) {
      return list.map(function (x, i) { return { x: x, s: fn(x), i: i }; }).filter(function (r) { return r.s < 9; })
        .sort(function (a, b) { return a.s - b.s || a.i - b.i; }).map(function (r) { return r.x; });
    };
    return {
      words: words,
      units: pick(db.units, function (u) { return score(u.n, u.f); }),
      people: pick(db.people, function (p) {
        var s = score(p.n, p.f);
        if (s === 9 && num && p.d.indexOf(num) >= 0) s = 4;
        if (s === 9 && all(p.f + ' ' + p.pf)) s = 5;
        return s;
      })
    };
  }
  function mark(text, words) {
    if (!words) return esc(text);
    var chars = Array.from(text), f = fold(text), on = [];
    words.forEach(function (w) { if (w) for (var i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + 1)) for (var j = 0; j < w.length; j++) on[i + j] = true; });
    var out = '';
    chars.forEach(function (c, i) { if (on[i] && !on[i - 1]) out += '<mark>'; out += esc(c); if (on[i] && !on[i + 1]) out += '</mark>'; });
    return out;
  }

  /* ---------- Số điện thoại ---------- */
  // Một ô có thể ghi nhiều số, cách nhau bằng / ; , hoặc " - "
  function numbers(s) { return s.split(/[\/;,\n]|\s[-–]\s/).map(function (x) { return x.trim(); }).filter(function (x) { return digits(x).length >= 3; }); }
  function dialable(s) { return (/^\s*\+/.test(s) ? '+' : '') + digits(s); }
  function pretty(s) { var d = digits(s); return /^\s*0/.test(s) && d.length === 10 ? d.replace(/(\d{4})(\d{3})(\d{3})/, '$1 $2 $3') : /^\s*0/.test(s) && d.length === 11 ? d.replace(/(\d{4})(\d{4})(\d{3})/, '$1 $2 $3') : s; }

  // Số trực ban của đơn vị: mỗi dòng có thể có nhãn, ví dụ "tại Long An: 02723.989.235"
  function duty(u, link) {
    return (u.d || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).map(function (line, i) {
      var cut = line.lastIndexOf(':'), label = cut < 0 ? '' : line.slice(0, cut).trim();
      if (!label) label = i ? '' : 'Trực ban'; else if (/^tại\s/.test(label)) label = 'Trực ban ' + label;
      var nums = line.slice(cut + 1).split(/[\/;,]|\s[-–]\s/).map(function (x) { return x.trim(); }).filter(Boolean).map(function (n) {
        return link && digits(n).length >= 3 ? '<a href="tel:' + dialable(n) + '">' + icon('call') + esc(pretty(n)) + '</a>' : digits(n).length >= 3 ? '<span class="nw">' + esc(pretty(n)) + '</span>' : esc(n);
      });
      return (label ? esc(label) + ': ' : '') + nums.join(link ? ' ' : ', ');
    });
  }

  /* ---------- Danh sách ---------- */
  // Biểu tượng chức vụ ở góc: '' hoặc file cũ = mặc định (cấp trưởng có ngôi sao), 'none' = không hiện
  function badge(p) {
    var name = p.k ? 'cv-' + p.k : p.s === 1 ? 'star' : '';
    return name && document.getElementById('i-' + name) ? '<svg class="ic pi' + (p.i ? ' cx cx-' + esc(p.i) : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>' : '';
  }
  function avatar(p) {
    var w = p.n.split(/\s+/), t = Array.from(w[0] || '')[0] || '';
    if (w.length > 1) t += Array.from(w[w.length - 1])[0];
    return '<span class="av ' + (p.c ? 'cx cx-' + esc(p.c) : 'k' + p.s) + '" aria-hidden="true">' + esc(t.toUpperCase()) + badge(p) + '</span>';
  }
  var ARROW = '<svg class="ic go" aria-hidden="true"><use href="#i-next"/></svg>';
  function unitRow(u, words) {
    return '<div class="row"><button data-unit="' + u.id + '"><span class="av sq">' + icon('unit') + '</span><span class="t"><b>' + mark(u.n, words) + '</b>' + duty(u).map(function (x) { return '<small>' + x + '</small>'; }).join('') + '<small>' + u.c + ' cán bộ</small></span>' + ARROW + '</button></div>';
  }
  function personRow(p, words, inUnit) {
    var n = numbers(p.m).concat(numbers(p.l))[0];
    return '<div class="row"><button data-person="' + p.id + '">' + avatar(p) + '<span class="t"><b>' + mark(p.n, words) + '</b><small>' + esc(p.p) + '</small>' + (inUnit ? '' : '<small>' + esc(units[p.u].n + (teams[p.t] ? ' - ' + teams[p.t].n : '')) + '</small>') + '</span></button>' +
      (n ? '<a class="dial" href="tel:' + dialable(n) + '" aria-label="Gọi ' + esc(p.n) + '">' + icon('call') + esc(pretty(n)) + '</a>' : '') + '</div>';
  }
  function section(title, count, rows) { return '<div class="sec"><span>' + title + '</span><span>' + count + '</span></div><div class="list">' + rows + '</div>'; }
  // Dòng tên đội, chèn trước người đầu tiên của mỗi đội trong màn hình đơn vị
  function teamHead(p, prev) {
    var t = teams[p.t];
    return t && (!prev || prev.t !== p.t) ? '<div class="team"><span>' + esc(t.n) + '</span><span>' + t.c + ' cán bộ</span></div>' : '';
  }
  // Danh sách cán bộ, mỗi trang 50 người
  function peopleSection(title, list, view, words, inUnit) {
    var total = list.length, pages = Math.max(1, Math.ceil(total / PER_PAGE)), page = view.page = Math.min(Math.max(1, view.page), pages), from = (page - 1) * PER_PAGE;
    var h = section(title, total, list.slice(from, from + PER_PAGE).map(function (p, i, a) { return (inUnit ? teamHead(p, a[i - 1]) : '') + personRow(p, words, inUnit); }).join(''));
    if (pages > 1) {
      var opts = ''; for (var i = 1; i <= pages; i++) opts += '<option value="' + i + '"' + (i === page ? ' selected' : '') + '>Trang ' + i + ' / ' + pages + '</option>';
      h += '<nav class="pager" aria-label="Chuyển trang"><button data-page="' + (page - 1) + '"' + (page === 1 ? ' disabled' : '') + '>' + icon('back') + 'Trước</button><select id="page" aria-label="Chọn trang">' + opts + '</select><button data-page="' + (page + 1) + '"' + (page === pages ? ' disabled' : '') + '>Sau' + icon('next') + '</button></nav>' +
        '<p class="range">Hiển thị ' + (from + 1) + '–' + Math.min(total, from + PER_PAGE) + ' trên ' + total + ' cán bộ</p>';
    }
    return h;
  }
  function nothing(q) { return '<div class="none">' + icon('find') + '<p>Không tìm thấy kết quả nào khớp với “' + esc(q.trim()) + '”.</p></div>'; }

  /* ---------- Các màn hình ---------- */
  function top(title, sub, logo) {
    return '<div class="bar">' + (logo && /^data:image\/png;base64,/.test(db.logo) ? '<img src="' + esc(db.logo) + '" alt="">' : '') + '<div><h1' + (logo ? '' : ' class="title"') + '>' + esc(title) + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div></div>';
  }
  function tabs(active) {
    return '<nav class="tabs" aria-label="Mục chính">' + [['units', 'units', 'Đơn vị'], ['people', 'people', 'Cán bộ'], ['settings', 'gear', 'Cài đặt']].map(function (t) {
      return '<button data-tab="' + t[0] + '"' + (t[0] === active ? ' aria-current="page"' : '') + '>' + icon(t[1]) + t[2] + '</button>';
    }).join('') + '</nav>';
  }
  function listHtml(s) {
    var view = views[viewKey(s)], q = view.q, r;
    if (s.v === 'unit') {
      var list = db.people.filter(function (p) { return p.u === s.id; });
      return list.length ? peopleSection('Cán bộ', list, view, null, true) : '<div class="none">' + icon('unit') + '<p>Đơn vị này chưa có cán bộ trong danh bạ.</p></div>';
    }
    if (s.v === 'people') {
      if (!q.trim()) return peopleSection('Tất cả cán bộ', db.people, view);
      r = search(q); return r.people.length ? peopleSection('Kết quả', r.people, view, r.words) : nothing(q);
    }
    if (!q.trim()) return section('Tất cả đơn vị', db.units.length, db.units.map(function (u) { return unitRow(u); }).join(''));
    r = search(q);
    return (r.units.length ? section('Đơn vị', r.units.length, r.units.map(function (u) { return unitRow(u, r.words); }).join('')) : '') +
      (r.people.length ? peopleSection('Cán bộ', r.people, view, r.words) : '') || nothing(q);
  }
  function refresh() { $('#out').innerHTML = listHtml(cur()); }
  function searchPage(s) {
    var isUnits = s.v === 'units', view = views[s.v];
    app.innerHTML = '<header class="top">' + (isUnits ? top(db.org, db.units.length + ' đơn vị, ' + db.people.length + ' cán bộ', true) : top('Cán bộ')) +
      '<div class="search">' + icon('find') + '<input type="search" id="q" placeholder="' + (isUnits ? 'Tìm đơn vị, cán bộ, số điện thoại' : 'Tìm tên, chức vụ, số điện thoại') + '" aria-label="Tìm kiếm" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"><button class="round" id="clear" aria-label="Xóa chữ tìm kiếm">' + icon('x') + '</button></div></header><main id="out"></main>' + tabs(s.v);
    var q = $('#q'), show = function () { $('#clear').style.display = view.q ? '' : 'none'; refresh(); };
    var set = function (text) { view.q = text; view.page = 1; show(); window.scrollTo(0, 0); };
    q.value = view.q; show();
    q.addEventListener('input', function () { set(q.value); });
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') q.blur(); });
    $('#clear').addEventListener('click', function () { q.value = ''; set(''); q.focus(); });
  }
  function unitPage(s) {
    var u = units[s.id];
    app.innerHTML = '<header class="top"><div class="bar"><button class="round back" data-back aria-label="Quay lại">' + icon('back') + '</button><div><h1>' + esc(u.n) + '</h1>' + duty(u, true).map(function (x) { return '<p class="duty">' + x + '</p>'; }).join('') + '<p>' + u.c + ' cán bộ</p></div></div></header><main id="out"></main>' + tabs(s.t || 'units');
    refresh();
  }
  function setRow(ic, color, title, sub, attr) {
    var tag = attr ? 'button' : 'div';
    return '<' + tag + ' class="set"' + (attr ? ' ' + attr : '') + '><span class="tint ' + color + '">' + icon(ic) + '</span><span><span class="t"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></span>' + (attr ? ARROW : '') + '</span></' + tag + '>';
  }
  function group(title, rows) { return (title ? '<h2 class="head">' + title + '</h2>' : '<div style="height:14px"></div>') + '<div class="list">' + rows + '</div>'; }
  function when(iso) { var d = new Date(iso), z = function (n) { return ('0' + n).slice(-2); }; return z(d.getHours()) + ':' + z(d.getMinutes()) + ' ' + z(d.getDate()) + '/' + z(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function settingsPage() {
    var def = units[prefs.unit];
    app.innerHTML = '<header class="top">' + top('Cài đặt') + '</header><main>' +
      group('', setRow('lock', '', 'Khóa của máy này', 'Mã đối chiếu ' + device.code, 'data-set="device"')) +
      group('Dữ liệu', setRow('file', 'blue', 'Nhập file dữ liệu mới', 'Thay thế toàn bộ dữ liệu trong máy', 'data-pick') + setRow('db', 'gold', db.units.length + ' đơn vị, ' + db.people.length + ' cán bộ', 'Xuất lúc ' + when(db.created)) +
        (offlineReady ? setRow('cloud', 'ok', 'Đã lưu xong ứng dụng', 'Dùng được khi không có mạng') : setRow('cloud', 'ok', 'Chưa lưu xong ứng dụng', 'Giữ ứng dụng mở khi có mạng thêm một lát'))) +
      '<p class="hint">Dữ liệu được mã hóa và chỉ mở được trên máy này. Mỗi khi danh bạ thay đổi, quản trị viên gửi file du-lieu-danhba.json xuất riêng cho máy này.</p>' +
      group('Khi mở ứng dụng', setRow('pin', 'red', 'Đơn vị mặc định', def ? def.n : 'Chưa chọn', 'data-set="unit"')) +
      group('Cỡ chữ', '<div class="seg">' + [['m', 'Vừa'], ['l', 'Lớn'], ['xl', 'Rất lớn']].map(function (z) { return '<button data-size-pick="' + z[0] + '" aria-pressed="' + (prefs.size === z[0]) + '">' + z[1] + '</button>'; }).join('') + '</div>') +
      group('Khác', setRow('phone', '', NATIVE ? 'Cài trên điện thoại khác' : 'Cài lên Màn hình chính', 'Hướng dẫn từng bước', 'data-set="install"') + setRow('trash', 'red', 'Xóa dữ liệu khỏi máy', 'Dùng khi đổi máy hoặc bàn giao máy', 'data-wipe')) +
      '<footer class="foot">© 2027 -Bản quyền Đội Viễn thông - Cơ yếu.<br>Xây dựng bởi Xuân Mạnh - Phone: <a href="tel:0784240785">0784.240785</a></footer></main>' + tabs('settings');
  }

  /* ---------- Bảng trượt từ dưới lên ---------- */
  function sheet(html, label) { layer.innerHTML = '<div class="shade"><div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(label) + '" tabindex="-1">' + html + '</div></div>'; document.body.style.overflow = 'hidden'; $('.sheet').focus({ preventScroll: true }); }
  function closeLayer() { layer.innerHTML = ''; document.body.style.overflow = ''; }
  function personSheet(id, inUnit) {
    var p = people[id], u = units[p.u], mob = numbers(p.m), all = mob.concat(numbers(p.l)), first = all[0], h;
    h = '<h2>' + esc(p.n) + '</h2><p>' + esc(p.p) + '</p>' + (teams[p.t] ? '<p>' + esc(teams[p.t].n) + '</p>' : '') + '<p>' + esc(u.n) + '</p>' + (p.g ? '<p>' + esc(p.g) + '</p>' : '');
    if (first) {
      var d = dialable(first);
      h += '<a class="big" href="tel:' + d + '">' + esc(pretty(first)) + '</a><div class="trio' + (mob.length ? '' : ' duo') + '"><a class="tile go" href="tel:' + d + '">' + icon('call') + 'Gọi</a>' +
        (mob.length ? '<a class="tile" href="sms:' + d + '">' + icon('sms') + 'Nhắn tin</a>' : '') + '<button class="tile" data-copy="' + esc(d) + '">' + icon('copy') + 'Sao chép số</button></div>';
      all.slice(1).forEach(function (n, i) { var isMob = i + 1 < mob.length; h += '<a class="wide" href="tel:' + dialable(n) + '">' + icon(isMob ? 'call' : 'desk') + (isMob ? 'Gọi số khác: ' : 'Gọi máy bàn: ') + esc(pretty(n)) + '</a>'; });
    } else h += '<p style="margin:16px 0">Chưa có số điện thoại.</p>';
    if (!inUnit) h += '<button class="wide" data-goto="' + u.id + '">' + icon('unit') + 'Xem ' + esc(u.n) + '</button>';
    sheet(h + '<button class="wide" data-back>Đóng</button>', p.n);
  }
  var STEPS = '<ol class="steps"><li><span>Mở trang này bằng <b>Safari</b>.</span></li><li><span>Bấm nút Chia sẻ ' + icon('share') + '. Nếu không thấy, bấm <b>•••</b> rồi chọn <b>Chia sẻ</b>.</span></li><li><span>Kéo xuống, chọn <b>Thêm vào Màn hình chính</b>.</span></li><li><span>Nếu có mục <b>Mở dưới dạng ứng dụng web</b>, để ở trạng thái bật. Bấm <b>Thêm</b>.</span></li><li><span>Mở biểu tượng <b>Danh bạ</b> ngoài màn hình chính, sao chép khóa của máy tại đó và gửi cho quản trị viên.</span></li></ol>';
  var STEPS_APK = '<ol class="steps"><li><span>Gửi file <b>DanhBa.apk</b> sang điện thoại Android khác (Zalo, cáp USB hoặc thẻ nhớ).</span></li><li><span>Trên điện thoại đó, mở ứng dụng <b>Tệp</b> (hoặc <b>File của bạn</b>) và bấm vào file.</span></li><li><span>Nếu máy hỏi, bật <b>Cho phép từ nguồn này</b> rồi quay lại.</span></li><li><span>Bấm <b>Cài đặt</b>, sau đó <b>Mở</b>, sao chép khóa của máy và gửi cho quản trị viên.</span></li></ol>';
  function settingSheet(kind) {
    if (kind === 'install' && NATIVE) return sheet('<h2>Cài trên điện thoại khác</h2>' + STEPS_APK + '<button class="wide" data-back>Đóng</button>', 'Cài trên điện thoại khác');
    if (kind === 'install') return sheet('<h2>Cài lên Màn hình chính</h2>' + (installed ? '<p>Ứng dụng đang chạy từ Màn hình chính của máy này. Các bước dưới đây dành cho máy khác.</p>' : '') + STEPS + '<button class="wide" data-back>Đóng</button>', 'Cài lên Màn hình chính');
    if (kind === 'device') return sheet('<h2>Khóa của máy này</h2><p>Gửi chuỗi này cho quản trị viên để nhận file dữ liệu riêng cho máy.</p>' + keyBox() + '<button class="wide" data-back>Đóng</button>', 'Khóa của máy này');
    var pick = function (id, name) { return '<button data-default="' + id + '" aria-pressed="' + ((units[prefs.unit] ? prefs.unit : 0) === id) + '">' + esc(name) + '</button>'; };
    sheet('<h2>Đơn vị mặc định</h2><p>Mở ứng dụng là vào thẳng danh sách cán bộ của đơn vị này.</p><div class="picks">' + pick(0, 'Không chọn') + db.units.map(function (u) { return pick(u.id, u.n); }).join('') + '</div><button class="wide" data-back>Đóng</button>', 'Đơn vị mặc định');
  }

  /* ---------- Khóa của máy, nhập dữ liệu ---------- */
  function readyText() { return offlineReady ? 'Ứng dụng đã lưu vào máy, dùng được khi không có mạng.' : 'Đang lưu ứng dụng vào máy, hãy giữ kết nối mạng…'; }
  function keyBox() {
    return '<div class="key"><span class="kn">device_pub_key</span><code id="devkey">' + device.text + '</code><small>Mã đối chiếu: <b>' + device.code + '</b></small></div>' +
      '<button class="wide go" data-copy-key>' + icon('copy') + 'Sao chép khóa</button>';
  }
  function welcome(err) {
    app.innerHTML = '<div class="page"><img src="icon-192.png" alt=""><h1>Danh bạ</h1><p>Mỗi file dữ liệu chỉ mở được trên đúng một máy.</p><div class="card">' +
      '<h2 class="step">1. Gửi khóa của máy này cho quản trị viên</h2>' + keyBox() +
      '<h2 class="step">2. Nhập file dữ liệu nhận được</h2><button class="wide" data-pick>' + icon('file') + 'Chọn file du-lieu-danhba.json</button>' +
      '<div id="err">' + errBox(err) + '</div></div><p class="ready" id="ready">' + readyText() + '</p></div>';
  }
  function errBox(m) { return m ? '<div class="err" role="alert">' + esc(m) + '</div>' : ''; }
  // Báo lỗi nhập file: màn hình đầu hiện ngay dưới nút chọn file, đang xem danh bạ thì hiện bảng thông báo
  function importError(m) {
    if (!db) { $('#err').innerHTML = errBox(m); return $('#err').scrollIntoView({ block: 'nearest' }); }
    alert(m);
  }
  function keyErrorPage() {
    app.innerHTML = '<div class="page"><img src="icon-192.png" alt=""><h1>Chưa mở được khóa của máy</h1><p>Hãy đóng hẳn ứng dụng rồi mở lại. Nếu vẫn lỗi, kiểm tra dung lượng trống và không dùng chế độ duyệt riêng tư.</p></div>';
  }
  async function importFile(text) {
    var f = parseFile(text), data;
    if (!f) return importError('Đây không phải file dữ liệu danh bạ. Hãy chọn đúng file du-lieu-danhba.json.');
    if (f.old) return importError('File này xuất theo kiểu cũ, không còn dùng được. Hãy gửi khóa của máy cho quản trị viên để nhận file mới.');
    if (f.device !== device.id) return importError('File này được xuất cho máy khác nên không nhập được vào máy này. Hãy gửi khóa của máy cho quản trị viên để nhận đúng file.');
    try { data = await openFile(f); } catch (e) { return importError('File dữ liệu bị hỏng hoặc đã bị sửa. Hãy nhờ quản trị viên xuất và gửi lại.'); }
    // Chỉ lưu bản mã hóa, không lưu danh bạ dạng đọc được
    try { await store('readwrite', function (s) { return s.put(f, 'file'); }); } catch (e) { return importError('Không lưu được vào điện thoại. Hãy kiểm tra dung lượng trống rồi thử lại.'); }
    setData(data); closeLayer(); openFirst();
    toast('Đã nhập ' + data.people.length + ' cán bộ, ' + data.units.length + ' đơn vị');
  }
  fileInput.addEventListener('change', async function () {
    var f = fileInput.files[0]; if (!f) return;
    var text = await new Response(f).text(); fileInput.value = '';
    importFile(text);
  });
  function savePrefs() { return store('readwrite', function (s) { return s.put(prefs, 'prefs'); }).catch(function () { toast('Không lưu được cài đặt'); }); }
  function applySize() { document.documentElement.dataset.size = prefs.size; document.documentElement.style.setProperty('--z', { m: 1, l: 1.15, xl: 1.3 }[prefs.size] || 1); }

  function installPage() {
    app.innerHTML = '<div class="page"><img src="icon-192.png" alt=""><h1>Cài Danh bạ vào iPhone</h1><p>Làm một lần, sau đó mở như mọi ứng dụng khác, không cần mạng.</p><div class="card">' + STEPS + '</div></div>';
  }

  /* ---------- Điều hướng: dùng lịch sử trình duyệt để vuốt cạnh trái là quay lại ----------
     v: màn hình, id: đơn vị, p: cán bộ đang xem, set: bảng cài đặt, t: tab đang chọn, d: số bước tính từ màn hình gốc */
  var shown = null, nextTab = null;
  function cur() { return history.state || { v: 'units', d: 0 }; }
  function viewKey(s) { return s.v === 'unit' ? 'u' + s.id : s.v; }
  function render() {
    if (!db) { shown = null; closeLayer(); return device ? welcome() : keyErrorPage(); }
    var s = cur();
    if (nextTab) { s = { v: nextTab, d: 0 }; nextTab = null; history.replaceState(s, ''); }
    if (!/^(units|people|settings|unit)$/.test(s.v) || s.v === 'unit' && !units[s.id] || s.p && !people[s.p]) { s = { v: 'units', d: 0 }; history.replaceState(s, ''); }
    var k = viewKey(s), view = views[k] = views[k] || { q: '', page: 1, y: 0 };
    if (shown !== k) {
      if (s.v === 'unit') unitPage(s); else if (s.v === 'settings') settingsPage(); else searchPage(s);
      shown = k; window.scrollTo(0, view.y);
    }
    if (s.p) personSheet(s.p, s.v === 'unit'); else if (s.set) settingSheet(s.set); else closeLayer();
  }
  function remember() { var v = views[shown]; if (v) v.y = window.pageYOffset; }
  function go(s, replace) {
    var c = cur(); remember();
    if (s.v === 'unit' && !s.p) delete views['u' + s.id];
    s.t = c.t || (c.v === 'unit' ? 'units' : c.v); s.d = (c.d || 0) + (replace ? 0 : 1);
    history[replace ? 'replaceState' : 'pushState'](s, ''); render();
  }
  function goTab(tab) {
    var c = cur(); remember();
    if (c.v === tab && !c.d) return window.scrollTo(0, 0);
    nextTab = tab;
    if (c.d) history.go(-c.d); else render();
  }
  // Màn hình đầu tiên sau khi mở ứng dụng hoặc nhập dữ liệu
  function openFirst() {
    views = {}; shown = null; history.replaceState({ v: 'units', d: 0 }, '');
    if (units[prefs.unit]) history.pushState({ v: 'unit', id: prefs.unit, t: 'units', d: 1 }, '');
    render();
  }
  function turnPage(n) { views[shown].page = n; refresh(); window.scrollTo(0, 0); }
  window.addEventListener('popstate', render);
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  document.addEventListener('change', function (e) { if (e.target.id === 'page') turnPage(+e.target.value); });

  document.addEventListener('click', async function (e) {
    var t = e.target, el = function (a) { return t.closest('[data-' + a + ']'); }, c = cur(), x;
    if (t.classList.contains('shade')) return history.back();
    if ((x = el('person'))) return go({ v: c.v, id: c.id, p: +x.dataset.person });
    if ((x = el('unit'))) return go({ v: 'unit', id: +x.dataset.unit });
    if ((x = el('goto'))) return go({ v: 'unit', id: +x.dataset.goto }, true);
    if ((x = el('tab'))) return goTab(x.dataset.tab);
    if ((x = el('page'))) return turnPage(+x.dataset.page);
    if ((x = el('set'))) return go({ v: 'settings', set: x.dataset.set });
    if (el('back')) return history.back();
    if (el('pick')) return fileInput.click();
    if ((x = el('default'))) { prefs.unit = +x.dataset.default; await savePrefs(); shown = null; return history.back(); }
    if ((x = el('size-pick'))) { prefs.size = x.dataset.sizePick; applySize(); savePrefs(); remember(); settingsPage(); return window.scrollTo(0, views.settings.y); }
    if (el('copy-key')) {
      try { if (NATIVE) NATIVE.copy(device.text); else await navigator.clipboard.writeText(device.text); toast('Đã sao chép khóa, hãy gửi cho quản trị viên'); }
      catch (err) { getSelection().selectAllChildren($('#devkey')); toast('Hãy nhấn giữ chuỗi khóa để sao chép'); }
      return;
    }
    if ((x = el('copy'))) {
      try { if (NATIVE) NATIVE.copy(x.dataset.copy); else await navigator.clipboard.writeText(x.dataset.copy); toast('Đã sao chép ' + x.dataset.copy); } catch (err) { toast('Không sao chép được'); }
      return;
    }
    if (el('wipe') && confirm('Xóa toàn bộ danh bạ và khóa của máy này? File đã nhận sẽ không mở được nữa, muốn dùng lại phải gửi khóa mới cho quản trị viên.')) {
      prefs.unit = 0; device = null;
      try {
        await store('readwrite', function (s) { s.delete('file'); s.delete('data'); s.put(prefs, 'prefs'); return s.delete('device'); });
        device = await loadDevice();
      } catch (err) {}
      forget();
    }
  });
  function forget() { db = null; units = {}; teams = {}; people = {}; views = {}; history.replaceState({ v: 'units', d: 0 }, ''); render(); window.scrollTo(0, 0); }
  // Cuộn danh sách thì ẩn bàn phím
  document.addEventListener('touchmove', function (e) { var a = document.activeElement; if (a && a.id === 'q' && e.target !== a) a.blur(); }, { passive: true });

  /* ---------- Khởi động ---------- */
  var ios = /iPhone|iPad|iPod/.test(navigator.userAgent), installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  async function start() {
    var get = function (k) { return store('readonly', function (s) { return s.get(k); }); };
    var file, old, err;
    history.replaceState({ v: 'units', d: 0 }, '');
    try {
      var saved = await get('prefs');
      if (saved) { prefs.size = saved.size || 'm'; prefs.unit = saved.unit || 0; }
      applySize();
      device = await loadDevice();
      file = await get('file'); old = await get('data');
      // Nâng cấp từ bản đăng nhập bằng tài khoản: dữ liệu đang dùng được mã hóa lại bằng khóa của máy,
      // xóa bản lưu dạng đọc được và file kiểu cũ trong cùng một lần ghi
      if (old || file && file.version !== 2) {
        file = old ? await sealFile(old) : null;
        await store('readwrite', function (s) { if (file) s.put(file, 'file'); else s.delete('file'); s.put(prefs, 'prefs'); return s.delete('data'); });
      }
    } catch (e) { device = null; return keyErrorPage(); }
    if (file) {
      try { setData(await openFile(file)); return openFirst(); }
      catch (e) { db = null; err = 'Không mở được dữ liệu đã lưu. Hãy nhập lại file hoặc nhờ quản trị viên xuất file mới.'; }
    }
    welcome(err);
  }
  if (NATIVE) {
    // Phím Quay lại của Android: trả về true nếu ứng dụng tự xử lý, false thì thoát ra màn hình chính
    window.androidBack = function () {
      if (db && cur().d > 0) { history.back(); return true; }
      return false;
    };
    // Bàn phím mở thì ẩn thanh 3 mục, giống iPhone (bàn phím che lên thanh này)
    var fullHeight = window.innerHeight, lastWidth = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth !== lastWidth) { lastWidth = window.innerWidth; fullHeight = 0; }
      fullHeight = Math.max(fullHeight, window.innerHeight);
      document.documentElement.classList.toggle('typing', fullHeight - window.innerHeight > 150);
    });
    offlineReady = true;   // mọi file đã nằm sẵn trong APK
    start();
    return;
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    app.innerHTML = '<div class="page"><img src="icon-192.png" alt=""><h1>Chưa cài được từ địa chỉ này</h1><p>iPhone chỉ cho cài ứng dụng từ địa chỉ bắt đầu bằng https://. Hãy mở đúng địa chỉ đó bằng Safari, không dùng chế độ duyệt riêng tư.</p></div>';
    return;
  }
  navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function () {
    offlineReady = true; var r = $('#ready'); if (r) r.textContent = readyText();
    if (shown === 'settings') { remember(); settingsPage(); window.scrollTo(0, views.settings.y); }
  }).catch(function () {});
  if (ios && !installed) installPage(); else start();
})();
