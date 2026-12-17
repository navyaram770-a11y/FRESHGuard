import React from 'react';
import {
  Camera,
  ScanBarcode,
  Plus,
  Video,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Package,
  HeartHandshake,
  Utensils,
  Trash2,
} from 'lucide-react';
import { daysUntil, freshnessBadge } from '../lib/api';
import type { FoodItem, DonationEntry } from '../types';

interface DashboardViewProps {
  foods: FoodItem[];
  donations: DonationEntry[];
  onNavigate: (tab: string) => void;
  onQuickStatus: (id: string, status: 'consumed' | 'wasted') => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  foods,
  donations,
  onNavigate,
  onQuickStatus,
}) => {
  const activeFoods = foods.filter((f) => f.status === 'active');
  const freshCount = activeFoods.filter((f) => daysUntil(f.expiryDate) > 7).length;
  const soonCount = activeFoods.filter((f) => {
    const d = daysUntil(f.expiryDate);
    return d >= 0 && d <= 7;
  }).length;
  const expiredCount = activeFoods.filter((f) => daysUntil(f.expiryDate) < 0).length;

  const urgentAlerts = activeFoods
    .filter((f) => daysUntil(f.expiryDate) <= 7)
    .sort((a, b) => daysUntil(a.expiryDate) - daysUntil(b.expiryDate))
    .slice(0, 6);

  const recentSorted = [...activeFoods]
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))
    .slice(0, 5);

  const consumedCount = foods.filter((f) => f.status === 'consumed').length;
  const donatedCount = foods.filter((f) => f.status === 'donated').length + donations.length;
  const wastedCount = foods.filter((f) => f.status === 'wasted').length;

  // Category distribution for clean horizontal bar chart
  const categoryMap: Record<string, number> = {};
  for (const f of activeFoods) {
    categoryMap[f.category] = (categoryMap[f.category] || 0) + 1;
  }
  const categories = Object.entries(categoryMap).sort((a, b) => b[1] - a[1]);
  const maxCatCount = Math.max(1, ...categories.map(([, c]) => c));

  // Donut chart segments for status overview
  const totalStatuses = Math.max(1, activeFoods.length + consumedCount + foods.filter((f) => f.status === 'donated').length + wastedCount);
  const segments = [
    { label: 'Active', count: activeFoods.length, color: '#157A45' },
    { label: 'Consumed', count: consumedCount, color: '#2563EB' },
    { label: 'Donated', count: foods.filter((f) => f.status === 'donated').length, color: '#D97706' },
    { label: 'Wasted', count: wastedCount, color: '#DC2626' },
  ];

  let cumulativePercent = 0;
  const radius = 54;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E] tracking-tight">
            Kitchen &amp; Freshness Overview
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            Live pantry status synced across your phone and laptop.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Camera className="w-4 h-4" />
            <span>Analyze Photo</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('barcode')}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#D7E2DA] hover:bg-[#F3F7F4] text-[#14291E] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <ScanBarcode className="w-4 h-4 text-[#157A45]" />
            <span>Scan Barcode</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('add')}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#D7E2DA] hover:bg-[#F3F7F4] text-[#14291E] text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 text-[#157A45]" />
            <span>Add Food</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6D62]">
            <span>Active Pantry</span>
            <Package className="w-4 h-4 text-[#157A45]" />
          </div>
          <div className="font-display text-2xl sm:text-3xl font-bold text-[#14291E] mt-2 tabular-nums">
            {activeFoods.length}
          </div>
          <div className="text-xs text-[#6B7D72] mt-1">Items currently tracked</div>
        </div>

        <div className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6D62]">
            <span>Fresh Items</span>
            <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
          </div>
          <div className="font-display text-2xl sm:text-3xl font-bold text-[#16A34A] mt-2 tabular-nums">
            {freshCount}
          </div>
          <div className="text-xs text-[#6B7D72] mt-1">Over 7 days remaining</div>
        </div>

        <div className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6D62]">
            <span>Expiring Soon</span>
            <Clock className="w-4 h-4 text-[#D97706]" />
          </div>
          <div className="font-display text-2xl sm:text-3xl font-bold text-[#D97706] mt-2 tabular-nums">
            {soonCount}
          </div>
          <div className="text-xs text-[#6B7D72] mt-1">Use within 7 days</div>
        </div>

        <div className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[#5A6D62]">
            <span>Needs Attention</span>
            <AlertTriangle className="w-4 h-4 text-[#DC2626]" />
          </div>
          <div className="font-display text-2xl sm:text-3xl font-bold text-[#DC2626] mt-2 tabular-nums">
            {expiredCount}
          </div>
          <div className="text-xs text-[#6B7D72] mt-1">Past target expiry</div>
        </div>
      </div>

      {/* Main Split: Recent Pantry & Expiry Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white border border-[#E2EAE4] rounded-xl p-5">
          <div className="flex items-center justify-between pb-4 border-b border-[#EDF2EE]">
            <h2 className="font-display text-base font-bold text-[#14291E]">Nearest Expiry Items</h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-semibold text-[#157A45] hover:underline min-h-[36px] px-2"
            >
              View full pantry
            </button>
          </div>

          {recentSorted.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#5A6D62]">
              No active items yet. Scan a barcode, check a photo, or add food to begin.
            </div>
          ) : (
            <div className="overflow-x-auto -mx-5 px-5">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-[#6B7D72] border-b border-[#EDF2EE]">
                    <th className="py-3 font-semibold">Item</th>
                    <th className="py-3 font-semibold">Qty</th>
                    <th className="py-3 font-semibold">Expiry</th>
                    <th className="py-3 font-semibold text-right">Quick Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F4F1]">
                  {recentSorted.map((f) => {
                    const badge = freshnessBadge(f.expiryDate);
                    return (
                      <tr key={f.id} className="hover:bg-[#FAFDFB]">
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-[#14291E]">{f.name}</div>
                          <div className="text-xs text-[#6B7D72]">
                            {f.category} · {f.location}
                          </div>
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-[#31473B] whitespace-nowrap">
                          {f.qty} {f.unit}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <div
                            className={`text-xs font-semibold ${
                              badge.tone === 'expired'
                                ? 'text-[#DC2626]'
                                : badge.tone === 'soon'
                                ? 'text-[#D97706]'
                                : 'text-[#16A34A]'
                            }`}
                          >
                            {badge.label} · <span className="tabular-nums">{badge.deltaText}</span>
                          </div>
                          <div className="text-xs text-[#6B7D72] font-mono tabular-nums">{f.expiryDate}</div>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onQuickStatus(f.id, 'consumed')}
                              title="Mark consumed"
                              className="min-h-[36px] px-2.5 py-1 rounded-md border border-[#D7E2DA] hover:bg-[#EAF5EE] text-xs font-semibold text-[#157A45]"
                            >
                              Used
                            </button>
                            <button
                              type="button"
                              onClick={() => onQuickStatus(f.id, 'wasted')}
                              title="Mark wasted"
                              className="min-h-[36px] px-2.5 py-1 rounded-md border border-[#E5E7EB] hover:bg-[#FEF2F2] text-xs font-medium text-[#6B7D72] hover:text-[#DC2626]"
                            >
                              Wasted
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-[#E2EAE4] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-[#EDF2EE]">
              <h2 className="font-display text-base font-bold text-[#14291E]">Urgent Expiry Alerts</h2>
              <span className="text-xs font-semibold text-[#D97706] tabular-nums">
                {urgentAlerts.length} active
              </span>
            </div>

            {urgentAlerts.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#5A6D62]">
                All pantry items have more than 7 days of shelf life.
              </div>
            ) : (
              <ul className="divide-y divide-[#F0F4F1]">
                {urgentAlerts.map((f) => {
                  const d = daysUntil(f.expiryDate);
                  return (
                    <li key={f.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#14291E] truncate">{f.name}</div>
                        <div className="text-xs text-[#6B7D72]">
                          {f.qty} {f.unit} · {f.location}
                        </div>
                      </div>
                      <div
                        className={`text-xs font-semibold shrink-0 tabular-nums ${
                          d < 0 ? 'text-[#DC2626]' : 'text-[#D97706]'
                        }`}
                      >
                        {d < 0 ? `Expired ${Math.abs(d)}d ago` : d === 0 ? 'Expires today' : `${d}d left`}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-[#EDF2EE] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate('cook')}
              className="text-xs font-semibold text-[#157A45] hover:underline inline-flex items-center gap-1.5 min-h-[36px]"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Cook expiring items with video guide</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-[#31473B] hover:underline min-h-[36px]"
            >
              Send email alert
            </button>
          </div>
        </section>
      </div>

      {/* Analytics + Impact Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-[#14291E] mb-4">Pantry by Category</h2>
          {categories.length === 0 ? (
            <div className="py-8 text-sm text-[#6B7D72]">Add items to view category breakdown.</div>
          ) : (
            <div className="space-y-3">
              {categories.map(([cat, count]) => (
                <div key={cat}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium text-[#31473B]">{cat}</span>
                    <span className="font-mono tabular-nums text-[#5A6D62]">{count}</span>
                  </div>
                  <div className="h-2.5 rounded-sm bg-[#EEF3EF] overflow-hidden">
                    <div
                      className="h-full bg-[#157A45] rounded-sm transition-all duration-300"
                      style={{ width: `${Math.round((count / maxCatCount) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-[#14291E] mb-4">Food Lifecycle &amp; Impact</h2>
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-36 h-36 shrink-0">
              <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                <circle cx="70" cy="70" r={radius} fill="none" stroke="#EEF3EF" strokeWidth="16" />
                {segments.map((seg) => {
                  const pct = seg.count / totalStatuses;
                  const dash = pct * circumference;
                  const offset = -cumulativePercent * circumference;
                  cumulativePercent += pct;
                  if (seg.count === 0) return null;
                  return (
                    <circle
                      key={seg.label}
                      cx="70"
                      cy="70"
                      r={radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="16"
                      strokeDasharray={`${dash} ${circumference}`}
                      strokeDashoffset={offset}
                    />
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-display text-xl font-bold text-[#14291E] tabular-nums">
                  {foods.length}
                </span>
                <span className="text-[11px] text-[#6B7D72]">Total</span>
              </div>
            </div>

            <div className="flex-1 w-full grid grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-[#F6F8F6]">
                <Utensils className="w-4 h-4 text-[#2563EB] mb-1.5" />
                <div className="font-display text-xl font-bold tabular-nums text-[#14291E]">
                  {consumedCount}
                </div>
                <div className="text-xs text-[#5A6D62]">Consumed</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F6F8F6]">
                <HeartHandshake className="w-4 h-4 text-[#D97706] mb-1.5" />
                <div className="font-display text-xl font-bold tabular-nums text-[#14291E]">
                  {donatedCount}
                </div>
                <div className="text-xs text-[#5A6D62]">Donated</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F6F8F6]">
                <Trash2 className="w-4 h-4 text-[#DC2626] mb-1.5" />
                <div className="font-display text-xl font-bold tabular-nums text-[#14291E]">
                  {wastedCount}
                </div>
                <div className="text-xs text-[#5A6D62]">Wasted</div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
