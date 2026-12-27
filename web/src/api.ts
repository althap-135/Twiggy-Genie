import type {
  CartSummary,
  ChatMessage,
  DishSummary,
  GenieContext,
  OrderPreviewSummary,
  OrderSummary,
  RestaurantSummary,
  ToolTrace,
  UserProfile,
} from './types';

const TOKEN_KEY = 'twiggy_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message ?? `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { code?: string };
    err.code = data?.error?.code;
    throw err;
  }
  return data as T;
}

export const api = {
  signup: (body: {
    email: string;
    password: string;
    name: string;
    city: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) => request<{ token: string; user: UserProfile }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),

  createGuestToken: (body: { diet: string; allergens: string[]; city: string; budget: number }) =>
    request<{ token: string; user: UserProfile }>('/api/eval/token', { method: 'POST', body: JSON.stringify(body) }),

  me: () => request<{ user: UserProfile }>('/api/auth/me'),

  updateProfile: (patch: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>) =>
    request<{ user: UserProfile }>('/api/auth/profile', { method: 'PUT', body: JSON.stringify(patch) }),

  getRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return request<{ restaurants: RestaurantSummary[]; total_matched: number }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string, safeOnly = false) =>
    request<{ restaurant: RestaurantSummary; dishes: DishSummary[]; filtered_out_count: number }>(
      `/api/restaurants/${restaurantId}/menu?safe_only=${safeOnly}`
    ),

  getCart: () => request<{ cart: CartSummary }>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1) =>
    request<{ cart: CartSummary }>('/api/cart/items', { method: 'POST', body: JSON.stringify({ dish_id, quantity }) }),

  updateCartItem: (dishId: string, quantity: number) =>
    request<{ cart: CartSummary }>(`/api/cart/items/${dishId}`, {
      method: 'PUT',
      body: JSON.stringify({ quantity }),
    }),

  removeFromCart: (dishId: string) =>
    request<{ cart: CartSummary }>(`/api/cart/items/${dishId}`, { method: 'DELETE' }),

  clearCart: () => request<{ cart: CartSummary }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<{ preview: OrderPreviewSummary }>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    request<{ order: OrderSummary }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  getOrders: () => request<{ orders: OrderSummary[] }>('/api/orders'),

  cancelOrder: (orderId: string) =>
    request<{ order: OrderSummary }>(`/api/orders/${orderId}/cancel`, { method: 'POST' }),

  getGenieContext: () => request<GenieContext>('/api/genie/context'),

  getChatHistory: () => request<{ messages: ChatMessage[] }>('/api/genie/history'),

  clearChatHistory: () => request<{ ok: boolean }>('/api/genie/history', { method: 'DELETE' }),
};

export async function streamGenieChat(
  message: string,
  handlers: {
    onToken: (text: string) => void;
    onToolStart: (ev: { id: string; name: string; args: Record<string, unknown> }) => void;
    onToolEnd: (trace: ToolTrace) => void;
    onCart: (cart: CartSummary) => void;
    onOrderPlaced: (orderId: string) => void;
    onError: (msg: string) => void;
  }
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/genie/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Stream failed');
    handlers.onError(errText);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const block of parts) {
      let eventType = 'message';
      let dataLine = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        const payload = JSON.parse(dataLine);
        if (eventType === 'token') handlers.onToken(payload.text ?? '');
        else if (eventType === 'tool_start') handlers.onToolStart(payload);
        else if (eventType === 'tool_end') handlers.onToolEnd(payload.trace);
        else if (eventType === 'cart') handlers.onCart(payload.cart);
        else if (eventType === 'order_placed') handlers.onOrderPlaced(payload.orderId);
        else if (eventType === 'error') handlers.onError(payload.message ?? 'Error');
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
