'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  apiFetch,
  clearStoredTokens,
  getGuestCartSession,
  getStoredTokens,
  setStoredTokens,
} from '@/lib/api';

export type UserRole =
  | 'customer'
  | 'seller'
  | 'warehouse_operator'
  | 'support_agent'
  | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  sellerId?: string;
}

export interface CartItem {
  cart_item_id: string;
  variant_id: string;
  quantity: number;
  sku: string;
  variant_title: string;
  price_cents: number;
  product_id: string;
  product_title: string;
  product_slug: string;
  image_url: string;
  seller_name: string;
  available_stock: number;
}

export interface CartResponse {
  cartId: string | null;
  items: CartItem[];
  promoCode: string | null;
  pricing: {
    currency: string;
    subtotal_cents: number;
    discount_cents: number;
    shipping_cents: number;
    tax_cents: number;
    total_cents: number;
    promotion_applied: boolean;
    promotion_reason: string;
  };
}

interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  user: AuthUser | null;
  authLoading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    accountType: 'customer' | 'seller';
    storeName?: string;
    taxId?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  cart: CartResponse | undefined;
  cartCount: number;
  addToCart: (variantId: string, quantity?: number) => Promise<void>;
  refreshCart: () => void;
  notify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function AppStateProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
      const id = Math.random().toString(36).slice(2);
      setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  useEffect(() => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setAuthLoading(false);
      return;
    }
    apiFetch<{ user: AuthUser }>('/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => clearStoredTokens())
      .finally(() => setAuthLoading(false));
  }, []);

  const cartQuery = useQuery({
    queryKey: ['cart', user?.id ?? 'guest'],
    queryFn: () => apiFetch<CartResponse>('/cart'),
    staleTime: 10_000,
  });

  const refreshCart = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['cart'] });
  }, [qc]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiFetch<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email,
          password,
          guestSessionToken: getGuestCartSession(),
        }),
      });
      setStoredTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
      refreshCart();
      return res.user;
    },
    [refreshCart]
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      fullName: string;
      accountType: 'customer' | 'seller';
      storeName?: string;
      taxId?: string;
    }) => {
      const res = await apiFetch<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/auth/register', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify(payload),
      });
      setStoredTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
      refreshCart();
      return res.user;
    },
    [refreshCart]
  );

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Ignore network errors on logout
    }
    clearStoredTokens();
    setUser(null);
    refreshCart();
    notify('Signed out cleanly', 'info');
  }, [notify, refreshCart]);

  const addToCart = useCallback(
    async (variantId: string, quantity = 1) => {
      await apiFetch<CartResponse>('/cart/items', {
        method: 'POST',
        body: JSON.stringify({ variantId, quantity }),
      });
      refreshCart();
      notify('Added to bag', 'success');
    },
    [notify, refreshCart]
  );

  const cartCount =
    cartQuery.data?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  return (
    <AppContext.Provider
      value={{
        user,
        authLoading,
        login,
        register,
        logout,
        cart: cartQuery.data,
        cartCount,
        addToCart,
        refreshCart,
        notify,
      }}
    >
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-4 py-3 text-sm font-medium shadow-lg transition-all ${
                t.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : t.tone === 'success'
                  ? 'bg-ink text-canvas border-ink'
                  : 'bg-surface text-ink border-hairline'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </AppContext.Provider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AppStateProvider>{children}</AppStateProvider>
    </QueryClientProvider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside Providers');
  return ctx;
}
