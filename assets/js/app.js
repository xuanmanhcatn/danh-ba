/* Ứng dụng offline: dữ liệu nằm trong máy, không cần máy chủ */
var PER_PAGE = 6, SEC = ['to_cong_an', 'quan_so_to_cong_an'];
var store, session = null, page = 1, selId = '', kw = '';
var $ = function (id) { return document.getElementById(id); };
var esc = escapeHtml;

/* ---------- Lưu trữ: dữ liệu chỉ nằm trong máy, không gửi đi đâu ---------- */
function emptyStore() { return { app: 'cqcx', v: 1, users: [], rows: [] }; }
function valid(d) { return !!d && d.app === 'cqcx' && d.v === 1 && Array.isArray(d.rows) && Array.isArray(d.users) && d.users.length > 0 && d.rows.every(function (r) { return r && typeof r.id === 'number' && typeof r.name === 'string' && r.sec; }); }
function loadStore() {
    var s = null; try { s = JSON.parse(localStorage.getItem('cqcx')); } catch (e) { }
    return valid(s) ? s : emptyStore();
}
function persist() {
    try { localStorage.setItem('cqcx', JSON.stringify(store)); }
    catch (e) { setTimeout(function () { dialog('Lỗi lưu dữ liệu', '<p class="mb-0">Máy không ghi được dữ liệu. Thay đổi vừa rồi sẽ mất khi đóng ứng dụng.</p>', 'Đã hiểu'); }, 0); }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { });
}
window.onNativeSaved = function (ok) { if (!ok) dialog('Lỗi lưu dữ liệu', '<p class="mb-0">Máy không ghi được dữ liệu, có thể do hết bộ nhớ. Thay đổi vừa rồi sẽ mất khi đóng ứng dụng.</p>', 'Đã hiểu'); };

/* ---------- Tiện ích ---------- */
function toast(m) { var t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, 2600); }
function fold(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase(); }
function parts(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }); }
function num(s) { return Math.round(parseFloat(s) || 0).toString().replace(/\B(?=(\d{3})+$)/g, ','); }
function dialog(title, body, okText, onOk, cancelText) {
    $('dlgBox').innerHTML = '<form><div class="dlg-title">' + esc(title) + '</div><div class="dlg-body">' + body + '</div><div class="dlg-actions">' +
        (cancelText ? '<button type="button" class="btn btn-secondary" data-x>' + esc(cancelText) + '</button>' : '') +
        (okText ? '<button type="submit" class="btn btn-primary">' + esc(okText) + '</button>' : '') + '</div></form>';
    $('dlg').classList.add('active');
    var f = $('dlgBox').firstChild, x = f.querySelector('[data-x]');
    if (x) x.onclick = closeDialog;
    f.onsubmit = function (e) { e.preventDefault(); if (!onOk || onOk(f) !== false) closeDialog(); };
    return f;
}
function closeDialog() { $('dlg').classList.remove('active'); $('dlgBox').innerHTML = ''; }

/* ---------- Đăng nhập ---------- */
function openLogin() {
    dialog('Đăng Nhập Hệ Thống',
        '<label class="form-label fw-bold small" for="lu">Tên đăng nhập</label><input id="lu" class="form-control mb-3" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" required>' +
        '<label class="form-label fw-bold small" for="lp">Mật khẩu</label><input id="lp" type="password" class="form-control" autocomplete="current-password" required><div class="text-danger small mt-2" id="le" role="alert"></div>',
        'Đăng nhập', function () {
            var name = $('lu').value.trim(), pass = $('lp').value.trim(), b = $('dlgBox').querySelector('[type=submit]');
            b.disabled = true; b.textContent = 'Đang kiểm tra...'; $('le').textContent = '';
            setTimeout(function () {
                var ok = null;
                store.users.forEach(function (u) {
                    if (ok || u.u !== name) return;
                    ok = Cx.open(Cx.pbkdf2(Cx.utf8(pass), Cx.unhex(u.salt), u.iter), u.box);
                });
                if (ok) { session = { key: Cx.unhex(ok.k), level: ok.level, name: ok.name }; closeDialog(); refresh(); }
                else { b.disabled = false; b.textContent = 'Đăng nhập'; $('le').textContent = 'Tên đăng nhập hoặc mật khẩu không chính xác!'; }
            }, 40);
            return false;
        }, 'Hủy');
}
function logout() { session = null; page = 1; refresh(); }
function isAdmin() { return !!session && session.level === 2; }

/* ---------- Dữ liệu: xuất / nhập / khôi phục ---------- */
function openData() {
    var f = dialog('Dữ liệu trong máy',
        '<p class="small text-muted">' + store.rows.length + ' đơn vị. Danh sách Tổ công tác luôn được mã hóa trong file xuất ra.</p>' +
        '<div class="d-grid gap-2"><button type="button" class="btn btn-outline-primary fw-bold" id="dx"><i class="fa-solid fa-arrow-up-from-bracket me-2"></i>Xuất file dữ liệu</button>' +
        '<button type="button" class="btn btn-outline-success fw-bold" id="dn"><i class="fa-solid fa-file-import me-2"></i>Nhập file dữ liệu</button>' +
        '<button type="button" class="btn btn-outline-danger fw-bold" id="dr"><i class="fa-solid fa-trash me-2"></i>Xóa dữ liệu trong máy</button></div>', '', null, 'Đóng');
    f.querySelector('#dx').onclick = function () {
        var t = JSON.stringify(store); closeDialog();
        var file = new File([t], 'du-lieu-cqcx.json', { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) return void navigator.share({ files: [file] }).catch(function (e) { if (e.name !== 'AbortError') toast('Không xuất được file'); });
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'application/json' })); a.download = 'du-lieu-cqcx.json'; a.click();
    };
    f.querySelector('#dn').onclick = pickFile;
    f.querySelector('#dr').onclick = function () {
        dialog('Xóa dữ liệu trong máy', '<p class="mb-0">Toàn bộ danh bạ trên máy này sẽ bị xóa. Muốn dùng lại phải nhập file dữ liệu.</p>', 'Xóa hết', function () { replaceAll(emptyStore(), 'Đã xóa dữ liệu trong máy'); }, 'Hủy');
    };
}
function pickFile() { $('importFile').value = ''; $('importFile').click(); }
function replaceAll(d, msg) { store = d; persist(); session = null; page = 1; selId = kw = ''; $('keyword').value = ''; refresh(); toast(msg); }
$('importFile').onchange = function () {
    var file = this.files[0]; if (!file) return;
    var r = new FileReader();
    r.onload = function () {
        var d = null; try { d = JSON.parse(r.result); } catch (e) { }
        if (!valid(d)) return void dialog('Không nhập được', '<p class="mb-0">File này không phải file dữ liệu của phần mềm.</p>', 'Đã hiểu');
        if (!store.rows.length) return replaceAll(d, 'Đã nhập ' + d.rows.length + ' đơn vị');
        dialog('Nhập dữ liệu', '<p class="mb-0">Thay ' + store.rows.length + ' đơn vị trong máy bằng ' + d.rows.length + ' đơn vị từ file?</p>', 'Thay thế', function () { replaceAll(d, 'Đã nhập ' + d.rows.length + ' đơn vị'); }, 'Hủy');
    };
    r.readAsText(file);
};

/* ---------- Hiển thị ---------- */
var UPD = '<span class="text-muted fst-italic fw-normal">Đang cập nhật</span>';
var CHEV = '<i class="fa-solid fa-chevron-down section-chevron" aria-hidden="true"></i>';
function phoneBtn(p, cls) { return p ? '<a href="tel:' + esc(p.replace(/[^\d+]/g, '')) + '" class="btn-phone-badge ' + (cls || '') + '"><i class="fa-solid fa-phone me-1"></i>' + esc(p) + '</a>' : ''; }
function deputies(names, phones, k, icon) {
    if (!String(names || '').trim()) return '<div class="text-muted small fst-italic py-1 px-1">Đang cập nhật</div>';
    var ph = parts(phones);
    return '<div class="deputy-container d-flex flex-column gap-1.5 mt-1.5">' + parts(names).map(function (n, i) {
        return '<div class="deputy-card-item d-flex justify-content-between align-items-center p-2 rounded-3 bg-white border border-light shadow-2xs"><div class="d-flex align-items-center gap-2 me-1 py-0.5" style="min-width:0; flex:1;"><div class="avatar-icon-sm avatar-bg-' + k + ' text-' + k + '"><i class="fa-solid ' + icon + '"></i></div><span class="leader-name text-dark fw-semibold text-break">' + esc(n) + '</span></div>' + phoneBtn(ph[i], 'ms-auto') + '</div>';
    }).join('') + '</div>';
}
function teams(r) {
    if (!session) return '<div class="mt-2 p-2 bg-white rounded-3 text-center border shadow-2xs"><small class="text-muted fst-italic"><i class="fa-solid fa-lock me-1"></i>Đăng nhập tài khoản để xem</small></div>';
    var cnt = parts(r.quan_so_to_cong_an), names = parts(r.to_cong_an).filter(Boolean);
    if (!names.length) return '';
    return '<div class="mt-2.5 pt-2 border-top border-dashed"><div class="leader-role mb-1.5 text-uppercase text-congan fw-bold d-flex align-items-center gap-1.5" style="font-size:0.75rem;"><i class="fa-solid fa-user-group text-congan"></i> Danh sách Tổ công tác</div><div class="d-flex flex-column gap-1.5">' + names.map(function (n, i) {
        return '<div class="d-flex justify-content-between align-items-center py-1.5 px-2 rounded bg-white border border-light shadow-2xs"><span class="fw-medium text-secondary text-break pe-2" style="font-size:0.83rem;"><i class="fa-solid fa-shield-cat text-congan me-1.5"></i>' + esc(n) + '</span><span class="badge badge-congan flex-shrink-0" style="font-size:0.75rem; font-weight: 600;"><i class="fa-solid fa-users me-1"></i>' + esc(cnt[i] || '0') + ' đồng chí</span></div>';
    }).join('') + '</div></div>';
}
function block(k, title, icon, role, name, phone, avatar, depRole, dn, dp, extra, col) {
    return '<div class="block-section block-' + k + col + '"><div class="section-header section-toggle text-' + k + '"><span><i class="fa-solid ' + icon + ' me-1.5"></i> ' + title + '</span>' + CHEV + '</div>' +
        '<div class="leader-card-chief"><div class="leader-role text-' + k + '">' + role + '</div><div class="d-flex justify-content-between align-items-center gap-2 mt-1"><div class="d-flex align-items-center gap-2"><div class="avatar-icon-md avatar-bg-' + k + ' text-' + k + '"><i class="fa-solid ' + avatar + '"></i></div><span class="leader-name text-break">' + (esc(name) || UPD) + '</span></div>' + phoneBtn(phone) + '</div></div>' +
        '<div class="mt-2"><div class="leader-role text-muted mb-1" style="font-size:0.72rem;">' + depRole + '</div>' + deputies(dn, dp, k, avatar) + (extra || '') + '</div></div>';
}
function kpTable(r) {
    var tt = parts(r.so_ho_thuong_tru), ta = parts(r.so_ho_tam_tru), hh = parts(r.so_ho_dan), names = parts(r.khu_pho_ap).filter(Boolean);
    if (!names.length) return '<div class="text-muted small fst-italic py-1">Đang cập nhật</div>';
    var th = function (c, w, t) { return '<th scope="col" class="bg-' + c + '-subtle text-' + c + '-emphasis px-1 py-1.5 text-nowrap" style="width: ' + w + 'px;">' + t + '</th>'; };
    var td = function (c, v) { return '<td class="fw-bold bg-' + c + '-subtle text-' + c + '-emphasis px-1 py-1.5 text-nowrap">' + num(v) + '</td>'; };
    return '<div class="table-responsive mt-2 mb-1 rounded-3 border border-light-subtle shadow-2xs"><table class="table table-bordered align-middle mb-0 text-center" style="font-size:0.78rem; table-layout: fixed; width: 100%;"><thead class="table-light fw-bold text-secondary" style="font-size:0.72rem;"><tr><th scope="col" class="text-start bg-light text-dark px-2 py-1.5">Tên Khu phố / Ấp</th>' + th('success', 72, 'Thường trú') + th('warning', 68, 'Tạm trú') + th('primary', 70, 'Tổng NK') + '</tr></thead><tbody>' + names.map(function (n, i) {
        return '<tr><td class="text-start fw-semibold text-dark px-2 py-1.5 text-break"><i class="fa-solid fa-house-chimney text-primary me-1"></i>' + esc(n) + '</td>' + td('success', tt[i]) + td('warning', ta[i]) + td('primary', hh[i]) + '</tr>';
    }).join('') + '</tbody></table></div>';
}
function card(r, col) {
    var kp = parts(r.khu_pho_ap).filter(Boolean).length, map = /^https?:\/\//i.test(String(r.map_image || '').trim());
    var pill = function (v, l) { return '<div class="col-6"><div class="info-pill"><div class="value text-truncate">' + (esc(v) || 'Chưa cập nhật') + '</div><div class="label">' + l + '</div></div></div>'; };
    return '<div class="col-12 col-lg-6"><div class="card card-locality p-3 p-md-4"><div class="d-flex justify-content-between align-items-start mb-2 gap-2"><h3 class="h5 fw-bold text-dark mb-0 text-break">' + esc(r.name) + '</h3>' +
        (isAdmin() ? '<div class="d-flex gap-1 flex-shrink-0"><button class="btn btn-sm btn-outline-primary px-2 rounded-2" type="button" onclick="editItem(' + r.id + ')" aria-label="Sửa"><i class="fa-solid fa-pen"></i></button><button class="btn btn-sm btn-outline-danger px-2 rounded-2" type="button" onclick="confirmDelete(' + r.id + ')" aria-label="Xóa"><i class="fa-solid fa-trash"></i></button></div>' : '') + '</div>' +
        '<p class="text-muted small mb-3 text-break"><i class="fa-solid fa-location-dot me-1 text-danger"></i>' + esc(r.address) + '</p><div class="row g-2 mb-2">' + pill(r.area, 'Diện tích') + pill(r.population, 'Dân số') + '</div>' +
        block('congan', 'CÔNG AN', 'fa-shield-halved', 'Trưởng Công an', r.truong_cong_an, r.sdt_truong_cong_an, 'fa-user-shield', 'Phó Trưởng Công an', r.pho_cong_an, r.sdt_pho_cong_an, teams(r), '') +
        block('dang', 'ĐẢNG UỶ', 'fa-flag', 'Bí thư Đảng ủy', r.bi_thu, r.sdt_bi_thu, 'fa-user-tie', 'Phó Bí thư Đảng ủy', r.pho_bi_thu, r.sdt_pho_bi_thu, '', col) +
        block('hdnd', 'HỘI ĐỒNG NHÂN DÂN', 'fa-building-columns', 'Chủ tịch HĐND', r.chu_tich_hdnd, r.sdt_chu_tich_hdnd, 'fa-user-check', 'Phó Chủ tịch HĐND', r.pho_chu_tich_hdnd, r.sdt_pho_chu_tich_hdnd, '', col) +
        block('ubnd', 'UỶ BAN NHÂN DÂN', 'fa-landmark', 'Chủ tịch UBND', r.chu_tich, r.sdt_chu_tich, 'fa-user-gear', 'Phó Chủ tịch UBND', r.pho_chu_tich, r.sdt_pho_chu_tich, '', col) +
        '<div class="mt-3 pt-2 border-top' + col + '"><div class="section-toggle d-flex justify-content-between align-items-center mb-1"><span class="fw-bold text-secondary" style="font-size:0.82rem;"><i class="fa-solid fa-map-location-dot me-1"></i> KHU PHỐ / ẤP</span><span class="badge bg-secondary-subtle text-secondary rounded-pill" style="font-size:0.75rem;">Tổng số: ' + kp + '</span>' + CHEV + '</div>' + kpTable(r) + '</div>' +
        '<div class="mt-2 pt-2 border-top"><div class="fw-bold text-dark mb-1" style="font-size:0.82rem;"><i class="fa-solid fa-map me-1"></i> BẢN ĐỒ ĐỊA GIỚI HÀNH CHÍNH</div>' +
        (map ? '<div class="map-wrapper mt-1"><img src="map-default.svg" data-map="' + esc(r.map_image.trim()) + '" alt="Bản đồ ' + esc(r.name) + '" class="map-img-preview"><div class="map-badge-zoom" hidden><i class="fa-solid fa-expand me-1"></i> Chạm để phóng to & Zoom</div></div>' : '<div class="text-muted small fst-italic py-1">Chưa có bản đồ</div>') + '</div></div></div>';
}
function refresh() {
    localitiesData = store.rows.map(function (r) {
        var o = Object.assign({}, r), s = session ? Cx.open(session.key, r.sec) : null;
        delete o.sec; SEC.forEach(function (k) { o[k] = s ? s[k] : ''; }); return o;
    });
    $('authWidget').innerHTML = session
        ? '<button type="button" class="btn btn-sm btn-outline-light px-3 rounded-pill" onclick="openData()"><i class="fa-solid fa-database me-1"></i> Dữ liệu</button><button type="button" class="btn btn-sm btn-outline-light px-3 rounded-pill" onclick="logout()"><i class="fa-solid fa-right-from-bracket me-1"></i> Đăng xuất</button>'
        : !store.users.length ? '' : '<button type="button" class="btn btn-sm btn-warning fw-bold px-3 rounded-pill" onclick="openLogin()"><i class="fa-solid fa-right-to-bracket me-1"></i> Đăng nhập</button>';
    notice(); $('searchBox').hidden = !store.users.length;
    $('addWrap').hidden = !isAdmin();
    var vi = function (a, b) { return a.name.localeCompare(b.name, 'vi'); };
    $('localitySelect').innerHTML = '<option value="">-- Chọn Xã / Phường --</option>' + localitiesData.slice().sort(vi).map(function (r) { return '<option value="' + r.id + '"' + (String(r.id) === selId ? ' selected' : '') + '>' + esc(r.name) + '</option>'; }).join('');
    render();
}
var FIND = ['bi_thu', 'pho_bi_thu', 'chu_tich_hdnd', 'pho_chu_tich_hdnd', 'chu_tich', 'pho_chu_tich', 'truong_cong_an', 'pho_cong_an', 'to_cong_an', 'khu_pho_ap'];
function render() {
    if (!store.users.length) { $('list').innerHTML = $('pager').innerHTML = ''; return; }
    var q = fold(kw), rows = localitiesData.filter(function (r) {
        return (!selId || String(r.id) === selId) && (!q || FIND.some(function (k) { return fold(r[k]).indexOf(q) >= 0; }));
    }).sort(function (a, b) { return b.id - a.id; });
    var pages = Math.ceil(rows.length / PER_PAGE); page = Math.max(1, Math.min(page, pages || 1));
    var show = rows.slice((page - 1) * PER_PAGE, page * PER_PAGE), col = !q && !selId && show.length > 1 ? ' is-collapsed' : '';
    $('list').innerHTML = show.length ? show.map(function (r) { return card(r, col); }).join('') : '<div class="col-12 text-center py-5 bg-white rounded-4 shadow-sm"><i class="fa-solid fa-inbox fs-1 text-muted mb-2"></i><p class="text-muted mb-0">Không tìm thấy dữ liệu đơn vị hành chính nào phù hợp.</p></div>';
    var li = function (p, t, off, on, l) { return '<li class="page-item' + (off ? ' disabled' : '') + (on ? ' active' : '') + '"><button type="button" class="page-link shadow-2xs" data-p="' + p + '" aria-label="' + l + '"' + (off ? ' disabled' : '') + '>' + t + '</button></li>'; }, h = '';
    if (pages > 1) {
        h = li(page - 1, '&laquo;', page <= 1, false, 'Trang trước');
        for (var i = Math.max(1, page - 1); i <= Math.min(pages, page + 1); i++) h += li(i, i, false, i === page, 'Trang ' + i);
        h += li(page + 1, '&raquo;', page >= pages, false, 'Trang tiếp');
    }
    $('pager').innerHTML = h;
    syncHeads(); watchMaps();
}

/* ---------- Bản đồ: có mạng dùng URL, không có mạng giữ ảnh mặc định, có mạng lại thì tự tải ---------- */
function loadMap(img) {
    if (img.dataset.state) return;
    img.dataset.state = 'loading';
    var t = new Image();
    t.onload = function () { img.src = img.dataset.map; img.dataset.state = 'ok'; img.nextElementSibling.hidden = false; };
    t.onerror = function () { delete img.dataset.state; };
    t.src = img.dataset.map;
}
var seen = new IntersectionObserver(function (es) { es.forEach(function (e) { e.target.dataset.near = e.isIntersecting ? '1' : ''; if (e.isIntersecting) loadMap(e.target); }); }, { rootMargin: '400px' });
function watchMaps() { seen.disconnect(); document.querySelectorAll('img[data-map]').forEach(function (i) { seen.observe(i); }); }
function retryMaps() { document.querySelectorAll('img[data-near="1"]').forEach(loadMap); }
window.addEventListener('online', retryMaps);
document.addEventListener('visibilitychange', function () { if (!document.hidden) retryMaps(); });

/* ---------- Sự kiện ---------- */
var mq = window.matchMedia('(max-width: 767.98px)');
function syncHeads() { document.querySelectorAll('.section-toggle').forEach(function (h) { if (mq.matches) { h.setAttribute('role', 'button'); h.setAttribute('aria-expanded', String(!h.parentNode.classList.contains('is-collapsed'))); } else { h.removeAttribute('role'); h.removeAttribute('aria-expanded'); } }); }
mq.addEventListener('change', syncHeads);
$('list').addEventListener('click', function (e) {
    var h = e.target.closest('.section-toggle'), m = e.target.closest('.map-wrapper');
    if (h && mq.matches) h.setAttribute('aria-expanded', String(!h.parentNode.classList.toggle('is-collapsed')));
    if (m) { var i = m.querySelector('img'); if (i.dataset.state === 'ok') openLightbox(i.dataset.map); else { loadMap(i); toast('Cần có Internet để xem bản đồ'); } }
});
$('pager').addEventListener('click', function (e) { var b = e.target.closest('[data-p]'); if (b) { page = +b.dataset.p; render(); $('list').scrollIntoView(); } });
$('searchForm').onsubmit = function (e) { e.preventDefault(); kw = $('keyword').value.trim(); selId = $('localitySelect').value; page = 1; $('keyword').blur(); render(); };
$('localitySelect').onchange = function () { selId = this.value; kw = $('keyword').value.trim(); page = 1; render(); };
$('btnReset').onclick = function () { kw = selId = ''; $('keyword').value = ''; page = 1; refresh(); };

/* ---------- Thêm / sửa / xóa ---------- */
$('editForm').onsubmit = function (e) {
    e.preventDefault(); if (!isAdmin()) return;
    var fd = new FormData(this), d = {}, s = {};
    ['name', 'type', 'area', 'population', 'address', 'bi_thu', 'sdt_bi_thu', 'chu_tich_hdnd', 'sdt_chu_tich_hdnd', 'chu_tich', 'sdt_chu_tich', 'truong_cong_an', 'sdt_truong_cong_an', 'map_image'].forEach(function (k) { d[k] = String(fd.get(k) || '').trim(); });
    if (!d.name) return toast('Chưa nhập tên Xã / Phường');
    function pair(o, nf, pf, a, b) {
        var p = fd.getAll(pf + '[]'), n = [], v = [];
        fd.getAll(nf + '[]').forEach(function (x, i) { if (x.trim()) { n.push(x.trim()); v.push(String(p[i] || '').trim()); } });
        o[a] = n.join(', '); o[b] = v.join(', ');
    }
    ['pho_bi_thu', 'pho_chu_tich_hdnd', 'pho_chu_tich', 'pho_cong_an'].forEach(function (k) { pair(d, k + '_name', k + '_phone', k, 'sdt_' + k); });
    pair(s, 'to_cong_an_name', 'quan_so_to_val', 'to_cong_an', 'quan_so_to_cong_an');
    var kp = fd.getAll('khu_pho_ap_name[]'), on = kp.map(function (x) { return !!x.trim(); });
    d.khu_pho_ap = kp.map(function (x) { return x.trim(); }).filter(Boolean).join(', ');
    ['so_ho_thuong_tru', 'so_ho_tam_tru', 'so_ho_dan'].forEach(function (k) { d[k] = fd.getAll(k + '_val[]').filter(function (_, i) { return on[i]; }).map(function (x) { return parseInt(x, 10) || 0; }).join(', '); });
    d.sec = Cx.seal(session.key, s);
    var id = +$('formId').value;
    if ($('formAction').value === 'update') { d.id = id; store.rows = store.rows.map(function (r) { return r.id === id ? d : r; }); }
    else { d.id = store.rows.reduce(function (m, r) { return Math.max(m, r.id); }, 0) + 1; store.rows.push(d); }
    persist(); closeModal(); refresh(); toast('Đã lưu ' + d.name);
};
function confirmDelete(id) {
    var r = localitiesData.filter(function (x) { return x.id === id; })[0]; if (!r || !isAdmin()) return;
    dialog('Xóa đơn vị', '<p class="mb-0">Bạn có chắc chắn muốn xóa đơn vị "' + esc(r.name) + '" khỏi máy này không?</p>', 'Xóa', function () {
        store.rows = store.rows.filter(function (x) { return x.id !== id; }); if (String(id) === selId) selId = ''; persist(); refresh(); toast('Đã xóa ' + r.name);
    }, 'Hủy');
}

/* ---------- Cài đặt & chạy offline ---------- */
var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
var installed = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
var offlineReady = false, offlineErr = false;
function box(title, body) { return '<div class="search-container"><h2 class="h5 fw-bold mb-3">' + title + '</h2>' + body + '</div>'; }
function notice() {
    var h = '';
    if (isIOS && !installed) h = box('Cài vào Màn hình chính', '<ol class="ps-3 mb-0"><li class="mb-2">Mở trang này bằng <b>Safari</b>.</li><li class="mb-2">Bấm nút <b>Chia sẻ</b> <i class="fa-solid fa-arrow-up-from-bracket text-primary"></i> (có thể nằm trong nút ba chấm).</li><li class="mb-2">Chọn <b>Thêm vào MH chính</b>, rồi bấm <b>Thêm</b>.</li><li>Mở <b>Danh Bạ Xã</b> từ Màn hình chính và nhập dữ liệu tại đó.</li></ol>');
    else if (!store.users.length) h = box('Chưa có dữ liệu', '<p class="text-muted">Lưu file <b>du-lieu-cqcx.json</b> vào ứng dụng Tệp, rồi bấm nút dưới đây để chọn. Dữ liệu chỉ nằm trong máy này.</p><button type="button" class="btn btn-primary w-100 fw-bold rounded-3" onclick="pickFile()"><i class="fa-solid fa-file-import me-2"></i>Nhập file dữ liệu</button>' +
        '<p class="small mt-3 mb-0 ' + (offlineErr ? 'text-danger' : 'text-muted') + '" id="offState">' + (offlineReady ? '<i class="fa-solid fa-circle-check text-success me-1"></i>Đã sẵn sàng chạy không cần mạng' : offlineErr ? 'Chưa tải xong bản offline. Hãy kiểm tra mạng rồi mở lại ứng dụng.' : 'Đang tải bản offline, vui lòng giữ mạng...') + '</p>');
    $('notice').innerHTML = h;
}
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
        .then(function () { offlineReady = true; notice(); }, function () { offlineErr = !navigator.serviceWorker.controller; notice(); });
} else offlineErr = true;

store = loadStore();
refresh();
