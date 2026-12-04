// Customer-facing shop: lists perfumes, manages the cart, places orders.
(function () {
  const { db, isConfigured, money, esc, toast, setupNotice, cfg } = window.SD;
  const $ = (id) => document.getElementById(id);
  const CART_KEY = "scentdrip_cart";

  let perfumes = [];
  let category = "All";
  let priceBounds = null; // { min, max, step } worked out from the perfumes on sale

  let wholeMoney;
  try {
    wholeMoney = new Intl.NumberFormat(undefined, { style: "currency", currency: cfg.CURRENCY || "USD", maximumFractionDigits: 0 });
  } catch (e) {
    wholeMoney = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  }
  let cart = loadCart(); // { [perfumeId]: quantity }

  $("year").textContent = new Date().getFullYear();

  if (cfg.WHATSAPP_NUMBER) {
    const waUrl = "https://wa.me/" + String(cfg.WHATSAPP_NUMBER).replace(/\D/g, "");
    for (const id of ["whatsapp", "footer-whatsapp"]) {
      $(id).href = waUrl;
      $(id).classList.remove("hidden");
    }
  }

  // ---------- Motion: fade things in as they scroll into view ----------
  const reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const revealObserver =
    "IntersectionObserver" in window && !reduceMotion
      ? new IntersectionObserver(
          (entries) =>
            entries.forEach((en) => {
              if (!en.isIntersecting) return;
              en.target.classList.add("in-view");
              revealObserver.unobserve(en.target);
            }),
          { rootMargin: "0px 0px -6% 0px", threshold: 0.1 }
        )
      : null;
  if (revealObserver) document.documentElement.classList.add("js-reveal");

  function observeReveal(root = document) {
    root.querySelectorAll(".reveal:not(.in-view)").forEach((el) =>
      revealObserver ? revealObserver.observe(el) : el.classList.add("in-view")
    );
  }
  observeReveal();

  // Header gets a soft shadow once you scroll.
  const header = document.querySelector(".site-header");
  const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 10);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (!isConfigured) {
    setupNotice($("main"));
    return;
  }

  // ---------- Cart storage ----------
  function loadCart() {
    try {
      return JSON.parse(localStorage.getItem(CART_KEY)) || {};
    } catch (e) {
      return {};
    }
  }
  function saveCart() {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch (e) {}
    renderCartCount();
  }

  // ---------- Load perfumes ----------
  async function loadPerfumes() {
    const { data, error } = await db
      .from("perfumes")
      .select("*") // includes the note columns when the database has them
      .eq("is_active", true)
      .order("created_at", { ascending: false });

    if (error) {
      $("grid").innerHTML = `<p class="empty">Couldn't load our fragrances. Please refresh the page.</p>`;
      console.error(error);
      return;
    }
    perfumes = data;

    // Drop cart items that no longer exist and clamp quantities to stock.
    for (const id of Object.keys(cart)) {
      const p = perfumes.find((x) => x.id === id);
      if (!p || p.stock <= 0) delete cart[id];
      else cart[id] = Math.min(cart[id], p.stock);
    }
    saveCart();
    renderChips();
    renderBrands();
    setupPriceRange();
    renderArrivals();
    renderGrid();
  }

  // ---------- Rendering ----------
  function renderChips() {
    const cats = ["All", ...new Set(perfumes.map((p) => p.category).filter(Boolean))];
    $("category-chips").innerHTML = cats
      .map((c) => `<button class="chip ${c === category ? "active" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`)
      .join("");
  }

  function imageHtml(p) {
    return p.image_url
      ? `<img src="${esc(p.image_url)}" alt="${esc(p.name)}" loading="lazy" />`
      : `<img class="placeholder" src="images/logo-mark-dark.png" alt="" />`;
  }

  const NEW_DAYS = 21; // perfumes added in the last 3 weeks get a "New" badge
  const isNew = (p) => p.created_at && Date.now() - new Date(p.created_at).getTime() < NEW_DAYS * 864e5;

  function stockBadge(p) {
    const badges = [];
    if (p.stock <= 0) badges.push(`<span class="badge">Sold out</span>`);
    else {
      if (isNew(p)) badges.push(`<span class="badge new">New</span>`);
      if (p.stock <= 3) badges.push(`<span class="badge low">Only ${p.stock} left</span>`);
    }
    return badges.length ? `<div class="badges">${badges.join("")}</div>` : "";
  }

  // A short taste of the notes, e.g. "Bergamot · Rose · Vanilla"
  function notesTeaser(p) {
    const pick = [(p.top_notes || [])[0], (p.middle_notes || [])[0], (p.base_notes || [])[0]].filter(Boolean);
    return pick.length ? `<div class="card-notes">${pick.map(esc).join(" · ")}</div>` : "";
  }

  function cardHtml(p, i) {
    const meta = [p.size_ml ? p.size_ml + " ml" : "", p.category].filter(Boolean).map(esc).join(" · ");
    return `
      <article class="card reveal" style="--d: ${(i % 4) * 0.08}s" data-id="${p.id}">
        <div class="card-img">${imageHtml(p)}${stockBadge(p)}<span class="card-view">Quick view</span></div>
        <div class="card-body">
          ${p.brand ? `<div class="card-brand">${esc(p.brand)}</div>` : ""}
          <h3 class="card-name">${esc(p.name)}</h3>
          ${meta ? `<div class="card-meta">${meta}</div>` : ""}
          ${notesTeaser(p)}
          <div class="card-foot">
            <span class="price">${money(p.selling_price)}</span>
            <button class="btn small" data-add="${p.id}" ${p.stock <= 0 ? "disabled" : ""}>${p.stock <= 0 ? "Sold out" : "Add to bag"}</button>
          </div>
        </div>
      </article>`;
  }

  // "New Arrivals" strip: the newest perfumes, shown once the shop has a few.
  function renderArrivals() {
    const fresh = perfumes.filter((p) => p.stock > 0).slice(0, 6);
    const show = perfumes.length >= 4 && fresh.length >= 3;
    $("arrivals").classList.toggle("hidden", !show);
    if (!show) return;
    $("arrivals-rail").innerHTML = fresh.map(cardHtml).join("");
    observeReveal($("arrivals"));
  }

  function renderBrands() {
    const select = $("brand");
    const current = select.value;
    const brands = [...new Set(perfumes.map((p) => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    select.innerHTML =
      `<option value="">All brands</option>` + brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    select.value = brands.includes(current) ? current : "";
    select.classList.toggle("hidden", perfumes.length === 0);
  }

  // A tidy step for the slider: 1, 2, 5, 10, 20, 50, 100, 200, 500 …
  function niceStep(range) {
    const raw = range / 40;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    return [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= raw) || pow * 10;
  }

  function setupPriceRange() {
    const prices = perfumes.map((p) => Number(p.selling_price));
    const lo = $("price-min");
    const hi = $("price-max");
    if (!prices.length) {
      priceBounds = null;
      $("price-filter").classList.add("hidden");
      return;
    }
    const wasFull = !priceBounds || (Number(lo.value) <= priceBounds.min && Number(hi.value) >= priceBounds.max);
    // With one price (or all the same), the slider runs from 0 up to that price.
    let low = Math.min(...prices);
    const high = Math.max(...prices);
    if (low === high) low = 0;
    const step = niceStep(Math.max(high - low, 1));
    priceBounds = {
      min: Math.floor(low / step) * step,
      max: Math.ceil(high / step) * step,
      step,
    };
    if (priceBounds.max <= priceBounds.min) priceBounds.max = priceBounds.min + step;
    for (const input of [lo, hi]) {
      input.min = priceBounds.min;
      input.max = priceBounds.max;
      input.step = step;
    }
    if (wasFull) {
      lo.value = priceBounds.min;
      hi.value = priceBounds.max;
    }
    $("price-filter").classList.remove("hidden");
    updatePriceLabel();
  }

  function priceSelection() {
    if (!priceBounds) return [-Infinity, Infinity];
    return [Number($("price-min").value), Number($("price-max").value)];
  }

  function updatePriceLabel() {
    if (!priceBounds) return;
    const [lo, hi] = priceSelection();
    $("price-label").textContent = `${wholeMoney.format(lo)} – ${wholeMoney.format(hi)}`;
    const span = priceBounds.max - priceBounds.min;
    $("range-fill").style.left = ((lo - priceBounds.min) / span) * 100 + "%";
    $("range-fill").style.right = ((priceBounds.max - hi) / span) * 100 + "%";
  }

  function onPriceInput(e) {
    const lo = $("price-min");
    const hi = $("price-max");
    // Keep the two handles from crossing.
    if (Number(lo.value) > Number(hi.value)) {
      if (e.target === lo) lo.value = hi.value;
      else hi.value = lo.value;
    }
    updatePriceLabel();
    renderGrid();
  }

  function filtersActive() {
    const [lo, hi] = priceSelection();
    return (
      category !== "All" ||
      $("search").value.trim() !== "" ||
      $("brand").value !== "" ||
      (priceBounds && (lo > priceBounds.min || hi < priceBounds.max))
    );
  }

  function clearFilters() {
    category = "All";
    $("search").value = "";
    $("brand").value = "";
    if (priceBounds) {
      $("price-min").value = priceBounds.min;
      $("price-max").value = priceBounds.max;
      updatePriceLabel();
    }
    renderChips();
    renderGrid();
  }

  function renderGrid() {
    const q = $("search").value.trim().toLowerCase();
    const brand = $("brand").value;
    const [lo, hi] = priceSelection();
    let list = perfumes.filter(
      (p) =>
        (category === "All" || p.category === category) &&
        (!brand || p.brand === brand) &&
        Number(p.selling_price) >= lo &&
        Number(p.selling_price) <= hi &&
        (!q || [p.name, p.brand, p.description, ...(p.top_notes || []), ...(p.middle_notes || []), ...(p.base_notes || [])].some((s) => (s || "").toLowerCase().includes(q)))
    );
    $("result-count").textContent = perfumes.length
      ? `${list.length} ${list.length === 1 ? "fragrance" : "fragrances"}`
      : "";
    $("clear-filters").classList.toggle("hidden", !filtersActive());
    const sort = $("sort").value;
    if (sort === "price-asc") list.sort((a, b) => a.selling_price - b.selling_price);
    if (sort === "price-desc") list.sort((a, b) => b.selling_price - a.selling_price);
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));

    if (!list.length) {
      $("grid").innerHTML = `<p class="empty">${perfumes.length ? "No fragrances match these filters." : "New fragrances arriving soon."}</p>`;
      return;
    }

    $("grid").innerHTML = list.map(cardHtml).join("");
    observeReveal($("grid"));
  }

  function notesHtml(p) {
    const rows = [["Top", p.top_notes], ["Heart", p.middle_notes], ["Base", p.base_notes]].filter(([, n]) => n && n.length);
    if (!rows.length) return "";
    return `<dl class="pyramid">${rows.map(([l, n]) => `<dt>${l}</dt><dd>${n.map(esc).join(", ")}</dd>`).join("")}</dl>`;
  }

  function openProduct(id) {
    const p = perfumes.find((x) => x.id === id);
    if (!p) return;
    $("product-modal").innerHTML = `
      <button class="icon-btn close" data-close aria-label="Close">✕</button>
      <div class="product-detail">
        <div class="card-img">${imageHtml(p)}${stockBadge(p)}</div>
        <div>
          ${p.brand ? `<div class="card-brand">${esc(p.brand)}</div>` : ""}
          <h2>${esc(p.name)}</h2>
          <p class="card-meta">${[p.size_ml ? p.size_ml + " ml" : "", p.category].filter(Boolean).map(esc).join(" · ")}</p>
          <p class="price">${money(p.selling_price)}</p>
          ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
          ${notesHtml(p)}
          <button class="btn gold block" data-add="${p.id}" ${p.stock <= 0 ? "disabled" : ""}>
            ${p.stock <= 0 ? "Sold out" : "Add to bag"}
          </button>
        </div>
      </div>`;
    show("product-modal");
  }

  // ---------- Cart ----------
  function addToCart(id) {
    const p = perfumes.find((x) => x.id === id);
    if (!p) return;
    const current = cart[id] || 0;
    if (current >= p.stock) {
      toast(`Sorry, only ${p.stock} available.`, "error");
      return;
    }
    cart[id] = current + 1;
    saveCart();
    toast(`${p.name} added to your bag`, "success");
  }

  function cartLines() {
    return Object.entries(cart)
      .map(([id, qty]) => ({ p: perfumes.find((x) => x.id === id), qty }))
      .filter((l) => l.p);
  }
  const cartTotal = () => cartLines().reduce((s, l) => s + l.p.selling_price * l.qty, 0);

  function renderCartCount() {
    const n = Object.values(cart).reduce((a, b) => a + b, 0);
    const badge = $("cart-count");
    const grew = n > Number(badge.textContent || 0);
    badge.textContent = n;
    badge.classList.toggle("hidden", n === 0);
    if (grew) {
      badge.classList.remove("bump");
      void badge.offsetWidth; // restart the animation
      badge.classList.add("bump");
    }
  }

  function renderCart() {
    const lines = cartLines();
    $("cart-total").textContent = money(cartTotal());
    $("to-checkout").disabled = lines.length === 0;
    const count = lines.reduce((n, l) => n + l.qty, 0);
    $("drawer-title").textContent = count ? `Your bag (${count})` : "Your bag";
    if (!lines.length) {
      $("cart-view").innerHTML = `
        <div class="cart-empty">
          <img src="images/logo-mark-dark.png" alt="" />
          <p>Your bag is empty</p>
          <span>Find a fragrance you'll love.</span>
          <a class="btn gold small" href="#collection" data-close>Browse the collection</a>
        </div>`;
      return;
    }
    $("cart-view").innerHTML = lines
      .map(
        ({ p, qty }) => `
      <div class="cart-item">
        ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" />` : `<div class="thumb"><img src="images/logo-mark-dark.png" alt="" /></div>`}
        <div>
          <div class="name">${esc(p.name)}</div>
          <div class="card-meta">${money(p.selling_price)}</div>
          <div class="qty">
            <button data-dec="${p.id}" aria-label="Decrease">−</button><span>${qty}</span><button data-inc="${p.id}" aria-label="Increase">+</button>
          </div>
        </div>
        <div style="text-align:right">
          <div class="price">${money(p.selling_price * qty)}</div>
          <button class="link-btn" data-remove="${p.id}">Remove</button>
        </div>
      </div>`
      )
      .join("");
  }

  function showStep(step) {
    $("cart-view").classList.toggle("hidden", step !== "cart");
    $("cart-foot").classList.toggle("hidden", step !== "cart");
    $("checkout-form").classList.toggle("hidden", step !== "checkout");
    $("success-view").classList.toggle("hidden", step !== "success");
    $("drawer-title").textContent = { cart: "Your bag", checkout: "Checkout", success: "Thank you" }[step];
    const order = ["cart", "checkout", "success"];
    $("drawer-steps").querySelectorAll("li").forEach((li) => {
      const d = order.indexOf(li.dataset.step) - order.indexOf(step);
      li.classList.toggle("done", d < 0);
      li.classList.toggle("current", d === 0);
    });
    if (step === "cart") renderCart();
    if (step === "checkout") {
      $("checkout-total").textContent = money(cartTotal());
      $("checkout-summary").innerHTML = cartLines()
        .map(({ p, qty }) => `<div><span>${esc(p.name)} <small>× ${qty}</small></span><span>${money(p.selling_price * qty)}</span></div>`)
        .join("");
    }
  }

  // ---------- Checkout ----------
  const PAYMENT_OPTIONS = {
    cod: { icon: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/></svg>', title: "Cash on delivery", sub: "Pay when your perfume arrives" },
    card: { icon: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 9.5h19M6 15h4"/></svg>', title: "Pay by card", sub: "Secure checkout by Stripe" },
  };
  const paymentMethods = (cfg.PAYMENT_METHODS || ["cod"]).filter((m) => PAYMENT_OPTIONS[m]);

  function renderPaymentOptions() {
    $("pay-options").insertAdjacentHTML(
      "beforeend",
      paymentMethods
        .map(
          (m, i) => `
        <label class="pay-option">
          <input type="radio" name="payment" value="${m}" ${i === 0 ? "checked" : ""} />
          <i class="pay-icon">${PAYMENT_OPTIONS[m].icon}</i>
          <span><strong>${PAYMENT_OPTIONS[m].title}</strong><small>${PAYMENT_OPTIONS[m].sub}</small></span>
        </label>`
        )
        .join("")
    );
    updatePayButton();
  }

  const selectedPayment = () => ($("checkout-form").elements.payment?.value || paymentMethods[0]);

  function updatePayButton() {
    const card = selectedPayment() === "card";
    $("place-order").textContent = card ? "Continue to payment" : "Place order";
    $("test-note").classList.toggle("hidden", !(card && cfg.STRIPE_TEST_MODE));
  }

  function showSuccess(orderId, html) {
    cart = {};
    saveCart();
    $("success-view").innerHTML = `
      <div class="success">
        <svg class="success-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7.5 7.5L37.5 19"/></svg>
        <h2>Order #${esc(orderId)} confirmed</h2>
        ${html}
        <p class="track-hint">You can check your order anytime with order number <strong>#${esc(orderId)}</strong> and your phone number.</p>
        <button class="btn block" data-close>Continue shopping</button>
        <button class="link-btn track-again" data-track>Track this order</button>
      </div>`;
    showStep("success");
  }

  async function placeOrder(e) {
    e.preventDefault();
    const form = e.target;
    if (!form.reportValidity()) return;
    const f = Object.fromEntries(new FormData(form));
    const items = cartLines().map(({ p, qty }) => ({ perfume_id: p.id, quantity: qty }));
    if (!items.length) return showStep("cart");

    const btn = $("place-order");
    btn.disabled = true;

    if (selectedPayment() === "card") {
      btn.textContent = "Opening secure payment…";
      try {
        const res = await fetch("/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...f, items }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.url) {
          rememberOrder(data.order_id, f.phone);
          window.location.href = data.url; // go to Stripe's payment page
          return;
        }
        toast(data.error || "Card payments aren't available right now. Please choose cash on delivery.", "error");
      } catch (err) {
        toast("Couldn't reach the payment service. Please try again.", "error");
      }
      btn.disabled = false;
      updatePayButton();
      loadPerfumes();
      return;
    }

    btn.textContent = "Placing order…";
    const { data: orderId, error } = await db.rpc("place_order", {
      p_name: f.name,
      p_phone: f.phone,
      p_email: f.email,
      p_address: f.address,
      p_notes: f.notes,
      p_items: items,
    });
    btn.disabled = false;
    updatePayButton();

    if (error) {
      toast(error.message || "Something went wrong. Please try again.", "error");
      loadPerfumes(); // refresh stock in case that was the problem
      return;
    }

    rememberOrder(orderId, f.phone);
    form.reset();
    updatePayButton();
    showSuccess(
      orderId,
      `<p>Thank you, ${esc(f.name)}! Your new scent is on its way. We'll contact you on <strong>${esc(f.phone)}</strong> to confirm delivery.</p>`
    );
    loadPerfumes();
  }

  // ---------- Track your order ----------
  const LAST_ORDER_KEY = "scentdrip_last_order";

  function rememberOrder(id, phone) {
    try {
      localStorage.setItem(LAST_ORDER_KEY, JSON.stringify({ id, phone }));
    } catch (e) {}
  }

  function lastOrder() {
    try {
      return JSON.parse(localStorage.getItem(LAST_ORDER_KEY)) || {};
    } catch (e) {
      return {};
    }
  }

  const TRACK_STEPS = [
    ["new", "Order placed"],
    ["confirmed", "Confirmed"],
    ["shipped", "On its way"],
    ["delivered", "Delivered"],
  ];

  function trackResultHtml(o) {
    const items = (o.items || []).map((i) => `${i.quantity} × ${esc(i.name)}`).join("<br />");
    const placed = new Date(o.created_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    let body;
    if (o.payment_method === "card" && o.payment_status === "pending") {
      body = `<p class="track-status">Waiting for card payment</p><p class="muted">If you closed the payment page, this order will be cancelled automatically within an hour and you can order again.</p>`;
    } else if (o.status === "cancelled") {
      body = `<p class="track-status cancelled">This order was cancelled</p><p class="muted">If you think this is a mistake, please get in touch with us.</p>`;
    } else {
      const current = TRACK_STEPS.findIndex(([k]) => k === o.status);
      body = `<ol class="track-steps">${TRACK_STEPS.map(
        ([, label], i) => `<li class="${i < current ? "done" : i === current ? "current" : ""}">${label}</li>`
      ).join("")}</ol>`;
    }
    return `
      <div class="track-card">
        <div class="track-meta"><strong>Order #${esc(o.id)}</strong><span>${placed}</span></div>
        ${body}
        <div class="track-items">${items}</div>
        <div class="total-row"><span>Total${o.payment_method === "card" && o.payment_status === "paid" ? " · paid by card" : o.payment_method === "cod" ? " · cash on delivery" : ""}</span><span>${money(o.total)}</span></div>
      </div>`;
  }

  function openTracker() {
    const last = lastOrder();
    $("product-modal").innerHTML = `
      <button class="icon-btn close" data-close aria-label="Close">✕</button>
      <div class="tracker">
        <p class="eyebrow">Your order</p>
        <h2>Track your order</h2>
        <p class="muted">Enter your order number and the phone number you ordered with.</p>
        <form class="form" id="track-form">
          <div class="form-row">
            <label>Order number<input class="input" name="order" inputmode="numeric" required placeholder="e.g. 12" value="${esc(last.id || "")}" /></label>
            <label>Phone number<input class="input" name="phone" type="tel" required value="${esc(last.phone || "")}" /></label>
          </div>
          <button class="btn block" type="submit">Track order</button>
        </form>
        <div id="track-result" aria-live="polite"></div>
      </div>`;
    closeAll();
    show("product-modal");
    $("track-form").addEventListener("submit", trackOrder);
  }

  async function trackOrder(e) {
    e.preventDefault();
    const form = e.target;
    const id = parseInt(String(form.order.value).replace(/\D/g, ""), 10);
    const result = $("track-result");
    if (!id) return (result.innerHTML = `<p class="track-msg">Please enter your order number.</p>`);
    const btn = form.querySelector("button");
    btn.disabled = true;
    btn.textContent = "Checking…";
    const { data, error } = await db.rpc("track_order", { p_order_id: id, p_phone: form.phone.value });
    btn.disabled = false;
    btn.textContent = "Track order";
    if (error) {
      result.innerHTML = `<p class="track-msg">Something went wrong. Please try again.</p>`;
      return;
    }
    if (!data) {
      result.innerHTML = `<p class="track-msg">We couldn't find an active order with these details. Please check the order number and phone number. If your order was cancelled, it won't appear here. Contact us if you need help.</p>`;
      return;
    }
    rememberOrder(id, form.phone.value);
    result.innerHTML = trackResultHtml(data);
  }

  // Coming back from Stripe's payment page (and app shortcuts: ?track=1, ?chat=1)
  function handlePaymentReturn() {
    const params = new URLSearchParams(location.search);
    if (params.get("track") === "1") {
      history.replaceState(null, "", location.pathname);
      return openTracker();
    }
    if (params.get("chat") === "1") {
      history.replaceState(null, "", location.pathname);
      return setTimeout(() => window.SDChat && window.SDChat.open(), 300);
    }
    if (params.get("paid") === "1" && /^\d+$/.test(params.get("order") || "")) {
      showSuccess(params.get("order"), `<p>Payment received ✅ Thank you! We'll contact you to arrange delivery.</p>`);
      show("drawer");
    } else if (params.get("cancelled") === "1") {
      toast("Payment cancelled. Your bag is still here.", "error");
    } else {
      return;
    }
    history.replaceState(null, "", location.pathname);
  }

  // ---------- Open / close panels ----------
  function show(id) {
    $(id).classList.remove("hidden");
    $("overlay").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }
  function closeAll() {
    ["drawer", "product-modal", "overlay"].forEach((id) => $(id).classList.add("hidden"));
    document.body.style.overflow = "";
  }

  // ---------- Events ----------
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-add],[data-inc],[data-dec],[data-remove],[data-close],[data-cat],[data-track],.card");
    if (!t) return;
    if (t.dataset.add) return addToCart(t.dataset.add);
    if (t.dataset.inc) { addToCart(t.dataset.inc); return renderCart(); }
    if (t.dataset.dec) {
      cart[t.dataset.dec] = (cart[t.dataset.dec] || 1) - 1;
      if (cart[t.dataset.dec] <= 0) delete cart[t.dataset.dec];
      saveCart();
      return renderCart();
    }
    if (t.dataset.remove) { delete cart[t.dataset.remove]; saveCart(); return renderCart(); }
    if (t.hasAttribute("data-close")) return closeAll();
    if (t.hasAttribute("data-track")) { e.preventDefault(); return openTracker(); }
    if (t.dataset.cat) { category = t.dataset.cat; renderChips(); return renderGrid(); }
    if (t.classList.contains("card")) return openProduct(t.dataset.id);
  });

  $("open-cart").onclick = () => { closeAll(); showStep("cart"); show("drawer"); };
  $("close-drawer").onclick = closeAll;
  $("overlay").onclick = closeAll;
  $("to-checkout").onclick = () => showStep("checkout");
  $("back-to-cart").onclick = () => showStep("cart");
  $("checkout-form").addEventListener("submit", placeOrder);
  $("pay-options").addEventListener("change", updatePayButton);
  $("search").addEventListener("input", renderGrid);
  $("sort").addEventListener("change", renderGrid);
  $("brand").addEventListener("change", renderGrid);
  $("price-min").addEventListener("input", onPriceInput);
  $("price-max").addEventListener("input", onPriceInput);
  $("clear-filters").addEventListener("click", clearFilters);
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeAll());

  // Lets "Talk with SD" read the perfumes and use the bag.
  window.SDShop = { getPerfumes: () => perfumes, addToCart, openProduct };

  renderPaymentOptions();
  renderCartCount();
  handlePaymentReturn();
  loadPerfumes();
})();
