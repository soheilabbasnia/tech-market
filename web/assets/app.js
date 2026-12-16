import {
  apiRequest,
  clearSession,
  fetchReceiptBlobUrl,
  getAdminUser,
  getApiBase,
  getToken,
  setApiBase,
  setSession,
} from './api.js';
import {
  attachThousandSeparator,
  formatCommaNumber,
  formatPersianDate,
  formatPersianNumber,
  formatToman,
  parseFormattedNumber,
  toPersianDigits,
} from './persian.js';

const SECTION_TITLES = {
  orders: 'سفارش‌ها',
  catalog: 'سرویس‌ها و پلن‌ها',
  inventory: 'انبار کانفیگ و گیفت',
  settings: 'تنظیمات بات و کارت',
  audit: 'گزارش عملیات',
};

const ORDER_STATUS_LABELS = {
  pending_receipt: { label: 'در انتظار رسید', cls: 'badge-warning' },
  pending_approval: { label: 'در انتظار تایید', cls: 'badge-info' },
  approved: { label: 'تاییدشده', cls: 'badge-success' },
  rejected: { label: 'ردشده', cls: 'badge-danger' },
};

let activeSection = 'orders';
let currentReceiptObjectUrl = null;
let cachedCategories = [];
let cachedServiceTypes = [];
let cachedPlans = [];
let editingCategoryId = null;
let editingServiceTypeId = null;
let editingPlanId = null;

// DOM Elements
const setupScreen = document.getElementById('setup-screen');
const setupApiBaseInput = document.getElementById('setup-api-base');
const setupRecheckBtn = document.getElementById('setup-recheck-btn');
const setupInitBtn = document.getElementById('setup-init-btn');
const setupResult = document.getElementById('setup-result');
const setupCredsList = document.getElementById('setup-creds-list');
const setupToLoginBtn = document.getElementById('setup-to-login-btn');
const loginScreen = document.getElementById('login-screen');
const loginCheckApiBtn = document.getElementById('login-check-api-btn');
const firstLoginScreen = document.getElementById('first-login-screen');
const firstLoginForm = document.getElementById('first-login-form');
const flSkipBtn = document.getElementById('fl-skip-btn');
const appShell = document.getElementById('app-shell');
const loginForm = document.getElementById('login-form');
const apiBaseInput = document.getElementById('login-api-base');
const sidebar = document.getElementById('admin-sidebar');
const backdrop = document.getElementById('drawer-backdrop');
const hamburgerBtn = document.getElementById('hamburger-btn');
const closeDrawerBtn = document.getElementById('close-drawer-btn');
const logoutBtn = document.getElementById('logout-btn');
const adminUsernameEl = document.getElementById('admin-username');
const pageTitleEl = document.getElementById('page-title');
const toastEl = document.getElementById('toast');
const receiptModal = document.getElementById('receipt-modal');
const receiptModalBody = document.getElementById('receipt-modal-body');
const closeModalBtn = document.getElementById('close-modal-btn');

function showToast(message, isError = false) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', isError);
  toastEl.classList.remove('hidden');
  setTimeout(() => toastEl.classList.add('hidden'), 3500);
}

function setDrawerOpen(open) {
  if (!sidebar || !backdrop || !hamburgerBtn) return;
  sidebar.classList.toggle('is-open', open);
  backdrop.classList.toggle('is-open', open);
  hamburgerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  if (text !== '') node.textContent = text;
  return node;
}

function handleUnauthorized() {
  appShell?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
  showToast('نشست شما منقضی شده است. دوباره وارد شوید.', true);
}

async function api(path, options = {}) {
  return apiRequest(path, options, handleUnauthorized);
}

// Navigation
function switchSection(section) {
  activeSection = section;
  if (pageTitleEl) pageTitleEl.textContent = SECTION_TITLES[section] || 'پنل مدیریت';

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.section === section);
  });

  document.querySelectorAll('.section-view').forEach((view) => {
    view.classList.toggle('hidden', view.id !== `section-${section}`);
  });

  setDrawerOpen(false);
  loadActiveSection();
}

async function loadActiveSection() {
  try {
    if (activeSection === 'orders') await loadOrders();
    else if (activeSection === 'catalog') await loadCatalog();
    else if (activeSection === 'inventory') await loadInventorySection();
    else if (activeSection === 'settings') await loadBotSettings();
    else if (activeSection === 'audit') await loadAuditLogs();
  } catch (err) {
    showToast(err.message || 'خطا در بارگذاری اطلاعات', true);
  }
}

function makeRowCheckbox(cls, id) {
  const td = el('td');
  const cb = el('input', { type: 'checkbox', class: cls, value: String(id) });
  td.appendChild(cb);
  return td;
}

function getCheckedIds(cls) {
  return Array.from(document.querySelectorAll(`.${cls}:checked`))
    .map((cb) => Number(cb.value))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function bindSelectAll(masterId, itemCls) {
  const master = document.getElementById(masterId);
  if (!master) return;
  master.addEventListener('change', () => {
    document.querySelectorAll(`.${itemCls}`).forEach((cb) => {
      cb.checked = master.checked;
    });
  });
}

function resetMasterCheckbox(masterId) {
  const master = document.getElementById(masterId);
  if (master) master.checked = false;
}

// 1. Orders
async function loadOrders() {
  resetMasterCheckbox('orders-check-all');
  const status = document.getElementById('orders-status-filter')?.value || '';
  const query = status ? `?status=${encodeURIComponent(status)}&limit=50` : '?limit=50';
  const data = await api(`/api/admin/orders${query}`);

  if (data.kpis) {
    const usersEl = document.getElementById('orders-kpi-users');
    const approvedEl = document.getElementById('orders-kpi-approved');
    const salesEl = document.getElementById('orders-kpi-sales');
    if (usersEl) usersEl.textContent = formatPersianNumber(data.kpis.total_users ?? 0);
    if (approvedEl) approvedEl.textContent = formatPersianNumber(data.kpis.approved_orders ?? 0);
    if (salesEl) salesEl.textContent = formatToman(data.kpis.total_sales_toman ?? 0);
  }

  const tbody = document.getElementById('orders-tbody');
  if (!tbody) return;
  tbody.replaceChildren();

  for (const order of data.orders || []) {
    const tr = el('tr');
    tr.appendChild(makeRowCheckbox('order-row-cb', order.id));
    tr.appendChild(el('td', { class: 'mono' }, order.order_code));
    tr.appendChild(
      el(
        'td',
        {},
        `${order.user_full_name || 'نامشخص'}${order.user_username ? ` (@${order.user_username})` : ''}`
      )
    );
    tr.appendChild(el('td', {}, order.plan_title));
    tr.appendChild(el('td', {}, formatToman(order.amount_toman)));

    const statusTd = el('td');
    const st = ORDER_STATUS_LABELS[order.status] || { label: order.status, cls: 'badge-info' };
    statusTd.appendChild(el('span', { class: `badge ${st.cls}` }, st.label));
    tr.appendChild(statusTd);

    tr.appendChild(el('td', {}, formatPersianDate(order.created_at)));

    const actionTd = el('td', { style: 'display:flex;gap:0.35rem;align-items:center;' });
    if (order.receipt_file_id) {
      const btn = el('button', { type: 'button', class: 'btn btn-sm' }, 'مشاهده رسید');
      btn.addEventListener('click', () => openReceiptModal(order));
      actionTd.appendChild(btn);
    } else {
      actionTd.appendChild(el('span', { style: 'color: var(--text-muted);' }, 'بدون رسید'));
    }
    if (order.status !== 'approved') {
      const delBtn = el('button', { type: 'button', class: 'btn btn-sm btn-danger' }, 'حذف');
      delBtn.addEventListener('click', async () => {
        if (!confirm(`آیا از حذف سفارش ${order.order_code} مطمئن هستید؟`)) return;
        try {
          await api(`/api/admin/orders/${order.id}`, { method: 'DELETE' });
          showToast('سفارش حذف شد.');
          await loadOrders();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actionTd.appendChild(delBtn);
    }
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  }

  if ((data.orders || []).length === 0) {
    const tr = el('tr');
    const td = el('td', { colspan: '8', style: 'text-align:center;color:var(--text-muted);' }, 'سفارشی یافت نشد.');
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function closeReceiptModal() {
  if (currentReceiptObjectUrl) {
    URL.revokeObjectURL(currentReceiptObjectUrl);
    currentReceiptObjectUrl = null;
  }
  receiptModalBody?.replaceChildren();
  receiptModal?.classList.add('hidden');
}

async function openReceiptModal(order) {
  if (!receiptModal || !receiptModalBody) return;
  if (currentReceiptObjectUrl) {
    URL.revokeObjectURL(currentReceiptObjectUrl);
    currentReceiptObjectUrl = null;
  }

  receiptModalBody.replaceChildren(el('p', {}, `در حال دریافت رسید سفارش ${order.order_code}...`));
  receiptModal.classList.remove('hidden');

  try {
    currentReceiptObjectUrl = await fetchReceiptBlobUrl(order.id, handleUnauthorized);
    const info = el('div', { style: 'font-size:0.85rem;color:var(--text-secondary);' });
    info.textContent = `کد سفارش: ${order.order_code} | مبلغ: ${formatToman(order.amount_toman)} | کاربر: ${order.user_full_name || order.user_telegram_id}`;
    const img = el('img', { src: currentReceiptObjectUrl, alt: `رسید ${order.order_code}`, class: 'receipt-img' });
    receiptModalBody.replaceChildren(info, img);
  } catch (err) {
    receiptModalBody.replaceChildren(el('p', { style: 'color:var(--status-danger);' }, err.message));
  }
}

function populateGiftSelect(excludePlanId = null) {
  const giftSelect = document.getElementById('plan-gift-id');
  if (!giftSelect) return;
  giftSelect.replaceChildren(el('option', { value: '' }, 'بدون هدیه'));
  for (const p of cachedPlans) {
    if (p.delivery_type === 'auto_stock' && p.id !== excludePlanId) {
      giftSelect.appendChild(el('option', { value: String(p.id) }, `${p.title} (#${toPersianDigits(p.id)})`));
    }
  }
}

function resetCategoryForm() {
  editingCategoryId = null;
  document.getElementById('category-form')?.reset();
  document.getElementById('cat-sort').value = '0';
  document.getElementById('cat-is-active').value = '1';
  document.getElementById('cat-form-title').textContent = 'افزودن دسته‌بندی';
  document.getElementById('cat-submit-btn').textContent = 'ثبت دسته‌بندی';
  document.getElementById('cat-cancel-btn')?.classList.add('hidden');
}

function startEditCategory(cat) {
  editingCategoryId = cat.id;
  document.getElementById('cat-title').value = cat.title || '';
  document.getElementById('cat-emoji').value = cat.emoji || '';
  document.getElementById('cat-sort').value = String(cat.sort_order ?? 0);
  document.getElementById('cat-is-active').value = String(cat.is_active ? 1 : 0);
  document.getElementById('cat-form-title').textContent = `ویرایش دسته‌بندی (#${toPersianDigits(cat.id)})`;
  document.getElementById('cat-submit-btn').textContent = 'ذخیره تغییرات';
  document.getElementById('cat-cancel-btn')?.classList.remove('hidden');
  document.getElementById('category-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetServiceTypeForm() {
  editingServiceTypeId = null;
  document.getElementById('service-type-form')?.reset();
  document.getElementById('st-sort').value = '0';
  document.getElementById('st-is-active').value = '1';
  document.getElementById('st-form-title').textContent = 'افزودن نوع سرویس (سطح ۲)';
  document.getElementById('st-submit-btn').textContent = 'ثبت نوع سرویس';
  document.getElementById('st-cancel-btn')?.classList.add('hidden');
}

function startEditServiceType(st) {
  editingServiceTypeId = st.id;
  document.getElementById('st-category-id').value = String(st.category_id);
  document.getElementById('st-title').value = st.title || '';
  document.getElementById('st-emoji').value = st.emoji || '';
  document.getElementById('st-sort').value = String(st.sort_order ?? 0);
  document.getElementById('st-is-active').value = String(st.is_active ? 1 : 0);
  document.getElementById('st-form-title').textContent = `ویرایش نوع سرویس (#${toPersianDigits(st.id)})`;
  document.getElementById('st-submit-btn').textContent = 'ذخیره تغییرات';
  document.getElementById('st-cancel-btn')?.classList.remove('hidden');
  document.getElementById('service-type-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetPlanForm() {
  editingPlanId = null;
  document.getElementById('plan-form')?.reset();
  document.getElementById('plan-stock-limit').value = '-1';
  document.getElementById('plan-sort').value = '0';
  document.getElementById('plan-is-active').value = '1';
  document.getElementById('plan-form-title').textContent = 'افزودن پلن (سطح ۳)';
  document.getElementById('plan-submit-btn').textContent = 'ثبت پلن';
  document.getElementById('plan-cancel-btn')?.classList.add('hidden');
  populateGiftSelect(null);
}

function startEditPlan(plan) {
  editingPlanId = plan.id;
  populateGiftSelect(plan.id);
  if (plan.service_type_id) {
    document.getElementById('plan-service-type-id').value = String(plan.service_type_id);
  }
  document.getElementById('plan-title').value = plan.title || '';
  document.getElementById('plan-price').value = formatCommaNumber(plan.price_toman ?? 0);
  document.getElementById('plan-delivery').value = plan.delivery_type || 'auto_stock';
  document.getElementById('plan-gift-id').value = plan.gift_plan_id ? String(plan.gift_plan_id) : '';
  document.getElementById('plan-stock-limit').value = String(plan.stock_limit ?? -1);
  document.getElementById('plan-sort').value = String(plan.sort_order ?? 0);
  document.getElementById('plan-is-active').value = String(plan.is_active ? 1 : 0);
  document.getElementById('plan-desc').value = plan.description || '';
  document.getElementById('plan-form-title').textContent = `ویرایش پلن (#${toPersianDigits(plan.id)})`;
  document.getElementById('plan-submit-btn').textContent = 'ذخیره تغییرات';
  document.getElementById('plan-cancel-btn')?.classList.remove('hidden');
  document.getElementById('plan-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// 2. Categories, Service Types & Plans
async function loadCatalog() {
  const [catData, stData, planData] = await Promise.all([
    api('/api/admin/categories'),
    api('/api/admin/service-types'),
    api('/api/admin/plans'),
  ]);
  cachedCategories = catData.categories || [];
  cachedServiceTypes = stData.service_types || [];
  cachedPlans = planData.plans || [];

  // Populate category select in Service Type form
  const stCatSelect = document.getElementById('st-category-id');
  if (stCatSelect) {
    stCatSelect.replaceChildren();
    for (const c of cachedCategories) {
      stCatSelect.appendChild(el('option', { value: String(c.id) }, `${c.emoji || ''} ${c.title}`));
    }
  }

  // Populate service_type_id select in Plan form
  const planStSelect = document.getElementById('plan-service-type-id');
  if (planStSelect) {
    planStSelect.replaceChildren();
    for (const st of cachedServiceTypes) {
      planStSelect.appendChild(
        el('option', { value: String(st.id) }, `${st.category_title} ← ${st.emoji || ''} ${st.title}`)
      );
    }
  }

  // Populate gift_plan_id select
  populateGiftSelect(editingPlanId);

  // Render Categories table
  resetMasterCheckbox('cat-check-all');
  const catBody = document.getElementById('categories-tbody');
  if (catBody) {
    catBody.replaceChildren();
    for (const c of cachedCategories) {
      const tr = el('tr');
      tr.appendChild(makeRowCheckbox('cat-row-cb', c.id));
      tr.appendChild(el('td', {}, `${c.emoji || '📦'} ${c.title}`));
      tr.appendChild(el('td', {}, toPersianDigits(c.sort_order)));
      const stTd = el('td');
      stTd.appendChild(
        el('span', { class: `badge ${c.is_active ? 'badge-success' : 'badge-danger'}` }, c.is_active ? 'فعال' : 'غیرفعال')
      );
      tr.appendChild(stTd);

      const actTd = el('td', { style: 'display:flex;gap:0.35rem;' });
      const editBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'ویرایش');
      editBtn.addEventListener('click', () => startEditCategory(c));
      const toggleBtn = el('button', { type: 'button', class: 'btn btn-sm' }, c.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی');
      toggleBtn.addEventListener('click', async () => {
        await api(`/api/admin/categories/${c.id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: c.is_active ? 0 : 1 }),
        });
        showToast('وضعیت دسته‌بندی به‌روزرسانی شد.');
        await loadCatalog();
      });
      const delBtn = el('button', { type: 'button', class: 'btn btn-sm btn-danger' }, 'حذف');
      delBtn.addEventListener('click', async () => {
        if (!confirm(`آیا از حذف دسته‌بندی «${c.title}» مطمئن هستید؟`)) return;
        try {
          await api(`/api/admin/categories/${c.id}`, { method: 'DELETE' });
          showToast('دسته‌بندی حذف شد.');
          if (editingCategoryId === c.id) resetCategoryForm();
          await loadCatalog();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actTd.appendChild(editBtn);
      actTd.appendChild(toggleBtn);
      actTd.appendChild(delBtn);
      tr.appendChild(actTd);
      catBody.appendChild(tr);
    }
  }

  // Render Service Types table
  resetMasterCheckbox('st-check-all');
  const stBody = document.getElementById('service-types-tbody');
  if (stBody) {
    stBody.replaceChildren();
    for (const st of cachedServiceTypes) {
      const tr = el('tr');
      tr.appendChild(makeRowCheckbox('st-row-cb', st.id));
      tr.appendChild(el('td', {}, `${st.emoji || '🔹'} ${st.title}`));
      tr.appendChild(el('td', {}, st.category_title));
      tr.appendChild(el('td', {}, toPersianDigits(st.sort_order)));
      const stTd = el('td');
      stTd.appendChild(
        el('span', { class: `badge ${st.is_active ? 'badge-success' : 'badge-danger'}` }, st.is_active ? 'فعال' : 'غیرفعال')
      );
      tr.appendChild(stTd);

      const actTd = el('td', { style: 'display:flex;gap:0.35rem;' });
      const editBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'ویرایش');
      editBtn.addEventListener('click', () => startEditServiceType(st));
      const toggleBtn = el('button', { type: 'button', class: 'btn btn-sm' }, st.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی');
      toggleBtn.addEventListener('click', async () => {
        await api(`/api/admin/service-types/${st.id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: st.is_active ? 0 : 1 }),
        });
        showToast('وضعیت نوع سرویس به‌روزرسانی شد.');
        await loadCatalog();
      });
      const delBtn = el('button', { type: 'button', class: 'btn btn-sm btn-danger' }, 'حذف');
      delBtn.addEventListener('click', async () => {
        if (!confirm(`آیا از حذف نوع سرویس «${st.title}» مطمئن هستید؟`)) return;
        try {
          await api(`/api/admin/service-types/${st.id}`, { method: 'DELETE' });
          showToast('نوع سرویس حذف شد.');
          if (editingServiceTypeId === st.id) resetServiceTypeForm();
          await loadCatalog();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actTd.appendChild(editBtn);
      actTd.appendChild(toggleBtn);
      actTd.appendChild(delBtn);
      tr.appendChild(actTd);
      stBody.appendChild(tr);
    }
  }

  // Render Plans table
  resetMasterCheckbox('plan-check-all');
  const planBody = document.getElementById('plans-tbody');
  if (planBody) {
    planBody.replaceChildren();
    for (const p of cachedPlans) {
      const tr = el('tr');
      tr.appendChild(makeRowCheckbox('plan-row-cb', p.id));
      tr.appendChild(el('td', {}, p.title));
      tr.appendChild(
        el('td', {}, p.service_type_title ? `${p.category_title} / ${p.service_type_title}` : p.category_title)
      );
      tr.appendChild(el('td', {}, formatToman(p.price_toman)));
      tr.appendChild(el('td', {}, p.delivery_type === 'auto_stock' ? 'تحویل آنی' : 'دستی'));
      tr.appendChild(
        el('td', {}, p.delivery_type === 'auto_stock' ? formatPersianNumber(p.available_stock) : '—')
      );
      tr.appendChild(el('td', {}, p.gift_plan_id ? `#${toPersianDigits(p.gift_plan_id)}` : '—'));

      const stTd = el('td');
      stTd.appendChild(
        el('span', { class: `badge ${p.is_active ? 'badge-success' : 'badge-danger'}` }, p.is_active ? 'فعال' : 'غیرفعال')
      );
      tr.appendChild(stTd);

      const actTd = el('td', { style: 'display:flex;gap:0.35rem;' });
      const editBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'ویرایش');
      editBtn.addEventListener('click', () => startEditPlan(p));
      const toggleBtn = el('button', { type: 'button', class: 'btn btn-sm' }, p.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی');
      toggleBtn.addEventListener('click', async () => {
        await api(`/api/admin/plans/${p.id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: p.is_active ? 0 : 1 }),
        });
        showToast('وضعیت پلن به‌روزرسانی شد.');
        await loadCatalog();
      });
      const delBtn = el('button', { type: 'button', class: 'btn btn-sm btn-danger' }, 'حذف');
      delBtn.addEventListener('click', async () => {
        if (!confirm(`آیا از حذف پلن «${p.title}» مطمئن هستید؟`)) return;
        try {
          await api(`/api/admin/plans/${p.id}`, { method: 'DELETE' });
          showToast('پلن حذف شد.');
          if (editingPlanId === p.id) resetPlanForm();
          await loadCatalog();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actTd.appendChild(editBtn);
      actTd.appendChild(toggleBtn);
      actTd.appendChild(delBtn);
      tr.appendChild(actTd);
      planBody.appendChild(tr);
    }
  }
}

// 3. Inventory
async function loadInventorySection() {
  const planData = await api('/api/admin/plans');
  const autoPlans = (planData.plans || []).filter((p) => p.delivery_type === 'auto_stock');
  const select = document.getElementById('inventory-plan-select');
  if (!select) return;

  const prevValue = select.value;
  select.replaceChildren();
  for (const p of autoPlans) {
    select.appendChild(el('option', { value: String(p.id) }, `${p.title} (موجود: ${formatPersianNumber(p.available_stock)})`));
  }
  if (prevValue && autoPlans.some((p) => String(p.id) === prevValue)) {
    select.value = prevValue;
  }

  await loadInventoryItems();
}

async function loadInventoryItems() {
  const planId = document.getElementById('inventory-plan-select')?.value;
  const tbody = document.getElementById('inventory-tbody');
  if (!planId || !tbody) {
    if (tbody) tbody.replaceChildren();
    return;
  }

  const data = await api(`/api/admin/inventory?plan_id=${encodeURIComponent(planId)}&limit=100`);
  document.getElementById('inv-available').textContent = formatPersianNumber(data.summary?.available ?? 0);
  document.getElementById('inv-sold').textContent = formatPersianNumber(data.summary?.sold ?? 0);
  document.getElementById('inv-total').textContent = formatPersianNumber(data.summary?.total ?? 0);

  resetMasterCheckbox('inv-check-all');
  tbody.replaceChildren();
  for (const item of data.items || []) {
    const tr = el('tr');
    tr.appendChild(makeRowCheckbox('inv-row-cb', item.id));
    tr.appendChild(el('td', { class: 'mono' }, item.content.length > 48 ? `${item.content.slice(0, 48)}...` : item.content));
    const stTd = el('td');
    stTd.appendChild(
      el('span', { class: `badge ${item.status === 'available' ? 'badge-success' : 'badge-warning'}` }, item.status === 'available' ? 'موجود' : 'فروخته‌شده')
    );
    tr.appendChild(stTd);
    tr.appendChild(el('td', {}, item.added_by));
    tr.appendChild(el('td', {}, formatPersianDate(item.created_at)));

    const actTd = el('td', { style: 'display:flex;gap:0.35rem;' });
    if (item.status === 'available') {
      const editBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'ویرایش');
      editBtn.addEventListener('click', async () => {
        const nextContent = prompt('محتوای جدید آیتم را وارد کنید:', item.content);
        if (nextContent === null) return;
        const trimmed = nextContent.trim();
        if (!trimmed) {
          showToast('محتوا نمی‌تواند خالی باشد.', true);
          return;
        }
        try {
          await api(`/api/admin/inventory/${item.id}`, {
            method: 'PUT',
            body: JSON.stringify({ content: trimmed }),
          });
          showToast('آیتم انبار ویرایش شد.');
          await loadInventorySection();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      const delBtn = el('button', { type: 'button', class: 'btn btn-sm btn-danger' }, 'حذف');
      delBtn.addEventListener('click', async () => {
        if (!confirm('آیا از حذف این آیتم مطمئن هستید؟')) return;
        await api(`/api/admin/inventory/${item.id}`, { method: 'DELETE' });
        showToast('آیتم از انبار حذف شد.');
        await loadInventorySection();
      });
      actTd.appendChild(editBtn);
      actTd.appendChild(delBtn);
    } else {
      actTd.appendChild(el('span', { style: 'color:var(--text-muted);' }, '—'));
    }
    tr.appendChild(actTd);
    tbody.appendChild(tr);
  }
}

// 4. Bot Settings
async function loadBotSettings() {
  const data = await api('/api/admin/bot-settings');
  const s = data.settings || {};
  document.getElementById('set-bot-token-hint').textContent = s.bot_token_masked
    ? `توکن فعلی: ${s.bot_token_masked}`
    : 'توکن تنظیم نشده است';
  document.getElementById('set-bot-token').value = '';
  document.getElementById('set-admin-group').value = s.admin_group_id || '';
  document.getElementById('set-admin-1').value = s.admin_1_id || '';
  document.getElementById('set-admin-2').value = s.admin_2_id || '';
  document.getElementById('set-card-number').value = s.card_number || '';
  document.getElementById('set-card-owner').value = s.card_owner || '';
  document.getElementById('set-support-username').value = s.support_username || '';
  document.getElementById('set-support-text').value = s.support_text || '';
  document.getElementById('webhook-status-badge').textContent = s.webhook_configured
    ? 'وب‌هوک متصل است'
    : 'وب‌هوک متصل نیست';
}

// 5. Audit Logs
async function loadAuditLogs() {
  const data = await api('/api/admin/audit-logs?limit=100');
  const tbody = document.getElementById('audit-tbody');
  if (!tbody) return;
  tbody.replaceChildren();

  for (const log of data.logs || []) {
    const tr = el('tr');
    tr.appendChild(el('td', {}, formatPersianNumber(log.id)));
    tr.appendChild(el('td', { class: 'mono' }, log.actor));
    tr.appendChild(el('td', { class: 'mono' }, log.action));
    tr.appendChild(el('td', { class: 'mono' }, log.details || '—'));
    tr.appendChild(el('td', {}, formatPersianDate(log.created_at)));
    tbody.appendChild(tr);
  }
}

function enterDashboard(username) {
  if (adminUsernameEl) adminUsernameEl.textContent = `ادمین: ${username}`;
  setupScreen?.classList.add('hidden');
  loginScreen?.classList.add('hidden');
  firstLoginScreen?.classList.add('hidden');
  appShell?.classList.remove('hidden');
  switchSection('orders');
}

// Event Listeners
loginCheckApiBtn?.addEventListener('click', () => {
  setApiBase(apiBaseInput?.value || '');
  if (setupApiBaseInput) setupApiBaseInput.value = getApiBase();
  checkSetupStatus(true);
});

apiBaseInput?.addEventListener('change', () => {
  setApiBase(apiBaseInput.value || '');
  if (setupApiBaseInput) setupApiBaseInput.value = getApiBase();
});

loginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  setApiBase(apiBaseInput?.value || '');
  const username = document.getElementById('login-username')?.value.trim();
  const password = document.getElementById('login-password')?.value || '';

  try {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setSession(data.token, data.admin.username);

    if (data.admin.username === 'Admin1' || data.admin.username === 'Admin2') {
      const flCurrent = document.getElementById('fl-current-password');
      if (flCurrent) flCurrent.value = password;
      loginScreen?.classList.add('hidden');
      firstLoginScreen?.classList.remove('hidden');
      return;
    }

    enterDashboard(data.admin.username);
  } catch (err) {
    showToast(err.message || 'ورود ناموفق بود', true);
  }
});

firstLoginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const currentPassword = document.getElementById('fl-current-password').value;
    const username = document.getElementById('fl-username').value.trim();
    const newPassword = document.getElementById('fl-new-password').value;

    const res = await api('/api/admin/account', {
      method: 'POST',
      body: JSON.stringify({
        current_password: currentPassword,
        username,
        new_password: newPassword,
      }),
    });

    setSession(res.token, res.admin.username);
    firstLoginForm.reset();
    showToast('نام کاربری و رمز عبور اختصاصی شما ذخیره شد.');
    enterDashboard(res.admin.username);
  } catch (err) {
    showToast(err.message || 'خطا در بروزرسانی حساب', true);
  }
});

flSkipBtn?.addEventListener('click', () => {
  enterDashboard(getAdminUser() || '');
});

logoutBtn?.addEventListener('click', () => {
  clearSession();
  appShell?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
});

hamburgerBtn?.addEventListener('click', () => {
  setDrawerOpen(!(sidebar?.classList.contains('is-open') ?? false));
});
closeDrawerBtn?.addEventListener('click', () => setDrawerOpen(false));
backdrop?.addEventListener('click', () => setDrawerOpen(false));
closeModalBtn?.addEventListener('click', closeReceiptModal);
receiptModal?.addEventListener('click', (e) => {
  if (e.target === receiptModal) closeReceiptModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!receiptModal?.classList.contains('hidden')) {
      closeReceiptModal();
    } else if (sidebar?.classList.contains('is-open')) {
      setDrawerOpen(false);
      hamburgerBtn?.focus();
    }
  }
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchSection(btn.dataset.section));
});

document.getElementById('orders-status-filter')?.addEventListener('change', loadOrders);
document.getElementById('orders-refresh-btn')?.addEventListener('click', loadOrders);
document.getElementById('inventory-plan-select')?.addEventListener('change', loadInventoryItems);

document.getElementById('cat-cancel-btn')?.addEventListener('click', resetCategoryForm);
document.getElementById('st-cancel-btn')?.addEventListener('click', resetServiceTypeForm);
document.getElementById('plan-cancel-btn')?.addEventListener('click', resetPlanForm);

document.getElementById('service-type-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const payload = {
      category_id: Number(document.getElementById('st-category-id').value),
      title: document.getElementById('st-title').value,
      emoji: document.getElementById('st-emoji').value,
      sort_order: Number(document.getElementById('st-sort').value || 0),
      is_active: Number(document.getElementById('st-is-active').value),
    };
    if (editingServiceTypeId !== null) {
      await api(`/api/admin/service-types/${editingServiceTypeId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('نوع سرویس ویرایش شد.');
    } else {
      await api('/api/admin/service-types', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('نوع سرویس ایجاد شد.');
    }
    resetServiceTypeForm();
    await loadCatalog();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('category-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const payload = {
      title: document.getElementById('cat-title').value,
      emoji: document.getElementById('cat-emoji').value,
      sort_order: Number(document.getElementById('cat-sort').value || 0),
      is_active: Number(document.getElementById('cat-is-active').value),
    };
    if (editingCategoryId !== null) {
      await api(`/api/admin/categories/${editingCategoryId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('دسته‌بندی ویرایش شد.');
    } else {
      await api('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('دسته‌بندی ایجاد شد.');
    }
    resetCategoryForm();
    await loadCatalog();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('plan-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const giftVal = document.getElementById('plan-gift-id').value;
    const payload = {
      service_type_id: Number(document.getElementById('plan-service-type-id').value),
      title: document.getElementById('plan-title').value,
      description: document.getElementById('plan-desc').value,
      price_toman: parseFormattedNumber(document.getElementById('plan-price').value),
      delivery_type: document.getElementById('plan-delivery').value,
      gift_plan_id: giftVal ? Number(giftVal) : null,
      stock_limit: Number(document.getElementById('plan-stock-limit').value || -1),
      sort_order: Number(document.getElementById('plan-sort').value || 0),
      is_active: Number(document.getElementById('plan-is-active').value),
    };
    if (editingPlanId !== null) {
      await api(`/api/admin/plans/${editingPlanId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('پلن ویرایش شد.');
    } else {
      await api('/api/admin/plans', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('پلن جدید ایجاد شد.');
    }
    resetPlanForm();
    await loadCatalog();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('inventory-bulk-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const planId = Number(document.getElementById('inventory-plan-select').value);
    const rawText = document.getElementById('inventory-bulk-text').value;
    const res = await api('/api/admin/inventory/bulk', {
      method: 'POST',
      body: JSON.stringify({ plan_id: planId, raw_text: rawText }),
    });
    document.getElementById('inventory-bulk-text').value = '';
    showToast(`${formatPersianNumber(res.added_count)} آیتم به انبار اضافه شد.`);
    await loadInventorySection();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const payload = {
      admin_group_id: document.getElementById('set-admin-group').value,
      admin_1_id: document.getElementById('set-admin-1').value,
      admin_2_id: document.getElementById('set-admin-2').value,
      card_number: document.getElementById('set-card-number').value,
      card_owner: document.getElementById('set-card-owner').value,
      support_username: document.getElementById('set-support-username').value,
      support_text: document.getElementById('set-support-text').value,
    };
    const tokenVal = document.getElementById('set-bot-token').value.trim();
    if (tokenVal) payload.bot_token = tokenVal;

    await api('/api/admin/bot-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    showToast('تنظیمات با موفقیت ذخیره شد.');
    await loadBotSettings();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('connect-webhook-btn')?.addEventListener('click', async () => {
  try {
    const res = await api('/api/admin/bot-settings/connect-webhook', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    showToast(`وب‌هوک به ربات @${res.bot.username} متصل شد.`);
    await loadBotSettings();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('account-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const currentPassword = document.getElementById('acc-current-password').value;
    const username = document.getElementById('acc-username').value.trim();
    const newPassword = document.getElementById('acc-new-password').value;

    const payload = { current_password: currentPassword };
    if (username) payload.username = username;
    if (newPassword) payload.new_password = newPassword;

    const res = await api('/api/admin/account', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    setSession(res.token, res.admin.username);
    if (adminUsernameEl) adminUsernameEl.textContent = `ادمین: ${res.admin.username}`;
    e.target.reset();
    showToast('اطلاعات حساب کاربری با موفقیت بروزرسانی شد.');
  } catch (err) {
    showToast(err.message, true);
  }
});

async function checkSetupStatus(notifyOnConnect = false) {
  try {
    const res = await apiRequest('/api/setup/status');
    if (res.initialized === false) {
      loginScreen?.classList.add('hidden');
      setupScreen?.classList.remove('hidden');
      if (notifyOnConnect) showToast('اتصال برقرار شد — آماده راه‌اندازی اولیه.');
    } else {
      setupScreen?.classList.add('hidden');
      loginScreen?.classList.remove('hidden');
      if (notifyOnConnect) showToast('سیستم قبلاً راه‌اندازی شده است. لطفاً وارد شوید.');
    }
  } catch {
    // Fallback to login screen if API base is not reachable yet
    setupScreen?.classList.add('hidden');
    loginScreen?.classList.remove('hidden');
    if (notifyOnConnect) showToast('عدم دسترسی به Worker API. آدرس را بررسی کنید.', true);
  }
}

setupRecheckBtn?.addEventListener('click', () => {
  setApiBase(setupApiBaseInput?.value || '');
  if (apiBaseInput) apiBaseInput.value = getApiBase();
  checkSetupStatus(true);
});

setupInitBtn?.addEventListener('click', async () => {
  setApiBase(setupApiBaseInput?.value || '');
  if (apiBaseInput) apiBaseInput.value = getApiBase();
  setupInitBtn.disabled = true;

  try {
    const res = await apiRequest('/api/setup/init', { method: 'POST' });
    if (setupCredsList) {
      setupCredsList.replaceChildren();
      for (const item of res.admins || []) {
        const row = el('div', {
          class: 'card',
          style: 'display:flex;align-items:center;justify-content:space-between;gap:0.5rem;padding:0.65rem;',
        });
        const info = el('div');
        const userSpan = el('div', { class: 'mono', style: 'font-weight:700;' }, item.username);
        const passSpan = el('div', { class: 'mono', style: 'font-size:0.85rem;color:#60a5fa;' }, item.password);
        info.appendChild(userSpan);
        info.appendChild(passSpan);

        const copyBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'کپی رمز');
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(item.password);
            showToast(`رمز ${item.username} کپی شد.`);
          } catch {
            showToast('کپی خودکار ناموفق بود؛ رمز را دستی کپی کنید.', true);
          }
        });

        row.appendChild(info);
        row.appendChild(copyBtn);
        setupCredsList.appendChild(row);
      }
    }
    setupInitBtn.classList.add('hidden');
    setupResult?.classList.remove('hidden');
    showToast('راه‌اندازی اولیه با موفقیت انجام شد.');
  } catch (err) {
    setupInitBtn.disabled = false;
    showToast(err.message || 'خطا در راه‌اندازی اولیه', true);
  }
});

setupToLoginBtn?.addEventListener('click', () => {
  setupScreen?.classList.add('hidden');
  loginScreen?.classList.remove('hidden');
});

// Attach live thousand separator (,) on numeric price input
attachThousandSeparator(document.getElementById('plan-price'));

// Bind Select-All & Bulk Actions
bindSelectAll('orders-check-all', 'order-row-cb');
bindSelectAll('cat-check-all', 'cat-row-cb');
bindSelectAll('st-check-all', 'st-row-cb');
bindSelectAll('plan-check-all', 'plan-row-cb');
bindSelectAll('inv-check-all', 'inv-row-cb');

document.getElementById('orders-bulk-delete-btn')?.addEventListener('click', async () => {
  const ids = getCheckedIds('order-row-cb');
  if (ids.length === 0) return showToast('حداقل یک سفارش انتخاب کنید.', true);
  if (!confirm(`آیا از حذف ${formatPersianNumber(ids.length)} سفارش انتخاب‌شده مطمئن هستید؟ (سفارش‌های تاییدشده حذف نمی‌شوند)`)) return;
  try {
    const res = await api('/api/admin/orders/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, action: 'delete' }),
    });
    showToast(`${formatPersianNumber(res.deleted_count)} سفارش حذف شد.`);
    await loadOrders();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.querySelectorAll('.bulk-cat-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const ids = getCheckedIds('cat-row-cb');
    const action = btn.dataset.action;
    if (ids.length === 0) return showToast('حداقل یک دسته‌بندی انتخاب کنید.', true);
    if (action === 'delete' && !confirm(`آیا از حذف گروهی ${formatPersianNumber(ids.length)} دسته‌بندی مطمئن هستید؟`)) return;
    try {
      const res = await api('/api/admin/categories/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      showToast(`عملیات روی ${formatPersianNumber(res.affected_count)} دسته‌بندی انجام شد.`);
      await loadCatalog();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.querySelectorAll('.bulk-st-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const ids = getCheckedIds('st-row-cb');
    const action = btn.dataset.action;
    if (ids.length === 0) return showToast('حداقل یک نوع سرویس انتخاب کنید.', true);
    if (action === 'delete' && !confirm(`آیا از حذف گروهی ${formatPersianNumber(ids.length)} نوع سرویس مطمئن هستید؟`)) return;
    try {
      const res = await api('/api/admin/service-types/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      showToast(`عملیات روی ${formatPersianNumber(res.affected_count)} نوع سرویس انجام شد.`);
      await loadCatalog();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.querySelectorAll('.bulk-plan-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const ids = getCheckedIds('plan-row-cb');
    const action = btn.dataset.action;
    if (ids.length === 0) return showToast('حداقل یک پلن انتخاب کنید.', true);
    if (action === 'delete' && !confirm(`آیا از حذف گروهی ${formatPersianNumber(ids.length)} پلن مطمئن هستید؟`)) return;
    try {
      const res = await api('/api/admin/plans/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      showToast(`عملیات روی ${formatPersianNumber(res.affected_count)} پلن انجام شد.`);
      await loadCatalog();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.getElementById('inv-bulk-delete-btn')?.addEventListener('click', async () => {
  const ids = getCheckedIds('inv-row-cb');
  if (ids.length === 0) return showToast('حداقل یک آیتم انبار انتخاب کنید.', true);
  if (!confirm(`آیا از حذف ${formatPersianNumber(ids.length)} آیتم انتخاب‌شده مطمئن هستید؟`)) return;
  try {
    const res = await api('/api/admin/inventory/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
    showToast(`${formatPersianNumber(res.deleted_count)} آیتم حذف شد.`);
    await loadInventorySection();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Boot
if (apiBaseInput) apiBaseInput.value = getApiBase();
if (setupApiBaseInput) setupApiBaseInput.value = getApiBase();
if (getToken()) {
  if (adminUsernameEl) adminUsernameEl.textContent = `ادمین: ${getAdminUser() || ''}`;
  setupScreen?.classList.add('hidden');
  loginScreen?.classList.add('hidden');
  appShell?.classList.remove('hidden');
  switchSection('orders');
} else {
  checkSetupStatus();
}
