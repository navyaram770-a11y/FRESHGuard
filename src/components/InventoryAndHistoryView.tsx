import React, { useState } from 'react';
import {
  Search,
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  History,
  Download,
  ShoppingBag,
} from 'lucide-react';
import { MARKET_CATEGORIES, MARKET_SHELF_DAYS, SUPERMARKET_PRODUCTS } from '../data/catalogue';
import { addDaysIso, freshnessBadge, todayIso } from '../lib/api';
import type { FoodItem, FoodStatus, HistoryEntry } from '../types';

interface InventoryViewProps {
  foods: FoodItem[];
  history: HistoryEntry[];
  editingFood: FoodItem | null;
  initialMode: 'inventory' | 'add' | 'history';
  onStartEdit: (item: FoodItem | null) => void;
  onSaveFood: (payload: Partial<FoodItem>, editId?: string) => Promise<void>;
  onChangeStatus: (id: string, status: FoodStatus) => Promise<void>;
  onDeleteFood: (id: string) => Promise<void>;
  onAddToShopping: (item: FoodItem) => Promise<void>;
}

export const InventoryAndHistoryView: React.FC<InventoryViewProps> = ({
  foods,
  history,
  editingFood,
  initialMode,
  onStartEdit,
  onSaveFood,
  onChangeStatus,
  onDeleteFood,
  onAddToShopping,
}) => {
  const [subTab, setSubTab] = useState<'inventory' | 'add' | 'history'>(initialMode);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | FoodStatus>('all');
  const [historyFilter, setHistoryFilter] = useState<string>('all');

  // Form state
  const [name, setName] = useState(editingFood?.name || '');
  const [category, setCategory] = useState(editingFood?.category || 'Vegetables');
  const [qty, setQty] = useState(String(editingFood?.qty ?? 1));
  const [unit, setUnit] = useState(editingFood?.unit || 'kg');
  const [purchaseDate, setPurchaseDate] = useState(editingFood?.purchaseDate || todayIso());
  const [expiryDate, setExpiryDate] = useState(editingFood?.expiryDate || addDaysIso(5));
  const [price, setPrice] = useState(String(editingFood?.price ?? 0));
  const [lowStock, setLowStock] = useState(String(editingFood?.lowStock ?? 1));
  const [location, setLocation] = useState(editingFood?.location || 'Refrigerator');
  const [imageData, setImageData] = useState(editingFood?.imageData || '');
  const [saving, setSaving] = useState(false);

  // Sync form when editingFood or initialMode changes
  React.useEffect(() => {
    setSubTab(initialMode);
  }, [initialMode]);

  React.useEffect(() => {
    if (editingFood) {
      setName(editingFood.name);
      setCategory(editingFood.category);
      setQty(String(editingFood.qty));
      setUnit(editingFood.unit);
      setPurchaseDate(editingFood.purchaseDate);
      setExpiryDate(editingFood.expiryDate);
      setPrice(String(editingFood.price));
      setLowStock(String(editingFood.lowStock));
      setLocation(editingFood.location);
      setImageData(editingFood.imageData || '');
      setSubTab('add');
    }
  }, [editingFood]);

  const handleCatalogueMatch = (val: string) => {
    setName(val);
    const match = SUPERMARKET_PRODUCTS.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
    if (match) {
      setCategory(match.category);
      setUnit(match.unit);
      setPrice(String(match.price));
      setLocation(['Dry Fruits', 'Grains', 'Junk Food'].includes(match.category) ? 'Pantry' : 'Refrigerator');
      const days = MARKET_SHELF_DAYS[match.category] || 7;
      setExpiryDate(addDaysIso(days, purchaseDate));
    }
  };

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) return;
    const reader = new FileReader();
    reader.onload = () => setImageData(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveFood(
        {
          name,
          category,
          qty: Number(qty),
          unit,
          purchaseDate,
          expiryDate,
          price: Number(price || 0),
          lowStock: Number(lowStock || 1),
          location,
          imageData: imageData || undefined,
        },
        editingFood?.id
      );
      onStartEdit(null);
      setName('');
      setImageData('');
      setSubTab('inventory');
    } finally {
      setSaving(false);
    }
  };

  const filteredFoods = foods.filter((f) => {
    const q = search.trim().toLowerCase();
    const matchText = !q || `${f.name} ${f.category} ${f.location} ${f.brand || ''}`.toLowerCase().includes(q);
    const matchStatus = statusFilter === 'all' || f.status === statusFilter;
    return matchText && matchStatus;
  });

  const filteredHistory = history.filter((h) => historyFilter === 'all' || h.action === historyFilter);

  const exportHistoryCsv = () => {
    const rows = [
      ['Timestamp', 'User', 'Action', 'Title', 'Details'],
      ...filteredHistory.map((h) => [h.createdAt, h.userEmail, h.action, h.title, h.detail]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'freshguard-history.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            {subTab === 'add'
              ? editingFood
                ? 'Edit Food Item'
                : 'Add Food Product'
              : subTab === 'history'
              ? 'Activity & Kitchen History'
              : 'Food Inventory'}
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            {subTab === 'history'
              ? 'Every scan, freshness check, purchase, email alert, and meal update synced across devices.'
              : 'Track storage location, low-stock alerts, prices, and expiry dates.'}
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-[#E9EFEA] self-start">
          <button
            type="button"
            onClick={() => {
              onStartEdit(null);
              setSubTab('inventory');
            }}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'inventory' ? 'bg-white text-[#14291E] shadow-xs' : 'text-[#5A6D62]'
            }`}
          >
            Pantry ({foods.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('add')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'add' ? 'bg-white text-[#14291E] shadow-xs' : 'text-[#5A6D62]'
            }`}
          >
            {editingFood ? 'Edit Item' : 'Add Food'}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'history' ? 'bg-white text-[#14291E] shadow-xs' : 'text-[#5A6D62]'
            }`}
          >
            History ({history.length})
          </button>
        </div>
      </div>

      {subTab === 'inventory' && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#6B7D72] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search food name, category, or storage..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-lg border border-[#D7E2DA] text-sm focus:outline-none focus:border-[#157A45]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | FoodStatus)}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="consumed">Consumed</option>
              <option value="donated">Donated</option>
              <option value="wasted">Wasted</option>
            </select>
            <button
              type="button"
              onClick={() => {
                onStartEdit(null);
                setSubTab('add');
              }}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Item</span>
            </button>
          </div>

          {filteredFoods.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#5A6D62]">
              No matching food items found. Add an item or scan a barcode to get started.
            </div>
          ) : (
            <div className="overflow-x-auto -mx-4 sm:-mx-5 px-4 sm:px-5">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-[#6B7D72] border-b border-[#EDF2EE]">
                    <th className="py-3 font-semibold">Product</th>
                    <th className="py-3 font-semibold">Quantity</th>
                    <th className="py-3 font-semibold">Expiry</th>
                    <th className="py-3 font-semibold">State</th>
                    <th className="py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F4F1]">
                  {filteredFoods.map((f) => {
                    const badge = freshnessBadge(f.expiryDate);
                    const isLow = f.status === 'active' && f.qty <= f.lowStock;
                    return (
                      <tr key={f.id} className="hover:bg-[#FAFDFB]">
                        <td className="py-3.5 pr-3">
                          <div className="flex items-center gap-3">
                            {f.imageData && (
                              <img
                                src={f.imageData}
                                alt={f.name}
                                referrerPolicy="no-referrer"
                                className="w-10 h-10 rounded-lg object-cover border border-[#E2EAE4] shrink-0"
                              />
                            )}
                            <div>
                              <div className="font-semibold text-[#14291E]">{f.name}</div>
                              <div className="text-xs text-[#6B7D72]">
                                {f.category} · {f.location}
                                {f.price > 0 && ` · ₹${f.price}`}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 pr-3 whitespace-nowrap">
                          <div className="tabular-nums font-medium text-[#14291E]">
                            {f.qty} {f.unit}
                          </div>
                          {isLow && (
                            <div className="text-xs font-semibold text-[#D97706]">Low stock</div>
                          )}
                        </td>
                        <td className="py-3.5 pr-3 whitespace-nowrap">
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
                          <div className="text-xs font-mono tabular-nums text-[#6B7D72]">
                            {f.expiryDate}
                          </div>
                        </td>
                        <td className="py-3.5 pr-3 text-xs capitalize text-[#4A5D52]">
                          {f.status}
                        </td>
                        <td className="py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {f.status === 'active' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onChangeStatus(f.id, 'consumed')}
                                  title="Mark consumed"
                                  className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D7E2DA] hover:bg-[#EAF5EE] text-[#157A45] inline-flex items-center justify-center"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onChangeStatus(f.id, 'wasted')}
                                  title="Mark wasted"
                                  className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D7E2DA] hover:bg-[#FEF2F2] text-[#DC2626] inline-flex items-center justify-center"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => onAddToShopping(f)}
                              title="Add to shopping list"
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-[#31473B] inline-flex items-center justify-center"
                            >
                              <ShoppingBag className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartEdit(f)}
                              title="Edit"
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-[#31473B] inline-flex items-center justify-center"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteFood(f.id)}
                              title="Delete"
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-[#D7E2DA] hover:bg-[#FEF2F2] text-[#DC2626] inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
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
      )}

      {subTab === 'add' && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 sm:p-6 max-w-3xl">
          <p className="text-xs text-[#4A5D52] bg-[#F3F8F5] border border-[#DCEAE0] rounded-lg p-3 mb-5">
            Type any item from the {SUPERMARKET_PRODUCTS.length}+ item grocery catalogue to auto-fill category, unit, and shelf life estimate. Always verify the expiry date against the product package.
          </p>

          <form onSubmit={handleFormSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Food name *</label>
              <input
                type="text"
                required
                list="fg-catalogue-list"
                value={name}
                onChange={(e) => handleCatalogueMatch(e.target.value)}
                placeholder="e.g. Fresh Spinach, Milk, Almonds"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <datalist id="fg-catalogue-list">
                {SUPERMARKET_PRODUCTS.map((p) => (
                  <option key={p.name} value={p.name} label={`${p.category} · ${p.unit}`} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
              >
                {MARKET_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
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
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Unit / pack size</label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="kg, litre, pack, pcs"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Purchase date</label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Expiry date *</label>
              <input
                type="date"
                required
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Price paid (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Low-stock alert threshold</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={lowStock}
                onChange={(e) => setLowStock(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Storage location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Refrigerator, Freezer, Pantry..."
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Food photo (optional)</label>
              <input
                type="file"
                accept="image/*"
                onChange={handleImageFile}
                className="w-full min-h-[44px] text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#EAF5EE] file:text-[#157A45] file:font-semibold"
              />
            </div>

            <div className="sm:col-span-2 flex flex-wrap gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold"
              >
                {saving ? 'Saving...' : editingFood ? 'Save Changes' : 'Add to Pantry'}
              </button>
              <button
                type="button"
                onClick={() => setExpiryDate(addDaysIso(MARKET_SHELF_DAYS[category] || 7, purchaseDate))}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-sm font-semibold text-[#157A45]"
              >
                Suggest Expiry Date
              </button>
              <button
                type="button"
                onClick={() => {
                  onStartEdit(null);
                  setSubTab('inventory');
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] text-sm font-medium text-[#5A6D62]"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {subTab === 'history' && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              className="min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
            >
              <option value="all">All activity</option>
              <option value="food_added">Food added</option>
              <option value="food_status">Status changed (Used/Wasted)</option>
              <option value="freshness_checked">AI freshness checks</option>
              <option value="barcode_scanned">Barcode scans</option>
              <option value="video_uploaded">Cooking videos uploaded</option>
              <option value="email_sent">Email alerts sent</option>
              <option value="shopping_added">Shopping list updates</option>
              <option value="feedback_submitted">Feedback &amp; ratings</option>
              <option value="donation_created">Donations</option>
            </select>

            <button
              type="button"
              onClick={exportHistoryCsv}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-sm font-semibold inline-flex items-center gap-2 text-[#14291E]"
            >
              <Download className="w-4 h-4 text-[#157A45]" />
              <span>Export History CSV</span>
            </button>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#5A6D62]">
              No history entries yet. Actions from your phone and laptop appear here live.
            </div>
          ) : (
            <ul className="divide-y divide-[#F0F4F1]">
              {filteredHistory.map((h) => (
                <li key={h.id} className="py-3.5 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <History className="w-4 h-4 text-[#157A45] mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#14291E]">{h.title}</div>
                      <div className="text-xs text-[#5A6D62] mt-0.5">{h.detail}</div>
                      <div className="text-xs text-[#7D8E84] mt-1">
                        {h.userName} · {h.action.replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-[#6B7D72] shrink-0">
                    {new Date(h.createdAt).toLocaleString()}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
};
