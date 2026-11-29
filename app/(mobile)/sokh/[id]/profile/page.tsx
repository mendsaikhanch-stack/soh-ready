'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/app/lib/auth-context';

const RESIDENT_TYPES = [
  { value: 'owner', label: 'Эзэмшигч' },
  { value: 'tenant', label: 'Түрээслэгч' },
  { value: 'family', label: 'Гэр бүлийн гишүүн' },
];

export default function ProfilePage() {
  const params = useParams();
  const router = useRouter();
  const { profile, user, session } = useAuth();

  const [name, setName] = useState(profile?.name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [residentType, setResidentType] = useState(profile?.resident_type || '');
  const [householdSize, setHouseholdSize] = useState(profile?.household_size ? String(profile.household_size) : '');
  const [moveInDate, setMoveInDate] = useState(profile?.move_in_date || '');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  // ТУЗ / Хяналтын зөвлөлийн гишүүн бол профайл дээр ялгарч харагдана
  const [council, setCouncil] = useState<{
    council: 'board' | 'audit'; position: string | null; unread: number; pending: number;
  } | null>(null);
  useEffect(() => {
    if (!session?.access_token) return;
    let cancelled = false;
    fetch(`/api/council?sokhId=${params.id}&view=summary`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (cancelled || !d?.member) return;
        setCouncil({
          council: d.council === 'audit' ? 'audit' : 'board',
          position: d.position || null,
          unread: Number(d.unread_reports) || 0,
          pending: Number(d.pending_votes) || 0,
        });
      })
      .catch(() => { /* гишүүн биш гэж үзнэ */ });
    return () => { cancelled = true; };
  }, [session?.access_token, params.id]);

  // Нууц үг солих
  const [showPw, setShowPw] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwSuccess, setPwSuccess] = useState(false);

  const handleChangePassword = async () => {
    setPwError('');
    setPwSuccess(false);
    if (newPw.length < 6) {
      setPwError('Шинэ нууц үг 6-гаас доошгүй тэмдэгт байна');
      return;
    }
    if (newPw !== newPw2) {
      setPwError('Шинэ нууц үг хоёр удаа ижил байх ёстой');
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch('/api/residents/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ currentPassword: curPw, newPassword: newPw }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwError(data.error || 'Алдаа гарлаа');
      } else {
        setPwSuccess(true);
        setCurPw('');
        setNewPw('');
        setNewPw2('');
      }
    } catch {
      setPwError('Сервертэй холбогдож чадсангүй');
    }
    setPwSaving(false);
  };

  const hasChanges =
    name !== (profile?.name || '') ||
    phone !== (profile?.phone || '') ||
    residentType !== (profile?.resident_type || '') ||
    householdSize !== (profile?.household_size ? String(profile.household_size) : '') ||
    moveInDate !== (profile?.move_in_date || '');

  const handleSave = async () => {
    if (!profile || !hasChanges) return;
    setSaving(true);
    setError('');
    setSuccess(false);

    try {
      const res = await fetch('/api/residents/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          residentId: profile.id,
          name: name.trim(),
          phone: phone.trim(),
          resident_type: residentType || null,
          household_size: householdSize || null,
          move_in_date: moveInDate || null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Алдаа гарлаа');
      } else {
        setSuccess(true);
        setTimeout(() => window.location.reload(), 1000);
      }
    } catch {
      setError('Сервертэй холбогдож чадсангүй');
    }
    setSaving(false);
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-4 py-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push(`/sokh/${params.id}`)}
            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white/10"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold">Миний мэдээлэл</h1>
        </div>
      </div>

      <div className="px-4 py-6 space-y-6">
        {/* Avatar */}
        <div className="flex flex-col items-center">
          <div className="w-20 h-20 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-full flex items-center justify-center text-white text-3xl font-bold shadow-lg">
            {profile?.name?.charAt(0) || '?'}
          </div>
          <p className="text-sm text-gray-500 mt-2">Тайлбар: {profile?.apartment}</p>
          <div className="flex flex-wrap justify-center gap-1.5 mt-2">
            {profile?.resident_type && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                {RESIDENT_TYPES.find(t => t.value === profile.resident_type)?.label || profile.resident_type}
              </span>
            )}
            {council && (
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${council.council === 'audit' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                🏛 {council.council === 'audit' ? 'Хяналтын зөвлөлийн гишүүн' : 'ТУЗ-ийн гишүүн'}
              </span>
            )}
          </div>
        </div>

        {council && (
          <button
            onClick={() => router.push(`/sokh/${params.id}/council`)}
            className="w-full text-left rounded-2xl bg-slate-800 text-white p-4 shadow-sm active:scale-[0.98] transition"
          >
            <div className="flex items-center gap-3">
              <span className="text-3xl">🏛</span>
              <div className="flex-1 min-w-0">
                <p className="font-semibold">
                  {council.council === 'audit' ? 'Хяналтын зөвлөл' : 'Төлөөлөн удирдах зөвлөл'}
                  {council.position && <span className="font-normal text-white/70"> · {council.position}</span>}
                </p>
                <p className="text-xs text-white/70 mt-0.5">
                  {council.council === 'audit'
                    ? 'Тайлан, санхүү, санал хураалтын явц, гомдлыг хянах'
                    : 'Санал хураалтад хариу өгөх, тайлан, санхүү, зөвлөлийн чат'}
                </p>
              </div>
              <span className="text-white/40">›</span>
            </div>
            {(council.pending > 0 || council.unread > 0) && (
              <div className="flex flex-wrap gap-2 mt-3">
                {council.pending > 0 && (
                  <span className="text-xs bg-red-500 px-2 py-0.5 rounded-full">🗳 {council.pending} санал хүлээж байна</span>
                )}
                {council.unread > 0 && (
                  <span className="text-xs bg-white/15 px-2 py-0.5 rounded-full">📄 {council.unread} шинэ тайлан</span>
                )}
              </div>
            )}
          </button>
        )}

        {/* Form */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Нэр</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
              placeholder="Нэрээ оруулна уу"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Утасны дугаар</label>
            <input
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
              placeholder="99001122"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Та энэ тоотод хэн бэ?</label>
            <div className="grid grid-cols-3 gap-2">
              {RESIDENT_TYPES.map(t => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setResidentType(t.value)}
                  className={`py-2.5 rounded-xl text-xs font-semibold border transition ${
                    residentType === t.value
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Гэр бүлийн тоо</label>
              <input
                type="number"
                min={1}
                max={50}
                value={householdSize}
                onChange={e => setHouseholdSize(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
                placeholder="Жишээ: 3"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Нүүж ирсэн огноо</label>
              <input
                type="date"
                value={moveInDate}
                onChange={e => setMoveInDate(e.target.value)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Байр / Тоот</label>
            <input
              type="text"
              value={profile?.apartment || ''}
              disabled
              className="w-full border border-gray-100 rounded-xl px-4 py-3 text-sm bg-gray-50 text-gray-400"
            />
            <p className="text-[11px] text-gray-400 mt-1">Байр/тоот өөрчлөхийг СӨХ админд хандана уу</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Имэйл</label>
            <input
              type="email"
              value={user?.email || ''}
              disabled
              className="w-full border border-gray-100 rounded-xl px-4 py-3 text-sm bg-gray-50 text-gray-400"
            />
          </div>
        </div>

        {/* Debt info */}
        {profile && profile.debt > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-red-700">Төлөгдөөгүй өр</p>
                <p className="text-2xl font-bold text-red-600">{Number(profile.debt).toLocaleString()}₮</p>
              </div>
              <button
                onClick={() => router.push(`/sokh/${params.id}/payments`)}
                className="bg-red-600 text-white text-sm px-4 py-2 rounded-xl font-medium hover:bg-red-700 transition"
              >
                Төлөх
              </button>
            </div>
          </div>
        )}

        {/* Messages */}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">
            {error}
          </div>
        )}
        {success && (
          <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-sm text-green-600">
            Амжилттай хадгалагдлаа!
          </div>
        )}

        {/* Save button */}
        <button
          onClick={handleSave}
          disabled={!hasChanges || saving}
          className={`w-full py-3.5 rounded-xl text-sm font-bold transition ${
            hasChanges
              ? 'bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98]'
              : 'bg-gray-100 text-gray-400 cursor-not-allowed'
          }`}
        >
          {saving ? 'Хадгалж байна...' : 'Хадгалах'}
        </button>

        {/* Нууц үг солих */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <button
            onClick={() => setShowPw(v => !v)}
            className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-gray-50 active:bg-gray-100"
          >
            <span className="text-sm font-bold text-gray-700"><span className="mr-2">🔑</span>Нууц үг солих</span>
            <span className="text-gray-400">{showPw ? '⌃' : '›'}</span>
          </button>

          {showPw && (
            <div className="px-4 pb-4 space-y-3 border-t border-gray-100 pt-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Одоогийн нууц үг</label>
                <input
                  type="password"
                  value={curPw}
                  onChange={e => setCurPw(e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
                  placeholder="Эхний удаад таны утасны дугаар"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Шинэ нууц үг</label>
                <input
                  type="password"
                  value={newPw}
                  onChange={e => setNewPw(e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
                  placeholder="6-гаас доошгүй тэмдэгт"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Шинэ нууц үг (давтах)</label>
                <input
                  type="password"
                  value={newPw2}
                  onChange={e => setNewPw2(e.target.value)}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400"
                  placeholder="Дахин оруулна уу"
                />
              </div>

              {pwError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{pwError}</div>
              )}
              {pwSuccess && (
                <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-sm text-green-600">
                  Нууц үг солигдлоо. Дараагийн удаа шинэ нууц үгээрээ нэвтэрнэ.
                </div>
              )}

              <button
                onClick={handleChangePassword}
                disabled={pwSaving || !curPw || !newPw || !newPw2}
                className={`w-full py-3.5 rounded-xl text-sm font-bold transition ${
                  !pwSaving && curPw && newPw && newPw2
                    ? 'bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98]'
                    : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                }`}
              >
                {pwSaving ? 'Солиж байна...' : 'Нууц үг солих'}
              </button>

              <p className="text-[11px] text-gray-400 text-center">
                Нууц үгээ мартвал СӨХ-ийнхөө даргад хандаж сэргээлгэнэ.
              </p>
            </div>
          )}
        </div>

        {/* Account info */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
          <h3 className="text-sm font-bold text-gray-700 mb-3">Бүртгэлийн мэдээлэл</h3>
          <div className="space-y-2 text-sm text-gray-500">
            <div className="flex justify-between">
              <span>СӨХ ID</span>
              <span className="font-medium text-gray-700">{profile?.sokh_id}</span>
            </div>
            <div className="flex justify-between">
              <span>Оршин суугч ID</span>
              <span className="font-medium text-gray-700">{profile?.id}</span>
            </div>
          </div>
        </div>

        {/* Help / Legal links */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 divide-y">
          <a href="/help" className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 active:bg-gray-100">
            <span className="text-sm text-gray-700"><span className="mr-2">❓</span>Тусламж · FAQ</span>
            <span className="text-gray-400">›</span>
          </a>
          <a href="/terms/resident" className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 active:bg-gray-100">
            <span className="text-sm text-gray-700"><span className="mr-2">📄</span>Үйлчилгээний нөхцөл</span>
            <span className="text-gray-400">›</span>
          </a>
          <a href="/privacy" className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 active:bg-gray-100">
            <span className="text-sm text-gray-700"><span className="mr-2">🔒</span>Нууцлалын бодлого</span>
            <span className="text-gray-400">›</span>
          </a>
        </div>
      </div>
    </div>
  );
}
