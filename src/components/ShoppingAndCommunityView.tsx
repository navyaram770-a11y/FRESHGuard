import React, { useState } from 'react';
import {
  ExternalLink,
  Search,
  ShoppingCart,
  Check,
  Trash2,
  Plus,
  HeartHandshake,
} from 'lucide-react';
import {
  MARKET_CATEGORIES,
  MARKET_SHELF_DAYS,
  SUPERMARKET_PRODUCTS,
  SUPERMARKET_STORES,
} from '../data/catalogue';
import { daysUntil } from '../lib/api';
import type { DonationEntry, FoodItem, ShoppingItem, User } from '../types';

interface ShoppingProps {
  mode: 'shopping' | 'donations';
  currentUser: User;
  foods: FoodItem[];
  shopping: ShoppingItem[];
  donations: DonationEntry[];
  onAddShopping: (payload: Partial<ShoppingItem>) => Promise<void>;
  onToggleShopping: (id: string, checked: boolean) => Promise<void>;
  onDeleteShopping: (id: string) => Promise<void>;
  onMoveShoppingToPantry: (item: ShoppingItem) => Promise<void>;
  onAddPantryFromCatalogue: (name: string, category: string, unit: string, price: number) => Promise<void>;
  onCreateDonation: (foodId: string, qty: number, location: string, notes: string) => Promise<void>;
  onCompleteDonation: (id: string) => Promise<void>;
}

export const ShoppingAndCommunityView: React.FC<ShoppingProps> = ({
  mode,
  currentUser,
  foods,
  shopping,
  donations,
  onAddShopping,
  onToggleShopping,
  onDeleteShopping,
  onMoveShoppingToPantry,
  onAddPantryFromCatalogue,
  onCreateDonation,
  onCompleteDonation,
}) => {
  const [marketSearch, setMarketSearch] = useState('');
  const [marketCat, setMarketCat] = useState('all');
  const [customItemName, setCustomItemName] = useState('');
  const [customQty, setCustomQty] = useState('1');
  const [customUnit, setCustomUnit] = useState('pack');

  // Donation form
  const activeSafeFoods = foods.filter((f) => f.status === 'active' && daysUntil(f.expiryDate) >= 0);
  const [donFoodId, setDonFoodId] = useState(activeSafeFoods[0]?.id || '');
  const [donQty, setDonQty] = useState('1');
  const [donLoc, setDonLoc] = useState('');
  const [donNotes, setDonNotes] = useState('');
  const [showDonForm, setShowDonForm] = useState(false);

  if (mode === 'shopping') {
    const filteredCatalogue = SUPERMARKET_PRODUCTS.filter((p) => {
      const q = marketSearch.trim().toLowerCase();
      const matchSearch = !q || `${p.name} ${p.category}`.toLowerCase().includes(q);
      const matchCat = marketCat === 'all' || p.category === marketCat;
      return matchSearch && matchCat;
    }).slice(0, 60);

    const estimatedTotal = shopping.reduce((acc, s) => acc + s.estimatedPrice * s.qty, 0);
    const checkedItems = shopping.filter((s) => s.checked);

    const handleCustomAdd = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!customItemName.trim()) return;
      await onAddShopping({
        name: customItemName.trim(),
        category: 'Other',
        qty: Math.max(1, Number(customQty || 1)),
        unit: customUnit.trim() || 'pcs',
        estimatedPrice: 0,
      });
      setCustomItemName('');
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            Live Supermarket &amp; Shopping List
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            Plan your groceries on your laptop, check them off on your phone at the store, and move purchased items straight into your pantry.
          </p>
        </div>

        {/* Store quick launch */}
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-[#14291E] mb-3">
            Shop Online Supermarkets
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {SUPERMARKET_STORES.map((st) => (
              <a
                key={st.name}
                href={st.url}
                target="_blank"
                rel="noopener noreferrer"
                className="p-4 rounded-xl border border-[#E2EAE4] hover:border-[#157A45] hover:bg-[#FAFDFB] transition-colors flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="font-display font-bold text-[#14291E] flex items-center justify-between">
                    <span>{st.name}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#157A45]" />
                  </div>
                  <div className="text-xs text-[#5A6D62] mt-1">{st.note}</div>
                </div>
                <div className="text-[11px] font-semibold text-[#157A45]">{st.deliverySpeed}</div>
              </a>
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Shared Live Shopping Cart */}
          <section className="lg:col-span-5 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF2EE]">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-[#157A45]" />
                <h2 className="font-display text-base font-bold text-[#14291E]">
                  Synced Shopping List ({shopping.length})
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-[#157A45]">
                Est. ₹{estimatedTotal}
              </span>
            </div>

            <form onSubmit={handleCustomAdd} className="flex gap-2">
              <input
                type="text"
                value={customItemName}
                onChange={(e) => setCustomItemName(e.target.value)}
                placeholder="Add custom grocery..."
                className="flex-1 min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <input
                type="number"
                min="1"
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                className="w-16 min-h-[44px] px-2 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums text-center"
              />
              <input
                type="text"
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value)}
                className="w-20 min-h-[44px] px-2 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <button
                type="submit"
                className="min-h-[44px] px-3.5 rounded-lg bg-[#157A45] text-white font-semibold text-sm inline-flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            {shopping.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#5A6D62]">
                Your shopping list is empty. Add items from the catalogue or type above.
              </div>
            ) : (
              <ul className="divide-y divide-[#F0F4F1]">
                {shopping.map((item) => (
                  <li key={item.id} className="py-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleShopping(item.id, !item.checked)}
                      className="flex items-center gap-3 text-left flex-1 min-w-0 min-h-[40px]"
                    >
                      <span
                        className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
                          item.checked
                            ? 'bg-[#157A45] border-[#157A45] text-white'
                            : 'border-[#C5D4CA] bg-white'
                        }`}
                      >
                        {item.checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-medium truncate ${
                            item.checked ? 'line-through text-[#87988E]' : 'text-[#14291E]'
                          }`}
                        >
                          {item.name}
                        </div>
                        <div className="text-xs text-[#6B7D72] tabular-nums">
                          {item.qty} {item.unit}
                          {item.estimatedPrice > 0 && ` · ₹${item.estimatedPrice}`}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onMoveShoppingToPantry(item)}
                        className="min-h-[36px] px-2.5 py-1 rounded-md border border-[#D7E2DA] hover:bg-[#EAF5EE] text-xs font-semibold text-[#157A45]"
                      >
                        To Pantry
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteShopping(item.id)}
                        className="min-h-[36px] min-w-[36px] rounded-md hover:bg-[#FEF2F2] text-[#87988E] hover:text-[#DC2626] inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {checkedItems.length > 0 && (
              <div className="pt-2 border-t border-[#EDF2EE] text-xs text-[#5A6D62]">
                {checkedItems.length} item(s) checked off — tap “To Pantry” to save them with automatic shelf life tracking.
              </div>
            )}
          </section>

          {/* Grocery Catalogue */}
          <section className="lg:col-span-7 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#14291E]">
                Grocery Reference Catalogue ({SUPERMARKET_PRODUCTS.length} items)
              </h2>
              <span className="text-xs text-[#6B7D72]">Sample ₹ estimates</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#6B7D72] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={marketSearch}
                  onChange={(e) => setMarketSearch(e.target.value)}
                  placeholder="Search vegetables, fruits, dry fruits, snacks..."
                  className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <select
                value={marketCat}
                onChange={(e) => setMarketCat(e.target.value)}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
              >
                <option value="all">All categories</option>
                {MARKET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto max-h-[520px] overflow-y-auto -mx-5 px-5">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-xs text-[#6B7D72] border-b border-[#EDF2EE]">
                    <th className="py-2.5 font-semibold">Product</th>
                    <th className="py-2.5 font-semibold">Pack</th>
                    <th className="py-2.5 font-semibold">Est. Price</th>
                    <th className="py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F4F1]">
                  {filteredCatalogue.map((p) => (
                    <tr key={`${p.category}-${p.name}`} className="hover:bg-[#FAFDFB]">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[#14291E]">{p.name}</div>
                        <div className="text-xs text-[#6B7D72]">
                          {p.category} · ~{MARKET_SHELF_DAYS[p.category] || 7}d shelf life
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-[#4A5D52] whitespace-nowrap">{p.unit}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-xs text-[#31473B] whitespace-nowrap">
                        ₹{p.price}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onAddShopping({
                                name: p.name,
                                category: p.category,
                                qty: 1,
                                unit: p.unit,
                                estimatedPrice: p.price,
                              })
                            }
                            className="min-h-[36px] px-2.5 py-1 rounded-md border border-[#D7E2DA] hover:bg-[#F3F7F4] text-xs font-semibold text-[#31473B]"
                          >
                            + Cart
                          </button>
                          <button
                            type="button"
                            onClick={() => onAddPantryFromCatalogue(p.name, p.category, p.unit, p.price)}
                            className="min-h-[36px] px-2.5 py-1 rounded-md bg-[#EAF5EE] hover:bg-[#D8EDE0] text-xs font-semibold text-[#157A45]"
                          >
                            + Pantry
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // Community Donations mode
  const visibleDonations =
    currentUser.role === 'admin'
      ? donations
      : donations.filter((d) => d.donorEmail === currentUser.email || d.status === 'available');

  const handleSubmitDonation = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = donFoodId || activeSafeFoods[0]?.id;
    if (!targetId) return;
    await onCreateDonation(targetId, Number(donQty || 1), donLoc, donNotes);
    setDonLoc('');
    setDonNotes('');
    setShowDonForm(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            Community Food Donations
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            Share safe, unexpired surplus food with neighbors and local kitchens.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowDonForm((v) => !v)}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2 self-start"
        >
          <HeartHandshake className="w-4 h-4" />
          <span>{showDonForm ? 'Close Form' : 'Create Donation'}</span>
        </button>
      </div>

      {showDonForm && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 max-w-2xl">
          {activeSafeFoods.length === 0 ? (
            <p className="text-sm text-[#5A6D62]">
              Add an active, non-expired food item to your pantry before creating a donation.
            </p>
          ) : (
            <form onSubmit={handleSubmitDonation} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Pantry item *</label>
                <select
                  value={donFoodId || activeSafeFoods[0]?.id}
                  onChange={(e) => setDonFoodId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
                >
                  {activeSafeFoods.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.qty} {f.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Quantity *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={donQty}
                  onChange={(e) => setDonQty(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Pickup location *</label>
                <input
                  type="text"
                  required
                  value={donLoc}
                  onChange={(e) => setDonLoc(e.target.value)}
                  placeholder="Neighborhood, apartment gate, or community center"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Pickup notes</label>
                <input
                  type="text"
                  value={donNotes}
                  onChange={(e) => setDonNotes(e.target.value)}
                  placeholder="Best pickup window or storage notes"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] text-white text-sm font-semibold"
                >
                  Publish Donation
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      <section className="bg-white border border-[#E2EAE4] rounded-xl p-5">
        {visibleDonations.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#5A6D62]">
            No surplus food donations listed yet.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="text-xs text-[#6B7D72] border-b border-[#EDF2EE]">
                  <th className="py-3 font-semibold">Food</th>
                  <th className="py-3 font-semibold">Qty</th>
                  <th className="py-3 font-semibold">Pickup</th>
                  <th className="py-3 font-semibold">Donor</th>
                  <th className="py-3 font-semibold">Status</th>
                  <th className="py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F4F1]">
                {visibleDonations.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 pr-3 font-semibold text-[#14291E]">{d.foodName}</td>
                    <td className="py-3 pr-3 tabular-nums whitespace-nowrap">
                      {d.qty} {d.unit}
                    </td>
                    <td className="py-3 pr-3 text-[#4A5D52]">
                      <div>{d.location}</div>
                      {d.notes && <div className="text-xs text-[#6B7D72]">{d.notes}</div>}
                    </td>
                    <td className="py-3 pr-3 text-xs text-[#5A6D62]">{d.donorName}</td>
                    <td className="py-3 pr-3 text-xs font-semibold capitalize">
                      <span className={d.status === 'completed' ? 'text-[#16A34A]' : 'text-[#D97706]'}>
                        {d.status}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      {d.status === 'available' &&
                      (d.donorEmail === currentUser.email || currentUser.role === 'admin') ? (
                        <button
                          type="button"
                          onClick={() => onCompleteDonation(d.id)}
                          className="min-h-[36px] px-3 py-1 rounded-md border border-[#D7E2DA] hover:bg-[#EAF5EE] text-xs font-semibold text-[#157A45]"
                        >
                          Mark Completed
                        </button>
                      ) : (
                        <span className="text-xs text-[#87988E]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
