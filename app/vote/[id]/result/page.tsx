'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import { requiredApprovals } from '@/app/lib/board-threshold';

interface ProposalFull {
  id: number;
  title: string;
  description: string | null;
  budget_amount: number | null;
  status: string;
  kind: string;
  org_name: string | null;
  org_address?: string | null;
  /** Хурлыг зохион байгуулсан СӨХ-ийн дарга (admin_users.display_name) */
  organizer?: string | null;
  pass_threshold_percentage: number;
  auto_approve_on_timeout: boolean;
  created_at: string;
  expires_at: string;
  finalized_at: string | null;
}
interface Tally {
  approve: number;
  disapprove: number;
  abstain: number;
  auto: number;
  voted: number;
  total: number;
}
interface Row {
  full_name: string | null;
  council?: string | null;
  phone: string;
  voted: boolean;
  vote_value: string | null;
  comment: string | null;
  is_auto: boolean;
  voted_at: string | null;
}

// Протоколын тайлбар өгүүлбэр — дүрмийн үр дүнг үгээр илэрхийлнэ
function buildNarrative(p: ProposalFull, t: Tally): string {
  const percentApprove = t.total > 0 ? Math.round((t.approve / t.total) * 100) : 0;
  let s = `Нийт ${t.total} гишүүнээс ${t.approve} нь зөвшөөрсөн (${percentApprove}%)`;
  if (t.auto > 0) {
    s += `, үүний ${t.auto} нь хугацаандаа хариу өгөөгүй тул дүрмийн дагуу автоматаар "Зөвшөөрсөн"-д тооцогдсон`;
  }
  s += '. ';
  if (p.status === 'passed') s += `Босго ${p.pass_threshold_percentage}%-ийг давсан тул шийдвэр хүчин төгөлдөр боллоо.`;
  else if (p.status === 'rejected') s += `Босго ${p.pass_threshold_percentage}%-д хүрээгүй тул шийдвэр батлагдсангүй.`;
  else s += `Санал хураалт үргэлжилж байна (босго ${p.pass_threshold_percentage}%).`;
  return s;
}

const STATUS_LABEL: Record<string, string> = {
  active: 'Идэвхтэй',
  passed: 'Батлагдсан',
  rejected: 'Татгалзсан',
  expired: 'Хугацаа дууссан',
  cancelled: 'Цуцлагдсан',
};
const VOTE_LABEL: Record<string, string> = {
  approve: 'Зөвшөөрсөн',
  disapprove: 'Татгалзсан',
  abstain: 'Түдгэлзсэн',
};

export default function ResultPage() {
  const params = useParams();
  const proposalId = parseInt(String(params.id), 10);

  const [proposal, setProposal] = useState<ProposalFull | null>(null);
  const [tally, setTally] = useState<Tally | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Протоколын гарын үсэг — хурал даргалагч нь анхдагчаар СӨХ-ийн дарга
  const [chairName, setChairName] = useState('');
  const [secretaryName, setSecretaryName] = useState('');

  const load = useCallback(async () => {
    const k = new URLSearchParams(window.location.search).get('k') || '';
    try {
      const res = await fetch(`/api/vote/${proposalId}/protocol?k=${encodeURIComponent(k)}`);
      const data = await res.json();
      if (res.ok) {
        setProposal(data.proposal);
        setChairName((c) => c || data.proposal?.organizer || '');
        setTally(data.tally);
        setRows(data.rows);
      } else {
        setError(data.error || 'Уншиж чадсангүй');
      }
    } catch {
      setError('Сервертэй холбогдож чадсангүй');
    }
    setLoading(false);
  }, [proposalId]);

  useEffect(() => {
    const run = async () => { await load(); };
    run();
  }, [load]);

  // Албан бичгийн загвар: A4, Times New Roman 12pt, 1.5 мөр завсар, зүүн 30 / баруун 15 / дээд-доод 20 мм.
  // Хүснэгт, гарын үсгийг flex-ээр биш хүснэгтээр байрлуулсан — хэвлэхэд нэг тийш шахагддаггүй.
  const printProtocol = () => {
    if (!proposal || !tally) return;
    const win = window.open('', '_blank');
    if (!win) return;
    const pct = (n: number) => Math.round((n / (tally.total || 1)) * 100);
    const narrative = buildNarrative(proposal, tally);
    const day = (iso: string | null) => {
      if (!iso) return '____ оны __ сарын __';
      const d = new Date(iso);
      return `${d.getFullYear()} оны ${d.getMonth() + 1} дүгээр сарын ${d.getDate()}`;
    };
    const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('mn-MN', { dateStyle: 'short', timeStyle: 'short' }) : '');
    const endAt = proposal.finalized_at || proposal.expires_at;
    const notVoted = Math.max(0, tally.total - tally.voted);
    const org = escapeHtml(proposal.org_name || 'Сууц өмчлөгчдийн холбоо');
    const chair = escapeHtml(chairName.trim());
    const sec = escapeHtml(secretaryName.trim());
    const threshold = proposal.pass_threshold_percentage === 50
      ? 'энгийн олонхи (50%-иас дээш)'
      : `${proposal.pass_threshold_percentage}%`;
    const decision = proposal.status === 'passed'
      ? 'Хэлэлцсэн асуудлыг БАТАЛСУГАЙ.'
      : proposal.status === 'rejected'
        ? 'Хэлэлцсэн асуудал шаардлагатай саналын тоонд хүрээгүй тул БАТЛАГДААГҮЙ болохыг тэмдэглэсүгэй.'
        : 'Санал хураалт үргэлжилж байгаа тул шийдвэр эцэслэгдээгүй.';

    win.document.write(`<!doctype html>
<html lang="mn"><head><meta charset="utf-8" />
<title>Протокол №${proposal.id} — ${escapeHtml(proposal.title)}</title>
<style>
  @page { size: A4; margin: 20mm 15mm 20mm 30mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: "Times New Roman", Times, serif;
    font-size: 12pt; line-height: 1.5; color: #000;
    max-width: 165mm; margin: 0 auto; padding: 12mm 0;
  }
  @media print { body { padding: 0; max-width: none; } }
  .org { text-align: center; font-weight: bold; text-transform: uppercase; font-size: 13pt; letter-spacing: .3pt; }
  .addr { text-align: center; font-size: 10pt; }
  .rule { border: 0; border-top: 1.5pt solid #000; margin: 6pt 0 14pt; }
  h1 { text-align: center; font-size: 13pt; font-weight: bold; text-transform: uppercase; margin: 0 0 10pt; line-height: 1.35; }
  table.meta { width: 100%; border-collapse: collapse; margin-bottom: 14pt; }
  table.meta td { padding: 0; font-size: 12pt; }
  h2 { font-size: 12pt; font-weight: bold; margin: 14pt 0 4pt; }
  p { margin: 0 0 6pt; text-align: justify; text-indent: 12.5mm; }
  p.ni { text-indent: 0; }
  dl { margin: 0 0 6pt; display: grid; grid-template-columns: 60mm 1fr; row-gap: 2pt; }
  dt { font-weight: normal; }
  dd { margin: 0; }
  table.grid { width: 100%; border-collapse: collapse; margin: 4pt 0 8pt; page-break-inside: auto; }
  table.grid th, table.grid td { border: .75pt solid #000; padding: 3pt 5pt; font-size: 11pt; line-height: 1.3; vertical-align: top; }
  table.grid th { font-weight: bold; text-align: center; }
  table.grid tr { page-break-inside: avoid; }
  .c { text-align: center; } .r { text-align: right; }
  .decision { margin: 6pt 0 0; padding-left: 12.5mm; font-weight: bold; }
  table.sign { width: 100%; border-collapse: collapse; margin-top: 28pt; page-break-inside: avoid; }
  table.sign td { padding: 10pt 0 0; font-size: 12pt; vertical-align: bottom; }
  table.sign td.role { width: 45%; }
  table.sign td.line { width: 25%; border-bottom: .75pt solid #000; }
  table.sign td.name { width: 30%; padding-left: 6pt; }
  .foot { margin-top: 22pt; font-size: 9pt; color: #444; border-top: .5pt solid #999; padding-top: 4pt; text-align: left; text-indent: 0; }
</style></head><body>

  <div class="org">${org}</div>
  ${proposal.org_address ? `<div class="addr">${escapeHtml(proposal.org_address)}</div>` : ''}
  <hr class="rule" />

  <h1>Төлөөлөн удирдах зөвлөлийн<br/>цахим хурлын протокол</h1>

  <table class="meta"><tr>
    <td>${day(endAt)}</td>
    <td class="c">Дугаар ${proposal.id}</td>
    <td class="r">Цахим хэлбэрээр</td>
  </tr></table>

  <h2>1. Хурлын ерөнхий мэдээлэл</h2>
  <dl>
    <dt>Хурлын хэлбэр:</dt><dd>Цахим санал хураалт (Хотол систем)</dd>
    <dt>Санал хураалт эхэлсэн:</dt><dd>${dt(proposal.created_at)}</dd>
    <dt>Санал хураалт дууссан:</dt><dd>${proposal.status === 'active' ? `үргэлжилж байна (дуусах: ${dt(proposal.expires_at)})` : dt(endAt)}</dd>
    <dt>Хурлыг зохион байгуулсан:</dt><dd>${org}-ийн дарга${chair ? ` ${chair}` : ''}</dd>
    <dt>Хурал даргалагч:</dt><dd>${chair || '______________________'}</dd>
    <dt>Нарийн бичгийн дарга:</dt><dd>${sec || '______________________'}</dd>
    <dt>Санал өгөх эрхтэй гишүүн:</dt><dd>${tally.total}</dd>
    <dt>Санал өгсөн гишүүн:</dt><dd>${tally.voted} (${pct(tally.voted)}%)</dd>
  </dl>

  <h2>2. Хэлэлцсэн асуудал</h2>
  <p><b>${escapeHtml(proposal.title)}</b></p>
  ${proposal.description ? escapeHtml(proposal.description).split(/\n+/).filter(Boolean).map((l) => `<p>${l}</p>`).join('') : ''}
  ${proposal.budget_amount != null ? `<p>Төсөвт өртөг: ${Number(proposal.budget_amount).toLocaleString('mn-MN')} төгрөг.</p>` : ''}

  <h2>3. Шийдвэр гаргах журам</h2>
  <p>Шийдвэр батлагдах босго: ${threshold} буюу ${tally.total} гишүүнээс дор хаяж ${requiredApprovals(tally.total, proposal.pass_threshold_percentage)} гишүүн зөвшөөрөх.${proposal.auto_approve_on_timeout ? ' Хугацаандаа санал өгөөгүй гишүүнийг дүрмийн дагуу «Зөвшөөрсөн»-д тооцно.' : ''}</p>

  <h2>4. Санал хураалтын дүн</h2>
  <table class="grid">
    <thead><tr><th style="width:50%">Санал</th><th style="width:25%">Гишүүний тоо</th><th style="width:25%">Хувь</th></tr></thead>
    <tbody>
      <tr><td>Зөвшөөрсөн${tally.auto ? ` (үүнээс автоматаар тооцсон ${tally.auto})` : ''}</td><td class="c">${tally.approve}</td><td class="c">${pct(tally.approve)}%</td></tr>
      <tr><td>Татгалзсан</td><td class="c">${tally.disapprove}</td><td class="c">${pct(tally.disapprove)}%</td></tr>
      <tr><td>Түдгэлзсэн</td><td class="c">${tally.abstain}</td><td class="c">${pct(tally.abstain)}%</td></tr>
      <tr><td>Санал өгөөгүй</td><td class="c">${notVoted}</td><td class="c">${pct(notVoted)}%</td></tr>
      <tr><td><b>Нийт</b></td><td class="c"><b>${tally.total}</b></td><td class="c"><b>100%</b></td></tr>
    </tbody>
  </table>

  <h2>5. Гишүүдийн санал</h2>
  <table class="grid">
    <thead><tr><th style="width:7%">№</th><th style="width:30%">Овог, нэр</th><th style="width:16%">Санал</th><th style="width:19%">Огноо</th><th>Тайлбар</th></tr></thead>
    <tbody>
      ${rows.map((r, i) => `<tr>
        <td class="c">${i + 1}</td>
        <td>${escapeHtml(r.full_name || '-')}${r.council === 'audit' ? '<br/><small>(Хяналтын зөвлөл)</small>' : ''}</td>
        <td class="c">${r.voted ? (VOTE_LABEL[r.vote_value || ''] || r.vote_value) + (r.is_auto ? '<br/><small>(автомат)</small>' : '') : 'Өгөөгүй'}</td>
        <td class="c">${dt(r.voted_at)}</td>
        <td>${escapeHtml(r.comment || '')}</td>
      </tr>`).join('')}
    </tbody>
  </table>

  <h2>6. Шийдвэр</h2>
  <p>${escapeHtml(narrative)}</p>
  <p class="ni"><b>ТОГТООХ нь:</b></p>
  <p class="decision">1. ${decision}</p>

  <table class="sign">
    <tr><td class="role">Хурал даргалагч</td><td class="line"></td><td class="name">/${chair || '&nbsp;'.repeat(24)}/</td></tr>
    <tr><td class="role">Нарийн бичгийн дарга</td><td class="line"></td><td class="name">/${sec || '&nbsp;'.repeat(24)}/</td></tr>
  </table>

  <p class="foot">Энэхүү протоколыг Хотол системд бүртгэгдсэн цахим санал хураалтын (дугаар ${proposal.id}) мэдээллээр ${new Date().toLocaleString('mn-MN', { dateStyle: 'short', timeStyle: 'short' })}-нд үүсгэв.</p>
</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-gray-50 text-gray-400">Ачаалж байна...</div>;
  if (!proposal || !tally) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <p className="text-gray-500">{error || 'Мэдээлэл олдсонгүй'}</p>
      </div>
    );
  }

  const pct = (n: number) => Math.round((n / (tally.total || 1)) * 100);
  const bars = [
    { label: 'Зөвшөөрсөн', n: tally.approve, cls: 'bg-green-500' },
    { label: 'Татгалзсан', n: tally.disapprove, cls: 'bg-red-500' },
    { label: 'Түдгэлзсэн', n: tally.abstain, cls: 'bg-gray-400' },
  ];

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-5">
          <div>
            <div className="text-xl font-bold text-blue-600">Хотол</div>
            <p className="text-xs text-gray-400">Санал хураалтын үр дүн</p>
          </div>
          <button
            onClick={printProtocol}
            className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800"
          >
            📄 Протокол хэвлэх (PDF)
          </button>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
          <p className="text-sm font-semibold text-gray-800 mb-1">Протоколын гарын үсэг</p>
          <p className="text-xs text-gray-400 mb-3">
            Хурлыг зохион байгуулсан СӨХ-ийн дарга нь хурал даргалагчаар гарна. Өөр хүн бол засна уу.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-xs text-gray-500">
              Хурал даргалагч (СӨХ-ийн дарга)
              <input value={chairName} onChange={(e) => setChairName(e.target.value)} placeholder="Овог, нэр"
                className="mt-1 w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800" />
            </label>
            <label className="text-xs text-gray-500">
              Нарийн бичгийн дарга
              <input value={secretaryName} onChange={(e) => setSecretaryName(e.target.value)} placeholder="Овог, нэр (заавал биш)"
                className="mt-1 w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800" />
            </label>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
          {proposal.org_name && <p className="text-xs text-gray-400 mb-1">{proposal.org_name}</p>}
          {chairName.trim() && <p className="text-xs text-gray-400 mb-1">Зохион байгуулагч: СӨХ-ийн дарга {chairName.trim()}</p>}
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-lg font-bold text-gray-900">{proposal.title}</h1>
            <StatusBadge status={proposal.status} />
          </div>
          {proposal.description && <p className="text-sm text-gray-600 mt-2 whitespace-pre-wrap">{proposal.description}</p>}
          {proposal.budget_amount != null && (
            <p className="mt-3 text-sm font-semibold text-amber-700">Төсөв: {Number(proposal.budget_amount).toLocaleString()}₮</p>
          )}

          <div className="my-5 border-t border-gray-100" />

          {/* График */}
          <p className="text-xs text-gray-400 mb-3">{tally.voted}/{tally.total} гишүүн санал өгсөн</p>
          <div className="space-y-3">
            {bars.map((b) => (
              <div key={b.label}>
                <div className="flex justify-between text-sm text-gray-700 mb-1">
                  <span>{b.label}</span>
                  <span className="font-semibold">{b.n} ({pct(b.n)}%)</span>
                </div>
                <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full ${b.cls} rounded-full`} style={{ width: `${pct(b.n)}%` }} />
                </div>
              </div>
            ))}
          </div>

          {/* Дүрмийн дагуух дүгнэлт */}
          <div className="mt-5 bg-gray-50 border border-gray-100 rounded-xl p-3.5 text-sm text-gray-700 leading-relaxed">
            {buildNarrative(proposal, tally)}
          </div>
        </div>

        {/* Протокол хүснэгт */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 mt-4">
          <h2 className="font-semibold text-gray-800 mb-3">Гишүүдийн санал</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-400 border-b border-gray-100">
                  <th className="py-2 pr-2">Гишүүн</th>
                  <th className="py-2 pr-2">Санал</th>
                  <th className="py-2">Сэтгэгдэл</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b border-gray-50">
                    <td className="py-2 pr-2">
                      <div className="text-gray-800">
                        {r.full_name || '-'}
                        {r.council === 'audit' && <span className="ml-1.5 text-[10px] font-medium text-purple-600">Хяналтын зөвлөл</span>}
                      </div>
                      <div className="text-xs text-gray-400">{r.phone}</div>
                    </td>
                    <td className="py-2 pr-2">
                      {r.voted ? (
                        <span className="inline-flex items-center gap-1.5">
                          <VoteTag value={r.vote_value!} />
                          {r.is_auto && <span className="text-[10px] font-medium text-amber-600">авто</span>}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-300">Өгөөгүй</span>
                      )}
                    </td>
                    <td className="py-2 text-gray-500 text-xs">{r.comment || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === 'passed'
      ? 'bg-green-100 text-green-700'
      : status === 'rejected'
      ? 'bg-red-100 text-red-700'
      : status === 'active'
      ? 'bg-blue-100 text-blue-700'
      : 'bg-gray-100 text-gray-600';
  return <span className={`text-xs font-semibold px-2.5 py-1 rounded-lg whitespace-nowrap ${cls}`}>{STATUS_LABEL[status] || status}</span>;
}

function VoteTag({ value }: { value: string }) {
  const cls =
    value === 'approve'
      ? 'bg-green-50 text-green-700'
      : value === 'disapprove'
      ? 'bg-red-50 text-red-700'
      : 'bg-gray-100 text-gray-600';
  return <span className={`text-xs font-medium px-2 py-0.5 rounded ${cls}`}>{VOTE_LABEL[value] || value}</span>;
}
