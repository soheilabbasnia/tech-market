const TOKEN_KEY = 'techmarket_jwt';
const USER_KEY = 'techmarket_admin_user';
const API_BASE_KEY = 'techmarket_api_base';

export function getApiBase() {
  const stored = localStorage.getItem(API_BASE_KEY);
  if (stored && stored.trim()) {
    return stored.trim().replace(/\/+$/, '');
  }
  return window.location.origin;
}

export function setApiBase(url) {
  if (url && url.trim()) {
    localStorage.setItem(API_BASE_KEY, url.trim().replace(/\/+$/, ''));
  } else {
    localStorage.removeItem(API_BASE_KEY);
  }
}

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getAdminUser() {
  return sessionStorage.getItem(USER_KEY);
}

export function setSession(token, username) {
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(USER_KEY, username);
}

export function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
}

export async function apiRequest(path, options = {}, onUnauthorized) {
  const token = getToken();
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${getApiBase()}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && onUnauthorized) {
    clearSession();
    onUnauthorized();
    throw new Error('نشست شما منقضی شده است. لطفاً دوباره وارد شوید.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `خطای سرور (${res.status})`);
  }
  return data;
}

export async function fetchReceiptBlobUrl(orderId, onUnauthorized) {
  const token = getToken();
  const res = await fetch(`${getApiBase()}/api/admin/orders/${orderId}/receipt`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (res.status === 401 && onUnauthorized) {
    clearSession();
    onUnauthorized();
    throw new Error('نشست شما منقضی شده است.');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'خطا در دریافت تصویر رسید');
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
