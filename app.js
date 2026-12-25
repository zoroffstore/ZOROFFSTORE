'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Kuch galat ho gaya');
  return data;
}
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    if (file.size > 5 * 1024 * 1024) return reject(new Error('Image 5MB se chhoti rakho'));
    const r = new FileReader();
    r.onload = () => resolve(r.result); r.onerror = reject;
    r.readAsDataURL(file);
  });
}
function wireUpload(boxId, fileId, onPick) {
  const box = $(boxId), file = $(fileId);
  box.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    try {
      const data = await fileToDataUrl(file.files[0]);
      if (data) { box.innerHTML = `<img src="${data}" alt="">`; onPick(data); }
    } catch (e) { toast(e.message); }
  });
}

/* ---------- Storefront ---------- */
let listings = [], activeFilter = 'All';
async function loadListings() {
  const data = await api('/api/listings');
  listings = data.listings;
  $('statIds').textContent = listings.filter((l) => l.status === 'available').length;
  const cats = ['All', ...new Set(listings.map((l) => l.category).filter(Boolean))];
  $('filters').innerHTML = cats.map((c) =>
    `<button class="chip ${c === activeFilter ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  document.querySelectorAll('#filters .chip').forEach((b) =>
    b.addEventListener('click', () => { activeFilter = b.dataset.cat; loadListings(); }));
  const shown = listings.filter((l) => activeFilter === 'All' || l.category === activeFilter);
  $('listingGrid').innerHTML = shown.length ? shown.map(cardHtml).join('') : `
    <div class="empty"><div class="big">🎮</div><h3>Jald Hi Nayi IDs Aa Rahi Hain</h3>
    <p>Abhi koi ID listed nahi hai. Thodi der baad phir check karo!</p></div>`;
  document.querySelectorAll('[data-buy]').forEach((b) =>
    b.addEventListener('click', () => openCheckout(Number(b.dataset.buy))));
}
function cardHtml(l) {
  const st = l.status === 'available'
    ? '<span class="status-tag">● AVAILABLE</span>'
    : `<span class="status-tag ${l.status}">${l.status.toUpperCase()}</span>`;
  return `<article class="card">
    <div class="card-img">
      ${l.cover ? `<img src="${esc(l.cover)}" alt="${esc(l.title)}" loading="lazy">` : '<div class="ph">🎮</div>'}
      <span class="tag">${esc(l.category || 'PREMIUM')}</span>${st}
    </div>
    <div class="card-body">
      <h3>${esc(l.title)}</h3>
      <div class="meta">${l.level ? `<span>⭐ ${esc(l.level)}</span>` : ''}${l.rank ? `<span>🏆 ${esc(l.rank)}</span>` : ''}</div>
      <p class="details">${esc(l.details || 'Premium Free Fire ID — full details payment ke baad.')}</p>
      <div class="price-row">
        <div class="price"><small>PRICE</small>${inr(l.price)}</div>
        <button class="btn btn-grad buy" data-buy="${l.id}" ${l.status !== 'available' ? 'disabled' : ''}>
          ${l.status === 'available' ? `🛒 BUY • ${inr(l.price)}` : l.status.toUpperCase()}</button>
      </div>
    </div></article>`;
}

/* ---------- Checkout ---------- */
let checkoutListing = null, shotData = '';
async function openCheckout(id) {
  checkoutListing = listings.find((l) => l.id === id);
  if (!checkoutListing) return;
  $('coTitle').textContent = checkoutListing.title;
  $('coAmount').textContent = inr(checkoutListing.price);
  showStep(1);
  $('checkoutOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  try {
    const pay = await api('/api/payment-info');
    $('qrBox').innerHTML = pay.qr
      ? `<img src="${esc(pay.qr)}" alt="Payment QR">`
      : '<div class="qr-none">📷 QR scanner jald lagega<br>Seller se payment details confirm karo</div>';
    $('upiRow').style.display = pay.upi ? 'flex' : 'none';
    $('upiText').textContent = pay.upi;
  } catch { $('qrBox').innerHTML = '<div class="qr-none">Payment details load nahi hui</div>'; }
}
function closeCheckout() {
  $('checkoutOverlay').classList.remove('open');
  document.body.style.overflow = '';
}
function showStep(n) {
  [1, 2, 3].forEach((i) => {
    $('coStep' + i).classList.toggle('hidden', i !== n);
    $('pr' + i).classList.toggle('on', i <= n);
  });
  $('coErr').style.display = 'none';
}
function coError(msg) { const e = $('coErr'); e.textContent = msg; e.style.display = 'block'; }
$('coClose').addEventListener('click', closeCheckout);
$('checkoutOverlay').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeCheckout(); });
$('copyUpi').addEventListener('click', () => {
  navigator.clipboard?.writeText($('upiText').textContent); toast('UPI ID copy ho gayi ✅');
});
$('coPaid').addEventListener('click', () => showStep(2));
$('coBack').addEventListener('click', () => showStep(1));
$('coDone').addEventListener('click', () => { closeCheckout(); loadListings(); });
wireUpload('shotUpload', 'shotFile', (d) => { shotData = d; });
$('coSubmit').addEventListener('click', async () => {
  const email = $('coEmail').value.trim(), utr = $('coUtr').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return coError('Sahi email daalo');
  if (utr.length < 6) return coError('Sahi UTR / Transaction ID daalo');
  if (!shotData) return coError('Payment screenshot upload karo');
  const btn = $('coSubmit'); btn.disabled = true; btn.textContent = 'Bhej rahe hain...';
  try {
    const out = await api('/api/orders', { method: 'POST',
      body: { listing_id: checkoutListing.id, email, utr, screenshot: shotData } });
    $('coCode').textContent = out.code;
    showStep(3);
  } catch (e) { coError(e.message); }
  btn.disabled = false; btn.textContent = 'Order Submit Karo';
});

/* ---------- My Order lookup ---------- */
$('lookupBtn').addEventListener('click', async () => {
  const err = $('lookupErr'), box = $('lookupResult');
  err.style.display = 'none'; box.style.display = 'none';
  try {
    const o = await api('/api/orders/lookup', { method: 'POST',
      body: { code: $('lookupCode').value, email: $('lookupEmail').value } });
    let html = `<b>Order ${esc(o.code)}</b> — ${inr(o.amount)}<br>Status: <b>${esc(o.status.toUpperCase())}</b>`;
    if (o.status === 'pending') html += '<br>⏳ Payment check ho raha hai. Confirm hote hi ID & password yahin milega.';
    if (o.status === 'rejected') html += `<br>❌ ${esc(o.reject_reason || 'Payment confirm nahi hua')}`;
    if (o.status === 'approved') {
      html += `<br>🎉 Payment approved! Aapki ID taiyaar hai:
        <div class="cred">ID: ${esc(o.delivery_id)}<br>Password: ${esc(o.delivery_password)}</div>
        Login karke turant password badal lena 🔐`;
    }
    box.innerHTML = html; box.style.display = 'block';
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; }
});

/* ---------- Admin ---------- */
let pinIsSet = false, coverData = '', qrData = '';
async function adminInit() {
  const st = await api('/api/admin/status');
  pinIsSet = st.pin_set;
  $('gateText').textContent = pinIsSet
    ? 'Apna Admin PIN daalo — sirf owner hi listing kar sakta hai.'
    : 'Pehli baar setup: apna 6–8 digit ka Admin PIN banao. Ye PIN yaad rakhna, yahi Admin kholega.';
  $('gateBtn').textContent = pinIsSet ? 'Unlock Karo' : 'PIN Set Karke Shuru Karo';
  $('adminGate').classList.toggle('hidden', st.logged_in);
  $('adminMain').classList.toggle('hidden', !st.logged_in);
  if (st.logged_in) { loadAdminListings(); loadAdminOrders(); loadSettings(); }
}
$('gateBtn').addEventListener('click', async () => {
  const err = $('gateErr'); err.style.display = 'none';
  try {
    await api(pinIsSet ? '/api/admin/login' : '/api/admin/setup-pin',
      { method: 'POST', body: { pin: $('gatePin').value } });
    $('gatePin').value = '';
    toast('Welcome back, Boss 👑');
    adminInit();
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; }
});
$('logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST', body: {} }); adminInit();
});
async function loadSettings() {
  const pay = await api('/api/payment-info');
  $('setUpi').value = pay.upi || '';
  if (pay.qr) $('qrUpload').innerHTML = `<img src="${esc(pay.qr)}" alt="QR">`;
}
wireUpload('qrUpload', 'qrFile', (d) => { qrData = d; });
wireUpload('coverUpload', 'coverFile', (d) => { coverData = d; });
$('saveSettings').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', { method: 'POST',
      body: { upi_id: $('setUpi').value, qr_upload: qrData || undefined } });
    toast('Payment settings save ho gayi ✅');
  } catch (e) { toast(e.message); }
});
let adminListings = [];
async function loadAdminListings() {
  const data = await api('/api/admin/listings');
  adminListings = data.listings;
  $('adminListings').innerHTML = adminListings.length ? adminListings.map((l) => `<tr>
    <td><b>${esc(l.title)}</b><br><small style="color:var(--muted)">${esc(l.level)} ${esc(l.rank)}</small></td>
    <td>${inr(l.price)}</td><td><span class="pill ${l.status}">${l.status}</span></td>
    <td style="white-space:nowrap">
      <button class="btn btn-ghost mini" data-edit="${l.id}">Edit</button>
      <button class="btn btn-ghost mini" data-del="${l.id}">Delete</button></td></tr>`).join('')
    : '<tr><td colspan="4" style="color:var(--muted)">Abhi koi listing nahi hai. Upar se pehli ID list karo.</td></tr>';
  document.querySelectorAll('[data-edit]').forEach((b) =>
    b.addEventListener('click', () => editListing(Number(b.dataset.edit))));
  document.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Ye listing delete kar dein?')) return;
      await api('/api/admin/listings/' + b.dataset.del, { method: 'DELETE' });
      toast('Listing delete ho gayi'); loadAdminListings(); loadListings();
    }));
}
function editListing(id) {
  const l = adminListings.find((x) => x.id === id); if (!l) return;
  $('fId').value = l.id; $('fTitle').value = l.title; $('fPrice').value = l.price;
  $('fLevel').value = l.level; $('fRank').value = l.rank; $('fCategory').value = l.category;
  $('fStatus').value = l.status; $('fDetails').value = l.details;
  $('fCoverUrl').value = l.cover && !l.cover.startsWith('/uploads/') ? l.cover : '';
  $('fDeliveryId').value = l.delivery_id; $('fDeliveryPass').value = l.delivery_password;
  $('listingFormTitle').textContent = '✏️ Listing Edit Karo';
  $('cancelEdit').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function resetListingForm() {
  ['fId','fTitle','fPrice','fLevel','fRank','fDetails','fCoverUrl','fDeliveryId','fDeliveryPass']
    .forEach((i) => { $(i).value = ''; });
  coverData = '';
  $('coverUpload').innerHTML = '🖼️ Photo choose karo<input type="file" accept="image/*" hidden id="coverFile">';
  wireUpload('coverUpload', 'coverFile', (d) => { coverData = d; });
  $('listingFormTitle').textContent = '➕ Nayi ID List Karo';
  $('cancelEdit').classList.add('hidden');
}
$('cancelEdit').addEventListener('click', resetListingForm);
$('saveListing').addEventListener('click', async () => {
  const err = $('listingErr'); err.style.display = 'none';
  const body = {
    title: $('fTitle').value, price: $('fPrice').value, level: $('fLevel').value,
    rank: $('fRank').value, category: $('fCategory').value, status: $('fStatus').value,
    details: $('fDetails').value, cover_url: $('fCoverUrl').value,
    cover_upload: coverData || undefined,
    delivery_id: $('fDeliveryId').value, delivery_password: $('fDeliveryPass').value,
  };
  try {
    if ($('fId').value) await api('/api/admin/listings/' + $('fId').value, { method: 'PUT', body });
    else await api('/api/admin/listings', { method: 'POST', body });
    toast('Listing save ho gayi 🎉');
    resetListingForm(); loadAdminListings(); loadListings();
  } catch (e) { err.textContent = e.message; err.style.display = 'block'; }
});
async function loadAdminOrders() {
  const data = await api('/api/admin/orders');
  $('adminOrders').innerHTML = data.orders.length ? data.orders.map((o) => `<tr>
    <td><b>${esc(o.code)}</b><br><small style="color:var(--muted)">${esc(o.created_at)}</small></td>
    <td>${esc(o.title)}<br><b>${inr(o.amount)}</b></td>
    <td>${esc(o.email)}<br><small>UTR: ${esc(o.utr)}</small></td>
    <td>${o.screenshot ? `<img class="shot-thumb" src="/api/admin/orders/${o.id}/screenshot" alt="screenshot"
      onclick="window.open(this.src)">` : '—'}</td>
    <td><span class="pill ${o.status}">${o.status}</span></td>
    <td style="white-space:nowrap">${o.status === 'pending' ? `
      <button class="btn btn-grad mini" data-approve="${o.id}">✅ Done / Approve</button>
      <button class="btn btn-ghost mini" data-reject="${o.id}">Reject</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6" style="color:var(--muted)">Abhi koi order nahi aaya.</td></tr>';
  document.querySelectorAll('[data-approve]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Payment check kar liya? Approve karne par buyer ko ID & password mil jayega.')) return;
      try {
        const out = await api(`/api/admin/orders/${b.dataset.approve}/approve`, { method: 'POST', body: {} });
        toast(out.emailed ? 'Approved ✅ Email bhi chala gaya' : 'Approved ✅ Buyer ko My Order page par ID mil jayegi');
        loadAdminOrders(); loadAdminListings(); loadListings();
      } catch (e) { toast(e.message); }
    }));
  document.querySelectorAll('[data-reject]').forEach((b) =>
    b.addEventListener('click', async () => {
      const reason = prompt('Reject ka reason (buyer ko dikhega):', 'Payment confirm nahi hua');
      if (reason === null) return;
      await api(`/api/admin/orders/${b.dataset.reject}/reject`, { method: 'POST', body: { reason } });
      toast('Order reject ho gaya, ID phir available hai');
      loadAdminOrders(); loadAdminListings(); loadListings();
    }));
}

/* ---------- Routing ---------- */
function route() {
  const admin = location.hash.startsWith('#admin');
  $('shopView').classList.toggle('hidden', admin);
  $('adminView').classList.toggle('hidden', !admin);
  if (admin) adminInit();
}
window.addEventListener('hashchange', route);
route();
loadListings().catch(() => {
  $('listingGrid').innerHTML = '<div class="empty"><div class="big">⚠️</div><h3>Load nahi hua</h3><p>Page refresh karo.</p></div>';
});
