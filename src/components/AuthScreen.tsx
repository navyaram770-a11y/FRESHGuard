import React, { useState } from 'react';
import { Leaf, ShieldCheck, Smartphone, Sparkles, ArrowRight } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import type { User } from '../types';

interface AuthScreenProps {
  hasAdmin: boolean;
  onAuthenticated: (user: User) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ hasAdmin, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'claim-admin'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'donor'>('user');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await api.register(name, email, password, role);
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.claimAdmin(name, email, password);
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (demoRole: 'user' | 'donor') => {
    setError('');
    setLoading(true);
    try {
      const res = await api.demoLogin(demoRole);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open demo workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-white">
      <section className="hidden lg:flex lg:col-span-6 bg-[#0F5C35] text-white p-14 flex-col justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
            <Leaf className="w-5 h-5 text-[#A7F3D0]" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight">FreshGuard</span>
        </div>

        <div className="max-w-lg">
          <h1 className="font-display text-5xl font-bold leading-[1.08] tracking-tight text-balance">
            Track freshness, scan food, and cook with confidence.
          </h1>
          <p className="mt-6 text-lg text-[#D8EFE2] leading-relaxed">
            Sync your kitchen across phone and laptop in real time. Analyze food photos for freshness, scan product barcodes, send email expiry alerts, shop groceries, and follow uploaded cooking videos with step-by-step questions.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-6 pt-8 border-t border-white/15 text-sm text-[#D8EFE2]">
          <div>
            <Smartphone className="w-4 h-4 mb-2 text-[#A7F3D0]" />
            <div className="font-semibold text-white">Phone &amp; Laptop</div>
            <div className="text-xs text-[#BEE5CE] mt-0.5">Live real-time sync</div>
          </div>
          <div>
            <Sparkles className="w-4 h-4 mb-2 text-[#A7F3D0]" />
            <div className="font-semibold text-white">AI Freshness</div>
            <div className="text-xs text-[#BEE5CE] mt-0.5">Camera &amp; barcode scan</div>
          </div>
          <div>
            <ShieldCheck className="w-4 h-4 mb-2 text-[#A7F3D0]" />
            <div className="font-semibold text-white">Guided Cooking</div>
            <div className="text-xs text-[#BEE5CE] mt-0.5">Video &amp; step Q&amp;A</div>
          </div>
        </div>
      </section>

      <section className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 bg-[#F6F8F6] lg:bg-white">
        <div className="w-full max-w-md bg-white p-6 sm:p-8 rounded-2xl border border-[#E2EAE4] lg:border-0">
          <div className="flex items-center gap-2.5 lg:hidden mb-6">
            <div className="w-9 h-9 rounded-lg bg-[#EAF5EE] flex items-center justify-center">
              <Leaf className="w-5 h-5 text-[#157A45]" />
            </div>
            <span className="font-display text-xl font-bold text-[#14291E]">FreshGuard</span>
          </div>

          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            {mode === 'login'
              ? 'Sign in to FreshGuard'
              : mode === 'register'
              ? 'Create your account'
              : 'Set up Admin access'}
          </h2>
          <p className="text-sm text-[#5A6D62] mt-1.5 mb-6">
            {mode === 'login'
              ? 'Access your synced pantry, scanner, shopping list, and cooking videos.'
              : mode === 'register'
              ? 'Use your own email to receive real expiry alerts across devices.'
              : 'Claim first-run administrator ownership for managing all workspace records.'}
          </p>

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== 'login' && (
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Full name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg border border-[#D7E2DA] text-sm focus:outline-none focus:border-[#157A45] focus:ring-2 focus:ring-[#157A45]/15"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Email address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg border border-[#D7E2DA] text-sm focus:outline-none focus:border-[#157A45] focus:ring-2 focus:ring-[#157A45]/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1.5">
                Password {mode !== 'login' && <span className="font-normal text-[#6B7D72]">(min 6 chars)</span>}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'claim-admin' ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg border border-[#D7E2DA] text-sm focus:outline-none focus:border-[#157A45] focus:ring-2 focus:ring-[#157A45]/15"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Account type</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRole('user')}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                      role === 'user'
                        ? 'bg-[#EAF5EE] border-[#157A45] text-[#157A45]'
                        : 'bg-white border-[#D7E2DA] text-[#4A5D52]'
                    }`}
                  >
                    Home Cook
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('donor')}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                      role === 'donor'
                        ? 'bg-[#EAF5EE] border-[#157A45] text-[#157A45]'
                        : 'bg-white border-[#D7E2DA] text-[#4A5D52]'
                    }`}
                  >
                    Community Donor
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <span>
                {loading
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Sign in'
                  : mode === 'register'
                  ? 'Create account'
                  : 'Create Admin Account'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 pt-5 border-t border-[#E6EDE8]">
            <div className="text-xs font-medium text-[#5A6D62] mb-2.5">
              Quick live workspace access (syncs across phone &amp; laptop):
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo('user')}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-xs font-semibold text-[#14291E] transition-colors"
              >
                Open Demo Cook
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo('donor')}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-xs font-semibold text-[#14291E] transition-colors"
              >
                Open Demo Donor
              </button>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A6D62]">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className="text-[#157A45] font-semibold hover:underline"
              >
                New here? Create an account
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className="text-[#157A45] font-semibold hover:underline"
              >
                Back to sign in
              </button>
            )}

            {!hasAdmin && mode !== 'claim-admin' && (
              <button
                type="button"
                onClick={() => {
                  setMode('claim-admin');
                  setError('');
                }}
                className="text-[#5A6D62] hover:text-[#14291E] underline"
              >
                First-run Admin Setup
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
