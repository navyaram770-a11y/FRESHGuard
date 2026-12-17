import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutGrid,
  Package,
  History,
  Camera,
  ScanBarcode,
  Video,
  ShoppingCart,
  Bell,
  Star,
  HeartHandshake,
  User as UserIcon,
  Plus,
  LogOut,
  Leaf,
  Menu,
  X,
  Bot,
} from 'lucide-react';
import { api, addDaysIso, daysUntil, setAuthToken, todayIso } from './lib/api';
import { MARKET_SHELF_DAYS } from './data/catalogue';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { InventoryAndHistoryView } from './components/InventoryAndHistoryView';
import { ScannerAndFreshnessView } from './components/ScannerAndFreshnessView';
import { CookingVideoCoachView } from './components/CookingVideoCoachView';
import { ShoppingAndCommunityView } from './components/ShoppingAndCommunityView';
import { AlertsFeedbackProfileView } from './components/AlertsFeedbackProfileView';
import { AssistantView } from './components/AssistantView';
import type {
  AppSnapshot,
  CookingVideo,
  FoodItem,
  FoodStatus,
  ShoppingItem,
  User,
} from './types';

type TabId =
  | 'dashboard'
  | 'inventory'
  | 'add'
  | 'history'
  | 'scanner'
  | 'barcode'
  | 'cook'
  | 'assistant'
  | 'shopping'
  | 'notifications'
  | 'feedback'
  | 'donations'
  | 'profile';

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [hasAdmin, setHasAdmin] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [editingFood, setEditingFood] = useState<FoodItem | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await api.snapshot();
      setSnapshot(data);
    } catch (err) {
      console.error('Snapshot load error:', err);
    }
  }, []);

  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setHasAdmin(res.hasAdmin);
        setCurrentUser(res.user);
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setSnapshot(null);
      return;
    }
    loadSnapshot();

    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    const startFallback = () => {
      if (!fallbackTimer) {
        fallbackTimer = setInterval(() => {
          loadSnapshot();
        }, 6000);
      }
    };

    const eventSource = new EventSource('/api/stream', { withCredentials: true });
    eventSource.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type?: string };
        if (parsed.type === 'sync') {
          loadSnapshot();
        }
      } catch {
        // Ignore heartbeat
      }
    };
    eventSource.onerror = () => {
      startFallback();
    };

    return () => {
      eventSource.close();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [currentUser, loadSnapshot]);

  const navigate = (tab: string) => {
    setActiveTab(tab as TabId);
    setMobileMenuOpen(false);
    if (tab !== 'add') setEditingFood(null);
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setAuthToken(null);
    setCurrentUser(null);
    setSnapshot(null);
    setActiveTab('dashboard');
    setAssistantDrawerOpen(false);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8F6] text-sm text-[#5A6D62]">
        Loading FreshGuard...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthScreen
        hasAdmin={hasAdmin}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          showToast(`Signed in as ${user.name}`);
        }}
      />
    );
  }

  const foods = snapshot?.foods || [];
  const history = snapshot?.history || [];
  const shopping = snapshot?.shopping || [];
  const feedback = snapshot?.feedback || [];
  const donations = snapshot?.donations || [];
  const notifications = snapshot?.notifications || [];
  const videos = snapshot?.videos || [];
  const freshnessScans = snapshot?.freshnessScans || [];
  const barcodeScans = snapshot?.barcodeScans || [];
  const cookCoachLogs = snapshot?.cookCoachLogs || [];
  const emailLogs = snapshot?.emailLogs || [];
  const chatMessages = snapshot?.chatMessages || [];

  const urgentCount = foods.filter((f) => f.status === 'active' && daysUntil(f.expiryDate) <= 7).length;
  const unreadNotifs = notifications.filter((n) => !n.read).length + urgentCount;

  const navItems: Array<{ id: TabId; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutGrid className="w-4 h-4" /> },
    { id: 'assistant', label: 'Voice & Chat AI', icon: <Bot className="w-4 h-4" /> },
    { id: 'inventory', label: 'Food Inventory', icon: <Package className="w-4 h-4" /> },
    { id: 'history', label: 'History', icon: <History className="w-4 h-4" /> },
    { id: 'scanner', label: 'AI Freshness', icon: <Camera className="w-4 h-4" /> },
    { id: 'barcode', label: 'Barcode Scan', icon: <ScanBarcode className="w-4 h-4" /> },
    { id: 'cook', label: 'Cooking Videos', icon: <Video className="w-4 h-4" /> },
    { id: 'shopping', label: 'Shopping & Stores', icon: <ShoppingCart className="w-4 h-4" />, count: shopping.length || undefined },
    { id: 'notifications', label: 'Email & Alerts', icon: <Bell className="w-4 h-4" />, count: unreadNotifs || undefined },
    { id: 'feedback', label: 'Feedback & Rating', icon: <Star className="w-4 h-4" /> },
    { id: 'donations', label: 'Food Donations', icon: <HeartHandshake className="w-4 h-4" /> },
    { id: 'profile', label: 'Profile & Database', icon: <UserIcon className="w-4 h-4" /> },
  ];

  const handleSaveFood = async (payload: Partial<FoodItem>, editId?: string) => {
    if (editId) {
      await api.updateFood(editId, payload);
      showToast('Food item updated');
    } else {
      await api.createFood(payload);
      showToast('Added to live database');
    }
    await loadSnapshot();
  };

  const handleChangeStatus = async (id: string, status: FoodStatus) => {
    await api.updateFood(id, { status });
    showToast(`Marked as ${status}`);
    await loadSnapshot();
  };

  const handleDeleteFood = async (id: string) => {
    await api.deleteFood(id);
    showToast('Food item removed');
    await loadSnapshot();
  };

  const handleAddShopping = async (payload: Partial<ShoppingItem>) => {
    await api.addShoppingItem(payload);
    showToast(`Added ${payload.name} to shopping list`);
    await loadSnapshot();
  };

  const handleMoveShoppingToPantry = async (item: ShoppingItem) => {
    const days = MARKET_SHELF_DAYS[item.category] || 7;
    await api.createFood({
      name: item.name,
      category: item.category,
      qty: item.qty,
      unit: item.unit,
      price: item.estimatedPrice,
      purchaseDate: todayIso(),
      expiryDate: addDaysIso(days),
      location: ['Dry Fruits', 'Grains', 'Junk Food'].includes(item.category) ? 'Pantry' : 'Refrigerator',
    });
    await api.deleteShoppingItem(item.id);
    showToast(`${item.name} moved to pantry`);
    await loadSnapshot();
  };

  const handleAddPantryFromCatalogue = async (
    name: string,
    category: string,
    unit: string,
    price: number
  ) => {
    const days = MARKET_SHELF_DAYS[category] || 7;
    await api.createFood({
      name,
      category,
      qty: 1,
      unit,
      price,
      purchaseDate: todayIso(),
      expiryDate: addDaysIso(days),
      location: ['Dry Fruits', 'Grains', 'Junk Food'].includes(category) ? 'Pantry' : 'Refrigerator',
    });
    showToast(`${name} added to pantry`);
    await loadSnapshot();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F8F6] text-[#14291E]">
      {/* Top Bar Contract: Brand — 5 single-line links — 1 primary CTA */}
      <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-md border-b border-[#E2EAE4] px-4 lg:px-8 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left"
        >
          <span className="w-8 h-8 rounded-lg bg-[#EAF5EE] flex items-center justify-center">
            <Leaf className="w-4 h-4 text-[#157A45]" />
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-[#14291E]">
            FreshGuard
          </span>
        </button>

        <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[#4A5D52]">
          <button
            type="button"
            onClick={() => navigate('assistant')}
            className="hover:text-[#157A45] transition-colors whitespace-nowrap shrink-0"
          >
            Voice &amp; Chat
          </button>
          <button
            type="button"
            onClick={() => navigate('scanner')}
            className="hover:text-[#157A45] transition-colors whitespace-nowrap shrink-0"
          >
            Freshness Scan
          </button>
          <button
            type="button"
            onClick={() => navigate('barcode')}
            className="hover:text-[#157A45] transition-colors whitespace-nowrap shrink-0"
          >
            Barcode Scan
          </button>
          <button
            type="button"
            onClick={() => navigate('cook')}
            className="hover:text-[#157A45] transition-colors whitespace-nowrap shrink-0"
          >
            Cook Videos
          </button>
          <button
            type="button"
            onClick={() => navigate('shopping')}
            className="hover:text-[#157A45] transition-colors whitespace-nowrap shrink-0"
          >
            Shopping
          </button>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setEditingFood(null);
              navigate('add');
            }}
            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Food</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            className="hidden lg:inline-flex min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-xs font-semibold text-[#31473B] items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log out</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 shrink-0 flex-col justify-between bg-white border-r border-[#E2EAE4] p-4">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active =
                activeTab === item.id || (activeTab === 'add' && item.id === 'inventory');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`w-full min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-medium flex items-center justify-between transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#EAF5EE] text-[#157A45] font-semibold'
                      : 'text-[#4A5D52] hover:bg-[#F5F8F6] hover:text-[#14291E]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span className="text-xs font-mono tabular-nums text-[#157A45] font-semibold">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 mt-4 border-t border-[#EDF2EE] px-2 text-xs text-[#5A6D62]">
            <div className="font-semibold text-[#14291E] truncate">{currentUser.name}</div>
            <div className="truncate mt-0.5">{currentUser.email}</div>
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-7xl mx-auto w-full">
          {activeTab === 'dashboard' && (
            <DashboardView
              foods={foods}
              donations={donations}
              onNavigate={navigate}
              onQuickStatus={handleChangeStatus}
            />
          )}

          {activeTab === 'assistant' && (
            <AssistantView
              messages={chatMessages}
              onRefresh={loadSnapshot}
              onNavigate={navigate}
            />
          )}

          {(activeTab === 'inventory' || activeTab === 'add' || activeTab === 'history') && (
            <InventoryAndHistoryView
              foods={foods}
              history={history}
              editingFood={editingFood}
              initialMode={activeTab === 'add' ? 'add' : activeTab === 'history' ? 'history' : 'inventory'}
              onStartEdit={(item) => setEditingFood(item)}
              onSaveFood={handleSaveFood}
              onChangeStatus={handleChangeStatus}
              onDeleteFood={handleDeleteFood}
              onAddToShopping={(item) =>
                handleAddShopping({
                  name: item.name,
                  category: item.category,
                  qty: 1,
                  unit: item.unit,
                  estimatedPrice: item.price,
                })
              }
            />
          )}

          {(activeTab === 'scanner' || activeTab === 'barcode') && (
            <ScannerAndFreshnessView
              initialMode={activeTab}
              freshnessScans={freshnessScans}
              barcodeScans={barcodeScans}
              onRefresh={loadSnapshot}
              onAddFood={async (payload) => {
                await api.createFood(payload);
                showToast('Added to live database');
                await loadSnapshot();
              }}
            />
          )}

          {activeTab === 'cook' && (
            <CookingVideoCoachView
              videos={videos}
              foods={foods}
              cookCoachLogs={cookCoachLogs}
              currentUser={currentUser}
              onRefresh={loadSnapshot}
              onVideoUploaded={(vid: CookingVideo) => {
                showToast(`Saved "${vid.title}"`);
                loadSnapshot();
              }}
              onVideoDeleted={async (id: string) => {
                await api.deleteCookingVideo(id);
                showToast('Cooking guide removed');
                await loadSnapshot();
              }}
            />
          )}

          {(activeTab === 'shopping' || activeTab === 'donations') && (
            <ShoppingAndCommunityView
              mode={activeTab}
              currentUser={currentUser}
              foods={foods}
              shopping={shopping}
              donations={donations}
              onAddShopping={handleAddShopping}
              onToggleShopping={async (id, checked) => {
                await api.updateShoppingItem(id, { checked });
                await loadSnapshot();
              }}
              onDeleteShopping={async (id) => {
                await api.deleteShoppingItem(id);
                await loadSnapshot();
              }}
              onMoveShoppingToPantry={handleMoveShoppingToPantry}
              onAddPantryFromCatalogue={handleAddPantryFromCatalogue}
              onCreateDonation={async (foodId, qty, location, notes) => {
                await api.createDonation(foodId, qty, location, notes);
                showToast('Surplus donation published');
                await loadSnapshot();
              }}
              onCompleteDonation={async (id) => {
                await api.completeDonation(id);
                showToast('Donation marked completed');
                await loadSnapshot();
              }}
            />
          )}

          {(activeTab === 'notifications' ||
            activeTab === 'feedback' ||
            activeTab === 'profile') && (
            <AlertsFeedbackProfileView
              mode={activeTab}
              currentUser={currentUser}
              foods={foods}
              notifications={notifications}
              emailLogs={emailLogs}
              feedback={feedback}
              allUsers={snapshot?.users}
              databaseStats={snapshot?.databaseStats}
              smtpConfigured={Boolean(snapshot?.smtpConfigured)}
              appUrl={snapshot?.appUrl || window.location.origin}
              onMarkAllRead={async () => {
                await api.markAllNotificationsRead();
                showToast('Notifications marked read');
                await loadSnapshot();
              }}
              onSendEmail={async (to, subject, customMsg) => {
                const res = await api.sendEmailAlert(to, subject, customMsg);
                showToast('Email notification processed');
                await loadSnapshot();
                return res;
              }}
              onSubmitFeedback={async (rating, category, comment) => {
                await api.submitFeedback(rating, category, comment);
                showToast('Thank you for your feedback');
                await loadSnapshot();
              }}
            />
          )}
        </main>
      </div>

      {/* Desktop Floating Quick Assistant Trigger (when not on the Assistant tab) */}
      {activeTab !== 'assistant' && (
        <div className="hidden lg:block fixed bottom-6 right-6 z-40">
          {assistantDrawerOpen ? (
            <div className="w-[400px] h-[540px] bg-white rounded-2xl border border-[#D7E2DA] shadow-2xl flex flex-col overflow-hidden">
              <div className="flex justify-end px-2 pt-2 bg-white">
                <button
                  type="button"
                  onClick={() => setAssistantDrawerOpen(false)}
                  className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-[#F3F7F4] flex items-center justify-center text-[#5A6D62]"
                  title="Close assistant"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <AssistantView
                  messages={chatMessages}
                  onRefresh={loadSnapshot}
                  onNavigate={(tab) => {
                    navigate(tab);
                    setAssistantDrawerOpen(false);
                  }}
                  compact
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAssistantDrawerOpen(true)}
              className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold shadow-lg inline-flex items-center gap-2"
            >
              <Bot className="w-4 h-4" />
              <span>Voice &amp; Chat Help</span>
            </button>
          )}
        </div>
      )}

      {/* Mobile Bottom Tab Bar (Thumb Zone) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E2EAE4] grid grid-cols-5 h-16 pb-safe">
        {[
          { id: 'dashboard' as TabId, label: 'Home', icon: <LayoutGrid className="w-5 h-5" /> },
          { id: 'assistant' as TabId, label: 'Voice AI', icon: <Bot className="w-5 h-5" /> },
          { id: 'scanner' as TabId, label: 'Scan AI', icon: <Camera className="w-5 h-5" /> },
          { id: 'cook' as TabId, label: 'Cook', icon: <Video className="w-5 h-5" /> },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigate(tab.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                active ? 'text-[#157A45]' : 'text-[#5A6D62]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            mobileMenuOpen ? 'text-[#157A45]' : 'text-[#5A6D62]'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Bottom Sheet */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end">
          <div className="w-full bg-white rounded-t-3xl p-5 pb-8 max-h-[82vh] overflow-y-auto space-y-4">
            <div className="w-10 h-1.5 bg-[#D7E2DA] rounded-full mx-auto" />
            <div className="flex items-center justify-between">
              <div>
                <div className="font-display font-bold text-[#14291E]">{currentUser.name}</div>
                <div className="text-xs text-[#5A6D62]">{currentUser.email}</div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-[#5A6D62]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {navItems
                .filter((x) => !['dashboard', 'assistant', 'scanner', 'cook'].includes(x.id))
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center justify-between ${
                      activeTab === item.id
                        ? 'bg-[#EAF5EE] border-[#157A45] text-[#157A45]'
                        : 'bg-[#FAFDFB] border-[#E2EAE4] text-[#14291E]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.count !== undefined && item.count > 0 && (
                      <span className="font-mono text-[#157A45]">{item.count}</span>
                    )}
                  </button>
                ))}
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-sm font-semibold flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-20 lg:bottom-6 left-4 lg:left-auto lg:right-6 z-50 bg-[#14291E] text-white text-sm font-medium px-4 py-3 rounded-xl shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
