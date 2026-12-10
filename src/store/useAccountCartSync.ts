// ============================================================================
// Saves the cart and wishlist to the signed-in user's account, so they follow
// the user to other browsers and devices.
//
// - Sign-in: load the saved lists and merge them with what is in this browser
//   (a cart built before signing in is kept). The merged result is saved back.
// - While signed in: every change is saved shortly after it happens.
// - Returning to the tab: pick up changes made on another device, unless this
//   tab has changes of its own that are not saved yet.
// - Sign-out is handled in AppProvider: it clears this browser's copy.
//
// The storefront keys products by `id`; the server by `slug`. Products the
// storefront doesn't know are skipped in both directions.
// ============================================================================

import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { CartItem } from "./store";
import { getAccessToken } from "../api/client";
import { savedCartService, type SavedCartItem } from "../api/services";
import { productIdFromSlug, productSlugFromId } from "../data/products";

const SAVE_DELAY_MS = 400;

const toServerCart = (cart: CartItem[]): SavedCartItem[] =>
  cart.flatMap((c) => {
    const slug = productSlugFromId(c.productId);
    return slug ? [{ slug, quantity: c.quantity }] : [];
  });
const fromServerCart = (items: SavedCartItem[]): CartItem[] =>
  items.flatMap((i) => {
    const productId = productIdFromSlug(i.slug);
    return productId ? [{ productId, quantity: i.quantity }] : [];
  });
const toServerWishlist = (ids: string[]) => ids.flatMap((id) => productSlugFromId(id) ?? []);
const fromServerWishlist = (slugs: string[]) => slugs.flatMap((s) => productIdFromSlug(s) ?? []);

// Order-insensitive fingerprints, to tell whether two lists hold the same thing.
const cartKey = (cart: CartItem[]) =>
  JSON.stringify(cart.map((c) => [c.productId, c.quantity]).sort());
const wishlistKey = (ids: string[]) => JSON.stringify([...ids].sort());

// Merge the account's saved cart with this browser's: every product from both,
// the larger quantity when a product is in both (so signing in twice on the
// same device doesn't double anything).
function mergeCarts(local: CartItem[], saved: CartItem[]): CartItem[] {
  const merged = saved.map((s) => ({ ...s }));
  for (const l of local) {
    const m = merged.find((s) => s.productId === l.productId);
    if (m) m.quantity = Math.max(m.quantity, l.quantity);
    else merged.push({ ...l });
  }
  return merged;
}
const mergeWishlists = (local: string[], saved: string[]) => [...new Set([...saved, ...local])];

type Args = {
  userId: string | null;
  cart: CartItem[];
  setCart: Dispatch<SetStateAction<CartItem[]>>;
  wishlist: string[];
  setWishlist: Dispatch<SetStateAction<string[]>>;
};

export function useAccountCartSync({ userId, cart, setCart, wishlist, setWishlist }: Args) {
  // Which user's saved lists have been loaded into this tab (null = not yet).
  const loadedFor = useRef<string | null>(null);
  // Fingerprints of what the server holds, as far as this tab knows.
  const savedCart = useRef<string | null>(null);
  const savedWishlist = useRef<string | null>(null);
  // Latest lists, for async code that must not use stale closures.
  const latest = useRef({ cart, wishlist });
  latest.current = { cart, wishlist };
  const currentUser = useRef(userId);
  currentUser.current = userId;

  const loadAndMerge = useCallback(async (uid: string) => {
    const [c, w] = await Promise.all([savedCartService.getCart(), savedCartService.getWishlist()]);
    if (currentUser.current !== uid) return; // signed out or switched user meanwhile
    const serverCart = fromServerCart(c.items);
    const serverWishlist = fromServerWishlist(w.slugs);
    savedCart.current = cartKey(serverCart);
    savedWishlist.current = wishlistKey(serverWishlist);
    loadedFor.current = uid;
    // If the merge adds anything from this browser, the save effects push it.
    setCart(mergeCarts(latest.current.cart, serverCart));
    setWishlist(mergeWishlists(latest.current.wishlist, serverWishlist));
  }, [setCart, setWishlist]);

  // Sign-in (or a restored session): load and merge.
  useEffect(() => {
    loadedFor.current = null;
    savedCart.current = null;
    savedWishlist.current = null;
    if (!userId || !getAccessToken()) return;
    loadAndMerge(userId).catch(() => { /* offline: retried when the tab is shown again */ });
  }, [userId, loadAndMerge]);

  // Save the cart after each change.
  useEffect(() => {
    if (!userId || loadedFor.current !== userId) return;
    const key = cartKey(cart);
    if (key === savedCart.current) return;
    const timer = setTimeout(() => {
      savedCartService.saveCart(toServerCart(cart))
        .then(() => { savedCart.current = key; })
        .catch(() => { /* retried on the next change or when the tab is shown again */ });
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [cart, userId]);

  // Save the wishlist after each change.
  useEffect(() => {
    if (!userId || loadedFor.current !== userId) return;
    const key = wishlistKey(wishlist);
    if (key === savedWishlist.current) return;
    const timer = setTimeout(() => {
      savedCartService.saveWishlist(toServerWishlist(wishlist))
        .then(() => { savedWishlist.current = key; })
        .catch(() => {});
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wishlist, userId]);

  // Returning to the tab: pick up changes made on other devices.
  useEffect(() => {
    if (!userId) return;
    const onVisible = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        if (loadedFor.current !== userId) { await loadAndMerge(userId); return; }
        const [c, w] = await Promise.all([savedCartService.getCart(), savedCartService.getWishlist()]);
        if (currentUser.current !== userId) return;
        const serverCart = fromServerCart(c.items);
        const serverWishlist = fromServerWishlist(w.slugs);
        // Adopt the server's copy only if this tab has nothing unsaved.
        if (cartKey(serverCart) !== savedCart.current && cartKey(latest.current.cart) === savedCart.current) {
          savedCart.current = cartKey(serverCart);
          setCart(serverCart);
        }
        if (wishlistKey(serverWishlist) !== savedWishlist.current && wishlistKey(latest.current.wishlist) === savedWishlist.current) {
          savedWishlist.current = wishlistKey(serverWishlist);
          setWishlist(serverWishlist);
        }
      } catch { /* offline: try again next time */ }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [userId, loadAndMerge, setCart, setWishlist]);
}
