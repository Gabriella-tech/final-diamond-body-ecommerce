// ============================================================================
// Diamond Body — API Service Layer
// Typed convenience functions for every backend endpoint.
// Use these in components instead of raw apiFetch() calls.
// ============================================================================

import { api } from "./client";
import type { Product } from "../data/products";
import type { Nation } from "../data/nations";
import type { PickupStation } from "../data/pickupStations";
import type { User, Role } from "../store/store";

// ---------- Auth ----------

export type LoginPayload = { email: string; password: string };
export type RegisterPayload = { email: string; password: string; fullName: string; phone?: string; nationId?: string; envoyId?: string; rank?: string; referralCode?: string };
export type AuthResult = { user: UserDto; accessToken: string; refreshToken: string };
export type UserDto = {
  id: string; email: string; fullName: string; phone?: string; role: string; status: string; emailVerified: boolean;
  nationId?: string; nationCode?: string | null; nationName?: string | null; rank?: string | null; envoyId?: string | null;
  referralCode?: string | null; mustChangePassword?: boolean; createdAt: string;
};

/** The storefront's user from the API's. Nations are known by code (NTN001). */
export function toAppUser(u: UserDto): User {
  const role: Role =
    u.role === "NATION_LEADER" ? "nation" :
    u.role === "ENVOY" ? "envoy" :
    u.role === "SUPER_ADMIN" ? "super_admin" :
    u.role === "ADMIN" ? "admin" : "customer";
  return {
    id: u.id, name: u.fullName, email: u.email, phone: u.phone, role,
    emailVerified: u.emailVerified, addresses: [],
    nationId: u.nationCode || undefined, nationName: u.nationName || undefined,
    rank: u.rank || undefined, envoyId: u.envoyId || undefined,
    referralCode: u.referralCode || undefined, mustChangePassword: !!u.mustChangePassword,
  };
}

export const authService = {
  login: (body: LoginPayload) => api.post<AuthResult>("/api/v1/auth/login", body),
  register: (body: RegisterPayload) => api.post<{ user: UserDto }>("/api/v1/auth/register", body),
  refresh: (refreshToken: string) => api.post<{ accessToken: string; refreshToken: string }>("/api/v1/auth/refresh", { refreshToken }),
  logout: (refreshToken: string) => api.post("/api/v1/auth/logout", { refreshToken }),
  me: () => api.get<{ user: UserDto }>("/api/v1/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) => api.post("/api/v1/auth/change-password", { currentPassword, newPassword }),
  forgotPassword: (email: string) => api.post("/api/v1/auth/forgot-password", { email }),
  resetPassword: (userId: string, token: string, newPassword: string) => api.post("/api/v1/auth/reset-password", { userId, token, newPassword }),
};

// ---------- Products ----------

export const productService = {
  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return api.get<{ items: Product[]; meta: { pagination: { total: number; page: number; limit: number; totalPages: number } } }>(`/api/v1/products${qs}`);
  },
  featured: () => api.get<Product[]>("/api/v1/products/featured"),
  bestSellers: () => api.get<Product[]>("/api/v1/products/best-sellers"),
  getBySlug: (slug: string) => api.get<Product>(`/api/v1/products/${slug}`),
  categories: () => api.get<{ id: string; slug: string; name: string; icon?: string; _count?: { products: number } }[]>("/api/v1/products/categories"),
};

// ---------- Nations ----------

export const nationService = {
  list: () => api.get<Nation[]>("/api/v1/nations"),
  getBySlug: (slug: string) => api.get<Nation>(`/api/v1/nations/slug/${slug}`),
};

// ---------- Pickup Stations ----------

export const pickupStationService = {
  list: () => api.get<PickupStation[]>("/api/v1/pickup-stations"),
};

// ---------- Orders ----------

export type CreateOrderPayload = {
  customerName: string; email: string; phone: string;
  nationSlug?: string; referralCode?: string;
  deliveryMethod: "HOME_DELIVERY" | "PICKUP_STATION";
  shippingStreet?: string; shippingCity?: string; shippingState?: string;
  pickupStationId?: string; shippingFee?: number; discount?: number;
  promoCode?: string; paymentMethod: "BANK_TRANSFER";
  items: { productId: string; quantity: number }[];
  ref?: string;              // referral ID from a member's link
};

export const orderService = {
  create: (body: CreateOrderPayload) =>
    api.post<{ id: string; orderNumber: string; proofUploadToken?: string } & Record<string, unknown>>("/api/v1/orders", body),
  // uploadToken: the pass returned when the order was placed (needed for guests).
  uploadProof: (orderId: string, file: File, uploadToken?: string) => {
    const fd = new FormData();
    fd.append("proof", file);
    return api.upload(
      `/api/v1/orders/${orderId}/payment-proof`,
      fd,
      uploadToken ? { "X-Upload-Token": uploadToken } : undefined
    );
  },
  myOrders: (page = 1, limit = 10) => api.get(`/api/v1/members/me/orders?page=${page}&limit=${limit}`),
  myOrderDetail: (id: string) => api.get(`/api/v1/members/me/orders/${id}`),
};

// ---------- Cart & wishlist (saved to the signed-in user's account) ----------
// Items are keyed by product slug, the key the server uses.

export type SavedCartItem = { slug: string; quantity: number };

export const savedCartService = {
  getCart: () => api.get<{ items: SavedCartItem[] }>("/api/v1/members/me/cart"),
  saveCart: (items: SavedCartItem[]) => api.put<{ items: SavedCartItem[] }>("/api/v1/members/me/cart", { items }),
  getWishlist: () => api.get<{ slugs: string[] }>("/api/v1/members/me/wishlist"),
  saveWishlist: (slugs: string[]) => api.put<{ slugs: string[] }>("/api/v1/members/me/wishlist", { slugs }),
};

// ---------- Admin ----------

export const adminService = {
  dashboard: () => api.get("/api/v1/admin/dashboard"),
  orders: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return api.get(`/api/v1/admin/orders${qs}`);
  },
  updateOrderStatus: (id: string, body: { status?: string; trackingNumber?: string }) => api.patch(`/api/v1/admin/orders/${id}/status`, body),
  reviewProof: (id: string, action: "APPROVE" | "REJECT", rejectionReason?: string) => api.patch(`/api/v1/admin/payment-proofs/${id}`, { action, rejectionReason }),
  nations: () => api.get("/api/v1/admin/nations"),
  updateNation: (id: string, body: Record<string, unknown>) => api.patch(`/api/v1/admin/nations/${id}`, body),
  leaders: () => api.get("/api/v1/admin/leaders"),
  createLeader: (body: Record<string, unknown>) => api.post("/api/v1/admin/leaders", body),
  updateLeader: (id: string, body: Record<string, unknown>) => api.patch(`/api/v1/admin/leaders/${id}`, body),
  setLeaderStatus: (id: string, status: string) => api.patch(`/api/v1/admin/leaders/${id}/status`, { status }),
  resetLeaderPassword: (id: string, newPassword?: string) => api.post(`/api/v1/admin/leaders/${id}/reset-password`, { newPassword }),
  deleteLeader: (id: string) => api.delete(`/api/v1/admin/leaders/${id}`),
  pickupStations: () => api.get("/api/v1/admin/pickup-stations"),
  createPickupStation: (body: Record<string, unknown>) => api.post("/api/v1/admin/pickup-stations", body),
  updatePickupStation: (id: string, body: Record<string, unknown>) => api.patch(`/api/v1/admin/pickup-stations/${id}`, body),
  deletePickupStation: (id: string) => api.delete(`/api/v1/admin/pickup-stations/${id}`),
};
// ---------- Diamond Project network: referrals, notifications, teams ----------

export type RegistrationOptions = {
  nations: { id: string; code: string; slug: string; name: string }[];
  envoys: { id: string; name: string; nationId: string | null }[];
  ranks: string[];
};
export type ReferralStats = {
  referralCode: string | null; clicks: number; clicks7d: number; orders: number;
  salesPaid: number; salesAll: number;
  recentOrders: { id: string; orderNumber: string; customerName: string; total: string; status: string; paymentStatus: string; createdAt: string }[];
};
export type AppNotification = { id: string; type: string; title: string; body?: string | null; readAt?: string | null; createdAt: string };
export type TeamMember = {
  id: string; fullName: string; email: string; phone?: string | null; rank?: string | null; referralCode?: string | null;
  status: string; orders: number; sales: number; salesPaid: number; clicks: number;
};
export type TeamReport = {
  totals: { members: number; activeSellers: number; orders: number; sales: number; salesPaid: number; clicks: number };
  byRank: Record<string, number>;
  members: TeamMember[];
};
export type EnvoyRow = { id: string; name: string; isActive: boolean; isG8Leader: boolean; members: number; sellers: number; orders: number; sales: number; salesPaid: number };

export const networkService = {
  registrationOptions: () => api.get<RegistrationOptions>("/api/v1/network/registration-options"),
  referralClick: (code: string, path: string) => api.post<{ counted: boolean }>("/api/v1/network/referral-click", { code, path }),
  setReferralCode: (code: string) => api.put<{ referralCode: string }>("/api/v1/network/me/referral-code", { code }),
  myReferrals: () => api.get<ReferralStats>("/api/v1/network/me/referrals"),
  notifications: () => api.get<{ items: AppNotification[]; unread: number }>("/api/v1/network/me/notifications"),
  markRead: () => api.post("/api/v1/network/me/notifications/read", {}),
  envoyOverview: () => api.get<{ envoy: { id: string; name: string; nation: string | null } } & TeamReport>("/api/v1/network/envoy/overview"),
  leaderEnvoys: () => api.get<EnvoyRow[]>("/api/v1/leader/envoys"),
};
