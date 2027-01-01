'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { residentPastDebt } from './resident-debt';
import type { User, Session } from '@supabase/supabase-js';

interface UserProfile {
  id: number;
  name: string;
  phone: string;
  apartment: string;
  /** Байр / блок-орц («2-1», «33Б») — гүйлгээний утгад тоотын хамт бичнэ */
  building: string | null;
  sokh_id: number;
  debt: number;
  /** Нэхэмжлэхтэй айл эсэх — тийм бол өрийг нэхэмжлэхээс тооцно */
  has_invoices: boolean;
  resident_type: string | null;
  household_size: number | null;
  move_in_date: string | null;
  profile_completed_at: string | null;
  monthly_fee: number | null; // тухайн айлын тусгай тариф; null бол СӨХ-ийн ерөнхий дүн
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  profile: null,
  loading: true,
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // getSession + INITIAL_SESSION/SIGNED_IN нь нэг хэрэглэгчийг давхар татуулдаг
  const profileUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    // Одоогийн session авах
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        fetchProfile(s.user);
      } else {
        setLoading(false);
      }
    });

    // Auth state өөрчлөлтийг сонсох
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        // TOKEN_REFRESHED нь профайлыг өөрчлөхгүй — дахин татах шаардлагагүй
        if (event === 'USER_UPDATED') profileUserIdRef.current = null;
        if (event !== 'TOKEN_REFRESHED') fetchProfile(s.user);
      } else {
        profileUserIdRef.current = null;
        setProfile(null);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const fetchProfile = async (u: User) => {
    if (profileUserIdRef.current === u.id) return;
    profileUserIdRef.current = u.id;

    // Эхлээд auth_user_id-аар (нэвтрэлттэй холбогдсон мөр), олдохгүй бол metadata-н утсаар хайна.
    // Зөвхөн утсаар хайхад даргын мөрт өөр утас бичигдсэн айл (ICTown 5-2-606, 2026-11-20)
    // нэвтэрсэн ч профайлгүй болж, нэхэмжлэх, төлбөр юу ч харагддаггүй байв.
    // Шүүлтгүй query нь RLS-ийн хүрээнд ӨӨР оршин суугчийн мөрийг буцаадаг байсан.
    const phone = u.user_metadata?.phone;

    let { data, error } = await supabase.from('residents').select('*').eq('auth_user_id', u.id)
      .order('pending_claim', { ascending: true }).order('id', { ascending: true }).limit(1).maybeSingle();
    if (!data && !error && phone) {
      ({ data, error } = await supabase.from('residents').select('*').eq('phone', phone).limit(1).maybeSingle());
    }
    if (error) profileUserIdRef.current = null; // дараагийн auth event дээр дахин оролдоно

    if (data) {
      // Өр нь нэхэмжлэхээс: residents.debt хоцорч үлддэг (app/lib/resident-debt.ts)
      const { data: invs, error: invError } = await supabase.from('invoices')
        .select('year, month, amount, previous_balance, total_amount, paid_amount, status, due_date')
        .eq('resident_id', data.id);
      if (invError) profileUserIdRef.current = null;
      setProfile({
        id: data.id,
        name: data.name,
        phone: data.phone,
        apartment: data.apartment,
        building: data.building ?? null,
        sokh_id: data.sokh_id,
        debt: residentPastDebt(data.debt, invs || []),
        has_invoices: !!invs?.length,
        resident_type: data.resident_type ?? null,
        household_size: data.household_size ?? null,
        move_in_date: data.move_in_date ?? null,
        profile_completed_at: data.profile_completed_at ?? null,
        monthly_fee: data.monthly_fee ?? null,
      });
    }
    setLoading(false);
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    profileUserIdRef.current = null;
    setUser(null);
    setSession(null);
    setProfile(null);
  };

  return (
    <AuthContext.Provider value={{ user, session, profile, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
