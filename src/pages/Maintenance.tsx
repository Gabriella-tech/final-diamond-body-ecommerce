import { useEffect } from "react";
import { BUSINESS } from "../data/settings";

// Full-screen "under maintenance" page. Shown instead of the whole site when
// VITE_MAINTENANCE_MODE=true is set at build time (see App.tsx).
export function Maintenance() {
  useEffect(() => {
    const previous = document.title;
    document.title = `${BUSINESS.name} — Under Maintenance`;
    return () => { document.title = previous; };
  }, []);

  const whatsapp = `https://wa.me/${BUSINESS.phoneRaw}`;

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#4A0E16] text-white px-6 py-16">
      <div className="max-w-xl w-full text-center animate-fade-up">
        <p className="text-xs font-semibold tracking-[0.3em] uppercase text-white/60 mb-6">
          {BUSINESS.name}
        </p>

        <div className="mx-auto mb-8 h-20 w-20 rounded-full border border-white/20 flex items-center justify-center animate-float">
          <svg viewBox="0 0 24 24" className="h-9 w-9 text-white/90" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" />
          </svg>
        </div>

        <h1 className="font-display text-4xl sm:text-5xl font-bold mb-4">
          We'll be back shortly
        </h1>
        <p className="text-white/75 text-base sm:text-lg leading-relaxed mb-10">
          Our website is undergoing scheduled maintenance to serve you better.
          Thank you for your patience. You can still reach us to place an order or ask a question.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a
            href={whatsapp}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center rounded-full bg-white text-[#4A0E16] font-semibold px-6 py-3 hover:bg-white/90 transition"
          >
            Chat on WhatsApp
          </a>
          <a
            href={BUSINESS.mailto}
            className="inline-flex items-center justify-center rounded-full border border-white/40 font-semibold px-6 py-3 hover:bg-white/10 transition"
          >
            Email us
          </a>
        </div>

        <p className="mt-10 text-sm text-white/50">
          {BUSINESS.phone} · {BUSINESS.email}
        </p>
      </div>
    </main>
  );
}
