import { useEffect, useState } from "react";
import { fetchProtectedFile } from "../api/client";
import { IconClose } from "./Icons";

// Shows a payment proof. Proofs on the server are private (admins and the
// order's customer only), so the file is downloaded with the user's login and
// shown from a temporary in-memory URL. Proofs kept only in this browser
// (data: URLs from checkout) are shown directly.
export function PaymentProofModal({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const isLocal = url.startsWith("data:");
  const [file, setFile] = useState<{ src: string; isPdf: boolean } | null>(
    isLocal ? { src: url, isPdf: url.startsWith("data:application/pdf") } : null
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isLocal) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchProtectedFile(url)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setFile({ src: objectUrl, isPdf: blob.type === "application/pdf" });
      })
      .catch((e) => { if (!cancelled) setError(e?.message || "Couldn't load the payment proof."); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, isLocal]);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl p-4 max-w-xl w-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-3">
          <h4 className="font-semibold">{title}</h4>
          <button onClick={onClose} aria-label="Close"><IconClose/></button>
        </div>
        {error ? (
          <p className="bg-[#F5F5F5] rounded-xl p-8 text-center text-sm text-gray-600">{error}</p>
        ) : !file ? (
          <p className="bg-[#F5F5F5] rounded-xl p-8 text-center text-sm text-gray-500">Loading payment proof…</p>
        ) : file.isPdf ? (
          <div className="space-y-2">
            <iframe src={file.src} title="Payment proof" className="w-full h-[70vh] rounded-xl border border-gray-100"/>
            <a href={file.src} target="_blank" rel="noopener" className="text-xs text-[#4A0E16] underline">Open in a new tab</a>
          </div>
        ) : (
          <img src={file.src} className="w-full max-h-[75vh] object-contain rounded-xl" alt="Payment proof"/>
        )}
      </div>
    </div>
  );
}
