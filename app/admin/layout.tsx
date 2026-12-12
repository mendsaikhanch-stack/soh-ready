'use client';

import { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import HotolLogo from '@/app/components/HotolLogo';
import PWAInstallPrompt from '@/app/components/PWAInstallPrompt';
import { isBankSmsEnabled } from '@/app/lib/bank-sms/enabled';
import { isWorkPlanEnabled } from '@/app/lib/work-plan/shared';
import { supabase } from '@/app/lib/supabase';
import { clearAdminSokhIdCache } from '@/app/lib/admin-config';
import Image from 'next/image';
import { DEMO_BLOCKED_PREFIXES } from '@/app/lib/demo-admin';

const navItems = [
  { icon: '📊', label: 'Хянах самбар', href: '/admin' },
  { icon: '🧠', label: 'AI туслах', href: '/admin/ai' },
  { icon: '⚙️', label: 'Автомат дүрэм', href: '/admin/workflows' },
  { icon: '📥', label: 'Review queue', href: '/admin/workflows/runs' },
  { icon: '👥', label: 'Оршин суугчид', href: '/admin/residents' },
  { icon: '💰', label: 'Төлбөр', href: '/admin/payments' },
  { icon: '🏦', label: 'Хураамж хүлээн авах данс', href: '/admin/bank-account' },
  { icon: '📲', label: 'Банкны SMS гүйлгээ', href: '/admin/bank-sms' },
  { icon: '📄', label: 'И-биллинг', href: '/admin/e-billing' },
  { icon: '📢', label: 'Зарлал', href: '/admin/announcements' },
  { icon: '🔧', label: 'Засвар', href: '/admin/maintenance' },
  { icon: '📋', label: 'Тайлан', href: '/admin/reports' },
  { icon: '📝', label: 'Гомдол / Санал', href: '/admin/complaints' },
  { icon: '📊', label: 'Ашиглалт', href: '/admin/utilities' },
  { icon: '👷', label: 'Ажилчид', href: '/admin/staff' },
  { icon: '💵', label: 'Цалин', href: '/admin/payroll' },
  { icon: '🚨', label: 'Яаралтай', href: '/admin/emergency' },
  { icon: '🗳', label: 'Санал хураалт', href: '/admin/polls' },
  { icon: '⚖️', label: 'Цахим ТУЗ', href: '/admin/board' },
  { icon: '🏛', label: 'Гишүүдийн хурал', href: '/admin/meetings' },
  { icon: '📅', label: 'Ажлын төлөвлөгөө', href: '/admin/work-plan' },
  { icon: '💬', label: 'Мессеж', href: '/admin/messages' },
  { icon: '🏪', label: 'Хөрш маркет', href: '/admin/marketplace' },
  { icon: '🚩', label: 'Мэдээлсэн контент', href: '/admin/moderation' },
  { icon: '🏢', label: 'Зай захиалга', href: '/admin/booking' },
  { icon: '💰', label: 'Санхүү', href: '/admin/finance' },
  { icon: '📦', label: 'Илгээмж', href: '/admin/packages' },
  { icon: '🏪', label: 'Дэлгүүр & Автомат', href: '/admin/shops' },
  { icon: '🚗', label: 'Зогсоол', href: '/admin/parking' },
  { icon: '📹', label: 'Камер (CCTV)', href: '/admin/cctv' },
  { icon: '📤', label: 'Файл импорт', href: '/admin/import' },
  { icon: '📚', label: 'СӨХ Directory', href: '/admin/directory' },
  { icon: '📈', label: 'Эрэлт', href: '/admin/demand' },
  { icon: '🛗', label: 'Лифт засвар', href: '/admin/elevator' },
  { icon: '🎨', label: 'Брэнд тохиргоо', href: '/admin/branding' },
  { icon: '🎛', label: 'Үйлчилгээ тохиргоо', href: '/admin/features' },
  { icon: '🔑', label: 'Миний нэвтрэлт', href: '/admin/settings' },
];

const infoItems = [
  { icon: '📄', label: 'Үйлчилгээний гэрээ', href: '/admin/contract' },
  { icon: '📚', label: 'СӨХ-ийн зөвлөгөө', href: '/admin/advice' },
  { icon: '❓', label: 'Тусламж', href: '/help' },
  { icon: '📄', label: 'Үйлчилгээний нөхцөл', href: '/terms/admin' },
  { icon: '🔒', label: 'Нууцлалын бодлого', href: '/privacy' },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [orgLogo, setOrgLogo] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('');
  // Танилцуулгын демо эрх — зөвхөн харах. Цэс, мэдэгдлийг үүгээр тохируулна.
  const [isDemo, setIsDemo] = useState(false);
  const [sokhId, setSokhId] = useState(0);

  // Админ PWA manifest солих
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]');
    if (link) link.setAttribute('href', '/manifest-admin.json');
    const meta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (meta) meta.setAttribute('content', 'Хотол Удирдлага');
    document.title = 'Хотол Удирдлага';
    return () => {
      if (link) link.setAttribute('href', '/manifest.json');
      if (meta) meta.setAttribute('content', 'Хотол');
    };
  }, []);

  useEffect(() => {
    checkAuth();
  }, []);

  // Нэвтэрсэн СӨХ-ийн нэр, лого. Өмнө нь шүүлтүүргүй .limit(1) байсан тул
  // баазын ЭХНИЙ СӨХ-ийн (өөр СӨХ) нэрийг авдаг байв.
  useEffect(() => {
    if (!authed || !sokhId) return;
    let alive = true;
    supabase
      .from('sokh_organizations')
      .select('name, logo_url')
      .eq('id', sokhId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        setOrgLogo(data.logo_url || null);
        setOrgName(data.name || '');
      });
    return () => { alive = false; };
  }, [authed, sokhId]);

  // Өөр таб дээр өөр СӨХ-өөр нэвтэрсэн бол (cookie нь бүх табд нэг) энэ таб
  // хуучин СӨХ-ийн өгөгдөлтэй үлдэнэ. Таб руу буцаж ирэхэд шалгаад дахин ачаална.
  useEffect(() => {
    if (!authed || !sokhId) return;
    const onVisible = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const data = await (await fetch('/api/auth/check?type=admin')).json();
        if (data.authenticated === true && Number(data.sokhId) !== sokhId) window.location.reload();
      } catch { /* сүлжээгүй — дараагийн удаа шалгана */ }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [authed, sokhId]);

  const checkAuth = async () => {
    try {
      const res = await fetch('/api/auth/check?type=admin');
      const data = await res.json();
      setAuthed(data.authenticated);
      setIsDemo(data.demo === true);
      setSokhId(Number(data.sokhId) || 0);
    } catch {
      setAuthed(false);
    }
    setChecking(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, type: 'admin' }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        // Бүтэн дахин ачаална: өмнөх СӨХ-ийн санах ойд үлдсэн дугаар, өгөгдөл
        // шинэ СӨХ-ийн дэлгэцэд холилдох ёсгүй (Сэргэлэн ↔ ICTown, 2026-12-12).
        clearAdminSokhIdCache();
        window.location.reload();
        return;
      } else {
        setError(data.error || 'Нэвтрэх нэр эсвэл нууц үг буруу');
      }
    } catch {
      setError('Сервертэй холбогдож чадсангүй');
    }

    setLoading(false);
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'admin' }),
    });
    clearAdminSokhIdCache();
    window.location.reload();
  };

  // Демо эрхэд нээгдэхгүй цэсийг харуулахгүй — дарахад л буцаагдана
  // Банкны SMS — зөвхөн асаалттай СӨХ-д (app/lib/bank-sms/enabled.ts)
  const visibleNavItems = navItems
    .filter((item) => item.href !== '/admin/bank-sms' || isBankSmsEnabled(sokhId))
    // Ажлын төлөвлөгөө — туршилтын СӨХ-д л (app/lib/work-plan/shared.ts)
    .filter((item) => item.href !== '/admin/work-plan' || isWorkPlanEnabled(sokhId))
    .filter((item) => !isDemo || !DEMO_BLOCKED_PREFIXES.some((prefix) => item.href.startsWith(prefix)));

  if (checking) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <p className="text-gray-400">Ачаалж байна...</p>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-sm mx-4">
          <div className="text-center mb-6">
            <div className="flex justify-center mb-2"><HotolLogo size={144} showText={false} /></div>
            <h1 className="text-xl font-bold">Хотол Админ</h1>
            <p className="text-sm text-gray-500 mt-1">Удирдлагын панелд нэвтрэх</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">Нэвтрэх нэр</label>
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Нэвтрэх нэр"
                className="w-full border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                autoFocus
                autoComplete="username"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">Нууц үг</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                autoComplete="current-password"
              />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-600 text-sm p-3 rounded-xl">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-blue-600 text-white py-3 rounded-xl font-semibold hover:bg-blue-700 transition disabled:opacity-50"
            >
              {loading ? 'Нэвтэрч байна...' : 'Нэвтрэх'}
            </button>
          </form>

          <div className="mt-4 p-3 bg-gray-50 rounded-xl">
            <p className="text-xs text-gray-500 text-center">
              🔒 Нэвтрэлт серверээр хамгаалагдсан
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 flex">
      <aside className="w-56 bg-gray-900 text-white flex-shrink-0 min-h-screen flex flex-col">
        <div className="p-4 border-b border-gray-700">
          {orgLogo ? (
            <div className="flex items-center gap-2">
              <Image src={orgLogo} alt={orgName} width={40} height={40} className="w-10 h-10 rounded-lg object-contain" />
              <div>
                <p className="text-sm font-bold text-white truncate">{orgName}</p>
                <p className="text-xs text-gray-400">Удирдлагын панел</p>
              </div>
            </div>
          ) : (
            <>
              <HotolLogo size={84} textColor="text-white" />
              {orgName && <p className="text-sm font-bold text-white mt-1 truncate">{orgName}</p>}
              <p className="text-xs text-gray-400 mt-1">Удирдлагын панел</p>
            </>
          )}
        </div>
        <nav className="p-2 flex-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const isActive = pathname === item.href;
            return (
              <button
                key={item.href}
                onClick={() => router.push(item.href)}
                className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm text-left mb-0.5 transition ${
                  isActive ? 'bg-blue-600 text-white' : 'text-gray-300 hover:bg-gray-800'
                }`}
              >
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="mt-4 pt-3 border-t border-gray-800">
            <p className="px-3 mb-1 text-[10px] uppercase tracking-wider text-gray-500">Мэдээлэл</p>
            {infoItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <button
                  key={item.href}
                  onClick={() => router.push(item.href)}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-left mb-0.5 transition ${
                    isActive ? 'bg-blue-600 text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
                  }`}
                >
                  <span>{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
        <div className="p-3 border-t border-gray-700">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-gray-400 hover:bg-gray-800 hover:text-white transition"
          >
            <span>🚪</span>
            <span>Гарах</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto">
        {isDemo && (
          <div className="bg-amber-50 border-b border-amber-200 px-5 py-2.5 text-sm text-amber-900">
            <b>Танилцуулгын горим.</b> Энэ бол жишээ өгөгдөл бүхий туршилтын СӨХ — зөвхөн
            харах боломжтой, хийсэн өөрчлөлт хадгалагдахгүй.
          </div>
        )}
        {children}
      </main>
      <PWAInstallPrompt appName="Хотол Удирдлага" />
    </div>
  );
}
