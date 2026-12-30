'use client';

import { useEffect, useRef } from 'react';

/**
 * `fn`-ийг зөвхөн хуудас харагдаж байх үед `intervalMs` тутам, мөн хуудас буцаж
 * харагдах мөчид дуудна. Supabase Realtime `postgres_changes`-ийг орлоно:
 * Free/Nano instance-д Realtime-ийн холболтууд + WAL decoding нь санах ой/swap-ийг
 * дарамталж байсан (docs/disk-io-audit-2026-11-01.local.md).
 * Өмнөх дуудлага дуусаагүй бол дараагийнхыг алгасна.
 * Апп руу буцаж ирэхэд шууд дуудна, гэхдээ сүүлийн дуудлагаас хойш
 * `minGapMs` өнгөрөөгүй бол алгасна — аппаа сэлгэх бүрт query давтагдахгүй.
 */
export function useVisiblePolling(fn: () => unknown | Promise<unknown>, intervalMs: number, enabled = true) {
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    if (!enabled) return;
    let busy = false;
    let lastRun = 0;
    const minGapMs = Math.min(intervalMs, 30_000);
    const tick = async (force = false) => {
      if (busy || document.visibilityState !== 'visible') return;
      if (!force && Date.now() - lastRun < minGapMs) return;
      busy = true;
      lastRun = Date.now();
      try { await fnRef.current(); } catch { /* сүлжээгүй — дараагийн удаа */ } finally { busy = false; }
    };
    const timer = setInterval(() => tick(true), intervalMs);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs, enabled]);
}
