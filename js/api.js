
'use strict';

/* =========================================================
   MAWEGO BOOKSHOP - API CONFIGURATION
   ========================================================= */

const API = {

  base: (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  )
    ? 'http://localhost:3000/api'
    : 'https://mawegobookbackend.onrender.com/api',

  timeout: 20000,

  /* =======================================================
     AUTHENTICATION STORAGE
     ======================================================= */

  getToken() {
    try {
      return localStorage.getItem('mb_token') || null;
    } catch {
      return null;
    }
  },

  getRefreshToken() {
    try {
      return localStorage.getItem('mb_refresh') || null;
    } catch {
      return null;
    }
  },

  getUser() {
    try {
      return JSON.parse(
        localStorage.getItem('mb_user') || 'null'
      );
    } catch {
      return null;
    }
  },

  storeRefreshToken(data) {
    if (!data || typeof data !== 'object') return;

    if (!data.refresh_token) return;

    try {
      localStorage.setItem(
        'mb_refresh',
        data.refresh_token
      );
    } catch (error) {
      console.error('Refresh token storage error:', error);
    }
  },

  setAuth(token, user) {
    if (!token) {
      this.clearAuth();
      return;
    }

    try {
      localStorage.setItem('mb_token', token);

      localStorage.setItem(
        'mb_user',
        JSON.stringify(user || null)
      );

      window.dispatchEvent(
        new CustomEvent('auth:changed', {
          detail: { user: user || null }
        })
      );

    } catch (error) {
      console.error('Authentication storage error:', error);

      throw new Error(
        'Unable to save your login session.'
      );
    }
  },

  clearAuth() {
    try {
      localStorage.removeItem('mb_token');
      localStorage.removeItem('mb_refresh');
      localStorage.removeItem('mb_user');
    } catch (error) {
      console.error('Authentication cleanup error:', error);
    }

    window.dispatchEvent(
      new CustomEvent('auth:changed', {
        detail: { user: null }
      })
    );
  },

  isAuthenticated() {
    return !!this.getToken();
  },

  /* =======================================================
     ERROR HANDLING
     ======================================================= */

  createError(message, status = 0, data = null) {
    const error = new Error(message);

    error.status = status;
    error.data = data;

    return error;
  },

  _buildResponseError(response, data) {
    const message =
      (
        data &&
        typeof data === 'object' &&
        (data.error || data.message)
      ) ||
      (
        typeof data === 'string'
          ? data
          : `Request failed (${response.status})`
      );

    const error = this.createError(
      message,
      response.status,
      data
    );

    error.response = response;

    return error;
  },

  _failAuthentication(response, data) {
    this.clearAuth();

    window.dispatchEvent(
      new CustomEvent('auth:expired')
    );

    throw this._buildResponseError(response, data);
  },

  /* =======================================================
     TOKEN REFRESH
     ======================================================= */

  _refreshPromise: null,

  async refreshAccessToken() {
    if (this._refreshPromise) {
      return this._refreshPromise;
    }

    const refreshToken = this.getRefreshToken();

    if (!refreshToken) {
      throw this.createError(
        'No refresh token available.',
        401
      );
    }

    const run = async () => {
      const controller = new AbortController();

      const timer = setTimeout(
        () => controller.abort(),
        this.timeout
      );

      try {
        const response = await fetch(
          `${this.base.replace(/\/+$/, '')}/auth/refresh`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            },
            body: JSON.stringify({
              refresh_token: refreshToken
            }),
            signal: controller.signal
          }
        );

        const responseText = await response.text();

        let data = null;

        if (responseText) {
          try {
            data = JSON.parse(responseText);
          } catch {
            data = null;
          }
        }

        if (!response.ok || !data || !data.token) {
          throw this.createError(
            data?.error ||
            data?.message ||
            'Session refresh failed.',
            response.status,
            data
          );
        }

        localStorage.setItem(
          'mb_token',
          data.token
        );

        if (data.refresh_token) {
          localStorage.setItem(
            'mb_refresh',
            data.refresh_token
          );
        }

        return data.token;

      } catch (error) {
        if (error.name === 'AbortError') {
          throw this.createError(
            'Session refresh timed out.'
          );
        }

        if (error.status !== undefined) {
          throw error;
        }

        throw this.createError(
          'Unable to refresh your session.'
        );

      } finally {
        clearTimeout(timer);
      }
    };

    this._refreshPromise = run().finally(() => {
      this._refreshPromise = null;
    });

    return this._refreshPromise;
  },

  /* =======================================================
     MAIN REQUEST HANDLER
     ======================================================= */

  async request(path, options = {}) {

    const {
      timeoutMs = this.timeout,
      _retried = false,
      ...fetchOptions
    } = options;

    const headers = new Headers(
      fetchOptions.headers || {}
    );

    const isFormData =
      typeof FormData !== 'undefined' &&
      fetchOptions.body instanceof FormData;

    if (
      fetchOptions.body !== undefined &&
      fetchOptions.body !== null &&
      !isFormData &&
      !headers.has('Content-Type')
    ) {
      headers.set(
        'Content-Type',
        'application/json'
      );
    }

    headers.set(
      'Accept',
      'application/json'
    );

    const token = this.getToken();

    if (token) {
      headers.set(
        'Authorization',
        `Bearer ${token}`
      );
    }

    let body = fetchOptions.body;

    if (
      body !== undefined &&
      body !== null &&
      !isFormData &&
      typeof body !== 'string'
    ) {
      try {
        body = JSON.stringify(body);
      } catch {
        throw this.createError(
          'Unable to prepare request data.'
        );
      }
    }

    const controller = new AbortController();

    const externalSignal = fetchOptions.signal;

    let timedOut = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const abortExternal = () => {
      controller.abort();
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener(
          'abort',
          abortExternal,
          { once: true }
        );
      }
    }

    const url =
      this.base.replace(/\/+$/, '') +
      (path.startsWith('/') ? path : `/${path}`);

    let response;

    try {
      response = await fetch(url, {
        ...fetchOptions,
        headers,
        body,
        signal: controller.signal
      });

    } catch (networkError) {

      if (timedOut) {
        throw this.createError(
          'Request timed out. Please try again.'
        );
      }

      if (externalSignal?.aborted) {
        throw this.createError(
          'Request was cancelled.'
        );
      }

      if (networkError.name === 'AbortError') {
        throw this.createError(
          'Request was cancelled.'
        );
      }

      const error = this.createError(
        'Unable to connect to Mawego Bookshop server. Check your internet connection and try again.'
      );

      error.cause = networkError;

      throw error;

    } finally {

      clearTimeout(timeout);

      if (externalSignal) {
        externalSignal.removeEventListener(
          'abort',
          abortExternal
        );
      }

    }

    /* =====================================================
       RESPONSE PARSING
       ===================================================== */

    let data = null;

    try {
      const responseText = await response.text();

      if (responseText) {
        try {
          data = JSON.parse(responseText);
        } catch {
          data = responseText;
        }
      }

    } catch {
      throw this.createError(
        'Unable to read the server response.',
        response.status
      );
    }

    /* =====================================================
       AUTOMATIC TOKEN REFRESH
       ===================================================== */

    if (!response.ok && response.status === 401 && token) {

      const excludedPaths =
        /^\/?auth\/(login|register|refresh|logout|forgot-password|reset-password)/;

      const canRefresh =
        !_retried &&
        !!this.getRefreshToken() &&
        !excludedPaths.test(path);

      if (canRefresh) {

        try {
          await this.refreshAccessToken();

          return this.request(path, {
            ...options,
            _retried: true
          });

        } catch (refreshError) {

          const latestToken = this.getToken();

          // Another tab may have refreshed the token.
          if (latestToken && latestToken !== token) {
            return this.request(path, {
              ...options,
              _retried: true
            });
          }

          // Do not destroy a session on temporary server/network failure.
          if (![401, 403].includes(refreshError.status)) {
            throw refreshError;
          }

          return this._failAuthentication(
            response,
            data
          );
        }
      }

      if (
        !_retried &&
        !this.getRefreshToken()
      ) {
        this.clearAuth();

        window.dispatchEvent(
          new CustomEvent('auth:expired')
        );
      }
    }

    if (!response.ok) {
      throw this._buildResponseError(
        response,
        data
      );
    }

    return data;
  },

  /* =======================================================
     HTTP METHODS
     ======================================================= */

  get(path, options = {}) {
    return this.request(path, {
      ...options,
      method: 'GET'
    });
  },

  post(path, body = {}, options = {}) {
    return this.request(path, {
      ...options,
      method: 'POST',
      body
    });
  },

  put(path, body = {}, options = {}) {
    return this.request(path, {
      ...options,
      method: 'PUT',
      body
    });
  },

  patch(path, body = {}, options = {}) {
    return this.request(path, {
      ...options,
      method: 'PATCH',
      body
    });
  },

  del(path, options = {}) {
    return this.request(path, {
      ...options,
      method: 'DELETE'
    });
  },

  /* =======================================================
     LOGOUT
     ======================================================= */

  async logout() {
    const refreshToken = this.getRefreshToken();

    try {
      if (this.getToken() || refreshToken) {
        await this.request('/auth/logout', {
          method: 'POST',
          body: refreshToken
            ? { refresh_token: refreshToken }
            : {},
          timeoutMs: 8000,
          _retried: true
        });
      }
    } catch (error) {
      console.warn(
        'Server logout failed:',
        error.message
      );
    } finally {
      this.clearAuth();
    }
  },

  logoutAll() {
    return this.post('/auth/logout-all', {})
      .then(result => {
        this.clearAuth();
        return result;
      });
  },

  /* =======================================================
     PUBLIC PRODUCTS
     ======================================================= */

  categories() {
    return this.get('/categories');
  },

  products(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/products' + (q ? `?${q}` : '')
    );
  },

  product(slug) {
    return this.get(
      '/products/' + encodeURIComponent(slug)
    );
  },

  settings() {
    return this.get('/settings');
  },

  /* =======================================================
     AUTHENTICATION
     ======================================================= */

  async login(email, password) {
    const data = await this.post('/auth/login', {
      email,
      password
    });

    this.storeRefreshToken(data);

    return data;
  },

  async register(payload) {
    const data = await this.post(
      '/auth/register',
      payload
    );

    this.storeRefreshToken(data);

    return data;
  },

  me() {
    return this.get('/auth/me');
  },

  myOrders() {
    return this.get('/auth/my-orders');
  },

  forgotPassword(email) {
    return this.post('/auth/forgot-password', {
      email
    });
  },

  resetPassword(token, password) {
    return this.post('/auth/reset-password', {
      token,
      password
    });
  },

  mySessions() {
    return this.get('/auth/sessions');
  },

  revokeSession(id) {
    return this.del(
      '/auth/sessions/' + encodeURIComponent(id)
    );
  },

  /* =======================================================
     STAFF
     ======================================================= */

  adminStaff() {
    return this.get('/auth/staff');
  },

  adminCreateStaff(body) {
    return this.post('/auth/staff', body);
  },

  adminUpdateStaff(id, body) {
    return this.patch(
      '/auth/staff/' + encodeURIComponent(id),
      body
    );
  },

  /* =======================================================
     CUSTOMER ORDERS
     ======================================================= */

  createOrder(payload) {
    return this.post('/orders', payload);
  },

  trackOrder(orderNumber, phone) {
    const q = phone
      ? `?phone=${encodeURIComponent(phone)}`
      : '';

    return this.get(
      '/orders/track/' +
      encodeURIComponent(orderNumber) + q
    );
  },

  orderStatus(id) {
    return this.get(
      '/orders/' + encodeURIComponent(id) + '/status'
    );
  },

  cancelOrder(id) {
    return this.post(
      '/orders/' + encodeURIComponent(id) + '/cancel',
      {}
    );
  },

  /* =======================================================
     PAYMENTS
     ======================================================= */

  mpesaStk(orderId, phone) {
    return this.post('/payments/mpesa/stk', {
      order_id: orderId,
      phone
    });
  },

  cardInitiate(orderId) {
    return this.post('/payments/card/initiate', {
      order_id: orderId
    });
  },

  /* =======================================================
     RECEIPTS
     ======================================================= */

  receiptByOrderId(orderId) {
    return this.get(
      '/receipts/order/' + encodeURIComponent(orderId)
    );
  },

  receiptByNumber(orderNumber, phone) {
    const q = phone
      ? `?phone=${encodeURIComponent(phone)}`
      : '';

    return this.get(
      '/receipts/number/' +
      encodeURIComponent(orderNumber) + q
    );
  },

  /* =======================================================
     PROMOTIONS
     ======================================================= */

  validatePromo(code, subtotal) {
    return this.post('/promos/validate', {
      code,
      subtotal
    });
  },

  adminPromos() {
    return this.get('/admin/promos');
  },

  adminCreatePromo(body) {
    return this.post('/admin/promos', body);
  },

  /* =======================================================
     NOTIFICATIONS
     ======================================================= */

  notifications(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/notifications' + (q ? `?${q}` : '')
    );
  },

  notificationUnreadCount() {
    return this.get('/notifications/unread-count');
  },

  notificationMarkRead(id) {
    return this.patch(
      `/notifications/${encodeURIComponent(id)}/read`,
      {}
    );
  },

  notificationMarkAllRead() {
    return this.post('/notifications/read-all', {});
  },

  notificationClearRead() {
    return this.del('/notifications/clear-read');
  },

  notificationClearAll() {
    return this.del('/notifications/clear-all');
  },

  /* =======================================================
     ADMIN DASHBOARD
     ======================================================= */

  adminDashboard() {
    return this.get('/admin/dashboard');
  },

  /* =======================================================
     ADMIN PRODUCTS
     ======================================================= */

  adminProducts(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/admin/products' + (q ? `?${q}` : '')
    );
  },

  adminCreateProduct(formData) {
    return this.request('/admin/products', {
      method: 'POST',
      body: formData
    });
  },

  adminUpdateProduct(id, formData) {
    return this.request(
      '/admin/products/' + encodeURIComponent(id),
      {
        method: 'PUT',
        body: formData
      }
    );
  },

  adminDeleteProduct(id) {
    return this.del(
      '/admin/products/' + encodeURIComponent(id)
    );
  },

  adminAdjustStock(id, body) {
    return this.post(
      `/admin/products/${encodeURIComponent(id)}/stock`,
      body
    );
  },

  adminImportProducts(products) {
    return this.post('/admin/products/import', {
      products
    });
  },

  /* =======================================================
     ADMIN ORDERS
     ======================================================= */

  adminOrders(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/admin/orders' + (q ? `?${q}` : '')
    );
  },

  adminOrder(id) {
    return this.get(
      '/admin/orders/' + encodeURIComponent(id)
    );
  },

  adminUpdateOrder(id, body) {
    return this.patch(
      '/admin/orders/' + encodeURIComponent(id),
      body
    );
  },

  adminMarkPaid(id, body = {}) {
    return this.post(
      `/admin/orders/${encodeURIComponent(id)}/mark-paid`,
      body
    );
  },

  /* =======================================================
     REPORTS
     ======================================================= */

  adminSalesReport(from, to) {
    return this.get(
      `/admin/reports/sales?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    );
  },

  adminInventory() {
    return this.get('/admin/reports/inventory');
  },

  adminProfitLoss(from, to) {
    return this.get(
      `/admin/reports/profit-loss?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    );
  },

  /* =======================================================
     SUPPLIERS
     ======================================================= */

  adminSuppliers() {
    return this.get('/admin/suppliers');
  },

  adminCreateSupplier(body) {
    return this.post('/admin/suppliers', body);
  },

  adminUpdateSupplier(id, body) {
    return this.put(
      '/admin/suppliers/' + encodeURIComponent(id),
      body
    );
  },

  /* =======================================================
     PURCHASE ORDERS
     ======================================================= */

  adminPurchaseOrders() {
    return this.get('/admin/purchase-orders');
  },

  adminCreatePO(body) {
    return this.post('/admin/purchase-orders', body);
  },

  adminReceivePO(id) {
    return this.post(
      `/admin/purchase-orders/${encodeURIComponent(id)}/receive`,
      {}
    );
  },

  /* =======================================================
     EXPENSES
     ======================================================= */

  adminExpenses(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/admin/expenses' + (q ? `?${q}` : '')
    );
  },

  adminExpenseCategories() {
    return this.get('/admin/expenses/categories');
  },

  adminCreateExpense(body) {
    return this.post('/admin/expenses', body);
  },

  adminUpdateExpense(id, body) {
    return this.put(
      '/admin/expenses/' + encodeURIComponent(id),
      body
    );
  },

  adminDeleteExpense(id) {
    return this.del(
      '/admin/expenses/' + encodeURIComponent(id)
    );
  },

  /* =======================================================
     NEWSLETTER
     ======================================================= */

  adminNewsletterStats() {
    return this.get('/newsletter/admin/stats');
  },

  adminGetSubscribers(params = {}) {
    const q = new URLSearchParams(params).toString();

    return this.get(
      '/newsletter/admin/subscribers' +
      (q ? `?${q}` : '')
    );
  },

  adminNewsletterSubscribers(params = {}) {
    return this.adminGetSubscribers(params);
  },

  adminNewsletterCampaigns() {
    return this.get('/newsletter/admin/campaigns');
  },

  adminCreateCampaign(body) {
    return this.post(
      '/newsletter/admin/campaigns',
      body
    );
  },

  adminSendNewsletterCampaign(id) {
    if (!id) {
      return Promise.reject(
        this.createError(
          'A campaign ID is required to send a newsletter.'
        )
      );
    }

    return this.post(
      `/newsletter/admin/campaigns/${encodeURIComponent(id)}/send`,
      {}
    );
  },

  // Compatibility method: now requires a campaign ID.
  adminSendCampaign(campaignId) {
    return this.adminSendNewsletterCampaign(campaignId);
  },

  /* =======================================================
     LOYALTY POINTS
     ======================================================= */

  pointsBalance() {
    return this.get('/points/balance');
  },

  pointsHistory() {
    return this.get('/points/history');
  }

};

window.API = API;


/* =========================================================
   MAWEGO BOOKSHOP - CART SYSTEM
   ========================================================= */

const Cart = {

  key: 'mb_cart',

  getProductId(product) {
    if (!product || typeof product !== 'object') {
      return '';
    }

    const id =
      product.product_id ??
      product.id ??
      product._id;

    if (id && typeof id === 'object') {
      return String(id._id ?? id.id ?? '');
    }

    return id == null ? '' : String(id);
  },

  normalizeItem(item) {
    if (!item || typeof item !== 'object') {
      return null;
    }

    const productId = this.getProductId(item);

    if (!productId) return null;

    const rawPrice = Number(
      item.price_kes ?? item.price ?? 0
    );

    const price =
      Number.isFinite(rawPrice) && rawPrice >= 0
        ? rawPrice
        : 0;

    const rawQuantity = Number(item.quantity);

    const quantity = Math.max(
      1,
      Math.floor(
        Number.isFinite(rawQuantity)
          ? rawQuantity
          : 1
      )
    );

    const rawStock = Number(
      item.stock_qty ?? item.stock ?? 99
    );

    const stock = Number.isFinite(rawStock)
      ? Math.max(0, Math.floor(rawStock))
      : 99;

    return {
      ...item,

      product_id: productId,

      name:
        item.name ||
        item.product_name ||
        item.title ||
        'Unnamed product',

      price_kes: price,

      quantity: Math.min(quantity, stock),

      stock_qty: stock
    };
  },

  get() {
    try {
      const stored = JSON.parse(
        localStorage.getItem(this.key) || '[]'
      );

      if (!Array.isArray(stored)) return [];

      return stored
        .map(item => this.normalizeItem(item))
        .filter(item => item && item.stock_qty > 0);

    } catch (error) {
      console.error('Cart storage error:', error);
      return [];
    }
  },

  save(items) {
    try {
      if (!Array.isArray(items)) {
        throw new Error('Invalid basket data.');
      }

      const normalized = items
        .map(item => this.normalizeItem(item))
        .filter(item => item && item.stock_qty > 0);

      localStorage.setItem(
        this.key,
        JSON.stringify(normalized)
      );

      this.updateBadge();

      window.dispatchEvent(
        new CustomEvent('cart:updated', {
          detail: {
            items: normalized,
            count: this.count(),
            subtotal: this.subtotal()
          }
        })
      );

      return true;

    } catch (error) {
      console.error('Unable to save basket:', error);
      return false;
    }
  },

  add(product, qty = 1) {
    if (!product || typeof product !== 'object') {
      throw new Error('Invalid product.');
    }

    const productId = this.getProductId(product);

    if (!productId) {
      throw new Error('Product ID is missing.');
    }

    const price = Number(
      product.price_kes ?? product.price ?? 0
    );

    if (!Number.isFinite(price) || price < 0) {
      throw new Error('Invalid product price.');
    }

    const rawStock = Number(
      product.stock_qty ?? product.stock ?? 99
    );

    if (!Number.isFinite(rawStock) || rawStock < 0) {
      throw new Error('Invalid product stock.');
    }

    const stock = Math.floor(rawStock);

    if (stock < 1) {
      throw new Error(
        'This product is currently out of stock.'
      );
    }

    const quantity = Math.max(
      1,
      Math.floor(Number(qty) || 1)
    );

    const items = this.get();

    const existing = items.find(
      item => item.product_id === productId
    );

    if (existing) {
      existing.quantity = Math.min(
        existing.quantity + quantity,
        stock
      );

      existing.stock_qty = stock;
      existing.price_kes = price;

      existing.name =
        product.name ||
        product.product_name ||
        product.title ||
        existing.name;

      existing.image_url =
        product.image_url || existing.image_url;

    } else {
      items.push({
        product_id: productId,

        name:
          product.name ||
          product.product_name ||
          product.title ||
          'Unnamed product',

        price_kes: price,

        original_price_kes: Number(
          product.original_price_kes ??
          product.original_price ??
          price
        ),

        sale_active: !!product.sale_active,

        discount_percent: Number(
          product.discount_percent || 0
        ),

        image_url: product.image_url || '',

        slug: product.slug || '',

        stock_qty: stock,

        quantity: Math.min(quantity, stock)
      });
    }

    if (!this.save(items)) {
      throw new Error(
        'Unable to save this product to your basket.'
      );
    }

    return this.get();
  },

  updateQty(productId, quantity) {
    const id = String(productId);

    const requested = Math.max(
      1,
      Math.floor(Number(quantity) || 1)
    );

    const items = this.get();

    const item = items.find(
      product => product.product_id === id
    );

    if (!item) return false;

    const stock = Math.max(
      0,
      Number(item.stock_qty)
    );

    if (stock < 1) {
      return this.remove(id);
    }

    item.quantity = Math.min(
      requested,
      stock
    );

    return this.save(items);
  },

  remove(productId) {
    const id = String(productId);

    return this.save(
      this.get().filter(
        item => item.product_id !== id
      )
    );
  },

  clear() {
    return this.save([]);
  },

  count() {
    return this.get().reduce(
      (sum, item) => sum + Number(item.quantity || 0),
      0
    );
  },

  subtotal() {
    return this.get().reduce(
      (sum, item) =>
        sum +
        Number(item.price_kes || 0) *
        Number(item.quantity || 0),
      0
    );
  },

  totalItems() {
    return this.get().length;
  },

  updateBadge() {
    const count = this.count();

    document.querySelectorAll('.cart-count').forEach(el => {
      el.textContent = count;

      el.style.display = count
        ? 'inline-flex'
        : 'none';

      el.setAttribute(
        'aria-label',
        `${count} items in basket`
      );
    });
  }

};

window.Cart = Cart;


/* =========================================================
   UTILITY FUNCTIONS
   ========================================================= */

function formatKes(amount) {
  const value = Number(amount);

  return 'KES ' + (
    Number.isFinite(value) ? value : 0
  ).toLocaleString('en-KE', {
    maximumFractionDigits: 0
  });
}

function escapeHtml(value) {
  if (value == null) return '';

  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.formatKes = formatKes;
window.escapeHtml = escapeHtml;


/* =========================================================
   CROSS-TAB CART SYNCHRONIZATION
   ========================================================= */

window.addEventListener('storage', event => {
  if (event.key !== Cart.key) return;

  Cart.updateBadge();

  window.dispatchEvent(
    new CustomEvent('cart:updated', {
      detail: {
        items: Cart.get(),
        count: Cart.count(),
        subtotal: Cart.subtotal()
      }
    })
  );
});


/* =========================================================
   INITIALIZATION
   ========================================================= */

function initializeMawegoCart() {
  Cart.updateBadge();

  console.info(
    'Mawego Bookshop API and Cart initialized successfully.'
  );
}

if (document.readyState === 'loading') {
  document.addEventListener(
    'DOMContentLoaded',
    initializeMawegoCart,
    { once: true }
  );
} else {
  initializeMawegoCart();
}