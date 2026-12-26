/* Giữ nguyên từ index.php: xem bản đồ, form nhập liệu */
var localitiesData = [];
var panzoomInstance = null;

function openLightbox(imgSrc) {
    var imgEl = document.getElementById('lightboxImage');
    var panzoomElem = document.getElementById('panzoomElement');
    var modal = document.getElementById('lightboxModal');

    imgEl.src = imgSrc;
    modal.classList.add('active');

    if (panzoomInstance) {
        panzoomInstance.destroy();
        panzoomInstance = null;
    }

    panzoomInstance = Panzoom(panzoomElem, {
        maxScale: 5,
        minScale: 1,
        contain: false,
        startScale: 1,
        cursor: 'move',
        touchAction: 'none'
    });

    document.documentElement.classList.add('no-scroll');
}

function closeLightbox() {
    var modal = document.getElementById('lightboxModal');
    modal.classList.remove('active');
    document.documentElement.classList.remove('no-scroll');
    if (panzoomInstance) {
        panzoomInstance.destroy();
        panzoomInstance = null;
    }
}

function showModal() {
    var modal = document.getElementById('pureModal');
    if (!modal) return;
    modal.classList.add('active');
    modal.querySelector('.pure-modal-body').scrollTop = 0;
    document.documentElement.classList.add('no-scroll');
}

function closeModal() {
    var modal = document.getElementById('pureModal');
    if (modal) modal.classList.remove('active');
    document.documentElement.classList.remove('no-scroll');
}

// Điều khiển zoom bản đồ (gắn sự kiện 1 lần duy nhất)
document.getElementById('panzoomViewport').addEventListener('wheel', function(e) {
    if (panzoomInstance) panzoomInstance.zoomWithWheel(e);
}, { passive: false });
document.getElementById('mapZoomIn').addEventListener('click', function() { if (panzoomInstance) panzoomInstance.zoomIn(); });
document.getElementById('mapZoomOut').addEventListener('click', function() { if (panzoomInstance) panzoomInstance.zoomOut(); });
document.getElementById('mapZoomReset').addEventListener('click', function() { if (panzoomInstance) panzoomInstance.reset(); });
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && document.getElementById('lightboxModal').classList.contains('active')) closeLightbox();
});

// Nút lên đầu trang: chỉ hiện khi đang cuộn ngược lên
(function() {
    var btn = document.getElementById('backToTop'), last = window.scrollY;
    window.addEventListener('scroll', function() {
        var y = window.scrollY;
        if (Math.abs(y - last) < 6) return;
        btn.classList.toggle('show', y > 700 && y < last);
        last = y;
    }, { passive: true });
    btn.addEventListener('click', function() { window.scrollTo({ top: 0, behavior: 'smooth' }); });
})();

function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function addDeputyRow(containerId, nameFieldPrefix, phoneFieldPrefix, namePlaceholder, phonePlaceholder, nameValue, phoneValue) {
    nameValue = nameValue || '';
    phoneValue = phoneValue || '';
    namePlaceholder = namePlaceholder || 'Họ và tên phó';
    phonePlaceholder = phonePlaceholder || 'Số điện thoại';
    
    var container = document.getElementById(containerId);
    if (!container) return;
    var rowId = 'row_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    
    var div = document.createElement('div');
    div.className = 'row g-1 g-md-2 align-items-center mb-2 bg-white p-2 border rounded-3 shadow-2xs';
    div.id = rowId;
    div.innerHTML = '<div class="col-12 col-md-6">' +
            '<input type="text" name="' + nameFieldPrefix + '[]" class="form-control form-control-sm" placeholder="' + namePlaceholder + '" value="' + escapeHtml(nameValue) + '">' +
        '</div>' +
        '<div class="col-10 col-md-5">' +
            '<input ' + (phoneFieldPrefix === 'quan_so_to_val' ? 'type="text" inputmode="numeric"' : 'type="tel"') + ' name="' + phoneFieldPrefix + '[]" class="form-control form-control-sm" placeholder="' + phonePlaceholder + '" value="' + escapeHtml(phoneValue) + '">' +
        '</div>' +
        '<div class="col-2 col-md-1 text-end">' +
            '<button type="button" class="btn btn-sm btn-danger w-100 py-1" onclick="removeDeputyRow(\'' + rowId + '\')" title="Xóa">' +
                '<i class="fa-solid fa-xmark"></i>' +
            '</button>' +
        '</div>';
    container.appendChild(div);
}

function addKhuPhoApRow(nameVal, thuongTruVal, tamTruVal, tongNkVal) {
			nameVal = nameVal || '';
			thuongTruVal = thuongTruVal || '';
			tamTruVal = tamTruVal || '';
			tongNkVal = tongNkVal || '';

			var container = document.getElementById('khu_pho_ap_container');
			if (!container) return;
			var rowId = 'row_kp_' + Date.now() + '_' + Math.floor(Math.random() * 1000);

			var div = document.createElement('div');
			div.className = 'khu-pho-item bg-white p-2.5 p-md-3 border rounded-3 mb-2.5 shadow-2xs position-relative';
			div.id = rowId;
			
			div.innerHTML = `
				<!-- HÀNG TRÊN: INPUT TÊN KHU PHỐ / ẤP & NÚT XÓA -->
				<div class="d-flex align-items-center gap-2 mb-2">
					<div class="input-group input-group-sm flex-grow-1">
						<span class="input-group-text bg-light text-secondary border-end-0">
							<i class="fa-solid fa-house-chimney"></i>
						</span>
						<input type="text" name="khu_pho_ap_name[]" 
							   class="form-control form-control-sm fw-semibold text-dark border-start-0" 
							   placeholder="Nhập tên Khu phố / Ấp (Ví dụ: Khu phố 1)..." 
							   value="${escapeHtml(nameVal)}">
					</div>
					<button type="button" class="btn btn-sm btn-outline-danger px-2 py-1" 
							onclick="removeDeputyRow('${rowId}')" title="Xóa khu phố/ấp này">
						<i class="fa-solid fa-trash-can"></i>
					</button>
				</div>

				<!-- HÀNG DƯỚI: 3 INPUT SỐ LIỆU THỐNG KÊ (THƯỜNG TRÚ, TẠM TRÚ, TỔNG NK) -->
				<div class="row g-2">
					<div class="col-4">
						<div class="input-group input-group-sm kp-stat">
							<span class="input-group-text bg-success-subtle text-success-emphasis border-end-0 kp-label" style="font-size:0.75rem;">
								Thường trú
							</span>
							<input type="number" inputmode="numeric" min="0" name="so_ho_thuong_tru_val[]" 
								   class="form-control form-control-sm text-center fw-medium text-success" 
								   placeholder="Thường trú" 
								   value="${escapeHtml(thuongTruVal)}">
						</div>
					</div>
					<div class="col-4">
						<div class="input-group input-group-sm kp-stat">
							<span class="input-group-text bg-warning-subtle text-warning-emphasis border-end-0 kp-label" style="font-size:0.75rem;">
								Tạm trú
							</span>
							<input type="number" inputmode="numeric" min="0" name="so_ho_tam_tru_val[]" 
								   class="form-control form-control-sm text-center fw-medium text-warning-emphasis" 
								   placeholder="Tạm trú" 
								   value="${escapeHtml(tamTruVal)}">
						</div>
					</div>
					<div class="col-4">
						<div class="input-group input-group-sm kp-stat">
							<span class="input-group-text bg-primary-subtle text-primary-emphasis border-end-0 kp-label" style="font-size:0.75rem;">
								Tổng NK
							</span>
							<input type="number" inputmode="numeric" min="0" name="so_ho_dan_val[]" 
								   class="form-control form-control-sm text-center fw-bold text-primary" 
								   placeholder="Tổng NK" 
								   value="${escapeHtml(tongNkVal)}">
						</div>
					</div>
				</div>
			`;
			container.appendChild(div);
		}

function removeDeputyRow(rowId) {
    var row = document.getElementById(rowId);
    if (row) row.remove();
}

function clearDeputyContainers() {
    var containers = ['khu_pho_ap_container', 'pho_bi_thu_container', 'pho_chu_tich_hdnd_container', 'pho_chu_tich_container', 'pho_cong_an_container', 'to_cong_an_container'];
    for (var i = 0; i < containers.length; i++) {
        var el = document.getElementById(containers[i]);
        if (el) el.innerHTML = '';
    }
}

function openCreateModal() {
    document.getElementById('formAction').value = 'create';
    document.getElementById('formId').value = '';
    document.getElementById('modalTitle').innerHTML = '<i class="fa-solid fa-plus-circle me-2"></i>Thêm Đơn Vị Mới';
    
    var fields = ['name', 'type', 'area', 'population', 'address', 'bi_thu', 'sdt_bi_thu', 'chu_tich_hdnd', 'sdt_chu_tich_hdnd', 'chu_tich', 'sdt_chu_tich', 'truong_cong_an', 'sdt_truong_cong_an', 'map_image'];
    for (var i = 0; i < fields.length; i++) {
        var el = document.getElementById('field_' + fields[i]);
        if (el) el.value = (fields[i] === 'type') ? 'Xã' : '';
    }

    clearDeputyContainers();
    showModal();
}

function editItem(id) {
    var data = null;
    for (var i = 0; i < localitiesData.length; i++) {
        if (Number(localitiesData[i].id) === Number(id)) {
            data = localitiesData[i];
            break;
        }
    }
    if (!data) return;

    document.getElementById('formAction').value = 'update';
    document.getElementById('formId').value = data.id;
    document.getElementById('modalTitle').innerHTML = '<i class="fa-solid fa-pen-to-square me-2"></i>Chỉnh Sửa: ' + escapeHtml(data.name);

    var fields = ['name', 'type', 'area', 'population', 'address', 'bi_thu', 'sdt_bi_thu', 'chu_tich_hdnd', 'sdt_chu_tich_hdnd', 'chu_tich', 'sdt_chu_tich', 'truong_cong_an', 'sdt_truong_cong_an', 'map_image'];
    for (var i = 0; i < fields.length; i++) {
        var el = document.getElementById('field_' + fields[i]);
        if (el) el.value = data[fields[i]] || '';
    }

    clearDeputyContainers();
    
    // Populate danh sách Khu phố / Ấp
    if (data.khu_pho_ap) {
        var kpArr = data.khu_pho_ap.split(',');
        var ttArr = data.so_ho_thuong_tru ? data.so_ho_thuong_tru.split(',') : [];
        var tamtArr = data.so_ho_tam_tru ? data.so_ho_tam_tru.split(',') : [];
        var tongNkArr = data.so_ho_dan ? data.so_ho_dan.split(',') : [];

        for (var k = 0; k < kpArr.length; k++) {
            var kpName = kpArr[k] ? kpArr[k].trim() : '';
            var ttVal = ttArr[k] ? ttArr[k].trim() : '';
            var tamtVal = tamtArr[k] ? tamtArr[k].trim() : '';
            var tongNkVal = tongNkArr[k] ? tongNkArr[k].trim() : '';
            if (kpName) {
                addKhuPhoApRow(kpName, ttVal, tamtVal, tongNkVal);
            }
        }
    }

    populateDeputies('pho_bi_thu_container', 'pho_bi_thu_name', 'pho_bi_thu_phone', data.pho_bi_thu, data.sdt_pho_bi_thu);
    populateDeputies('pho_chu_tich_hdnd_container', 'pho_chu_tich_hdnd_name', 'pho_chu_tich_hdnd_phone', data.pho_chu_tich_hdnd, data.sdt_pho_chu_tich_hdnd);
    populateDeputies('pho_chu_tich_container', 'pho_chu_tich_name', 'pho_chu_tich_phone', data.pho_chu_tich, data.sdt_pho_chu_tich);
    populateDeputies('pho_cong_an_container', 'pho_cong_an_name', 'pho_cong_an_phone', data.pho_cong_an, data.sdt_pho_cong_an);
    populateDeputies('to_cong_an_container', 'to_cong_an_name', 'quan_so_to_val', data.to_cong_an, data.quan_so_to_cong_an, 'Tên Tổ công tác', 'Quân số');

    showModal();
}

function populateDeputies(containerId, namePrefix, phonePrefix, namesStr, phonesStr, namePh, phonePh) {
    if (!namesStr) return;
    var names = namesStr.split(',');
    var phones = phonesStr ? phonesStr.split(',') : [];
    for (var i = 0; i < names.length; i++) {
        var name = names[i] ? names[i].trim() : '';
        var phone = phones[i] ? phones[i].trim() : '';
        if (name) {
            addDeputyRow(containerId, namePrefix, phonePrefix, namePh, phonePh, name, phone);
        }
    }
}

