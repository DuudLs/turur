import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  QuoteBuilder,
  type ClientOption,
  type CreatedQuoteResponse,
} from './components/QuoteBuilder';
import { PublicQuoteView } from './components/PublicQuoteView';

interface UserInfo {
  id: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'USER';
}

interface ClientRecord extends ClientOption {
  email: string;
  phone: string | null;
  notes: string | null;
  ownerId: string;
  createdAt: string;
}

interface QuoteRecord {
  id: string;
  quoteNumber: string;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED';
  publicToken: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  validUntil: string;
  respondedAt: string | null;
  createdAt: string;
  client: {
    id: string;
    name: string;
    companyName: string | null;
  };
  owner: {
    id: string;
    name: string;
    email: string;
  };
}

type Tab = 'builder' | 'quotes' | 'clients';

const eurFormatter = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const STATUS_STYLE: Record<QuoteRecord['status'], string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  SENT: 'bg-amber-100 text-amber-800',
  ACCEPTED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-rose-100 text-rose-700',
};

function getPublicTokenFromPath(): string | null {
  const match = window.location.pathname.match(/^\/quote\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const publicToken = getPublicTokenFromPath();
  if (publicToken) {
    return <PublicQuoteView publicToken={publicToken} />;
  }

  return <CrmApp />;
}

function CrmApp() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>('builder');

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Login form state
  const [email, setEmail] = useState('user@microcrm.local');
  const [password, setPassword] = useState('User123!');
  const [loginBusy, setLoginBusy] = useState(false);

  // New client form state
  const [clientName, setClientName] = useState('');
  const [clientCompany, setClientCompany] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientNotes, setClientNotes] = useState('');
  const [clientBusy, setClientBusy] = useState(false);

  const loadData = useCallback(async () => {
    const [clientsRes, quotesRes] = await Promise.all([
      fetch('/api/clients', { credentials: 'include' }),
      fetch('/api/quotes', { credentials: 'include' }),
    ]);

    if (clientsRes.ok) {
      const data = await clientsRes.json();
      setClients(data.clients ?? []);
    }
    if (quotesRes.ok) {
      const data = await quotesRes.json();
      setQuotes(data.quotes ?? []);
    }
  }, []);

  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        return (data.user as UserInfo) ?? null;
      })
      .then((u) => {
        setUser(u);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  useEffect(() => {
    if (user) {
      void loadData();
    }
  }, [user, loadData]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Login failed');
        return;
      }
      setUser(data.user as UserInfo);
    } catch {
      setError('Network error while signing in.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    setUser(null);
    setClients([]);
    setQuotes([]);
    setNotice(null);
    setError(null);
  }

  async function handleCreateClient(e: FormEvent) {
    e.preventDefault();
    setClientBusy(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: clientName,
          companyName: clientCompany || null,
          email: clientEmail,
          phone: clientPhone || null,
          notes: clientNotes || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Could not create client');
        return;
      }
      setClientName('');
      setClientCompany('');
      setClientEmail('');
      setClientPhone('');
      setClientNotes('');
      setNotice(`Client "${data.client.name}" added.`);
      await loadData();
    } catch {
      setError('Network error while creating client.');
    } finally {
      setClientBusy(false);
    }
  }

  async function handleMarkSent(quoteId: string) {
    setError(null);
    setNotice(null);

    const res = await fetch(`/api/quotes/${encodeURIComponent(quoteId)}/send`, {
      method: 'PATCH',
      credentials: 'include',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setError(data?.error || 'Failed to mark quote as sent');
      return;
    }

    setNotice(`Quote ${data.quote.quoteNumber} is now SENT and publicly accessible.`);
    await loadData();
  }

  function handleQuoteCreated(quote: CreatedQuoteResponse) {
    setNotice(`Quote ${quote.quoteNumber} saved as DRAFT.`);
    void loadData();
  }

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Micro-CRM...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            Micro-CRM &amp; Quote Generator
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
            Sign in to workspace
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Authenticated via HttpOnly JWT cookie.
          </p>

          {error && (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-slate-700"
              >
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-sm font-medium text-slate-700"
              >
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {loginBusy ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <div className="mt-6 rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">Seeded demo accounts</p>
            <div className="mt-2 flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEmail('user@microcrm.local');
                  setPassword('User123!');
                }}
                className="text-left text-indigo-600 hover:underline"
              >
                USER: user@microcrm.local / User123!
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail('admin@microcrm.local');
                  setPassword('Admin123!');
                }}
                className="text-left text-indigo-600 hover:underline"
              >
                ADMIN: admin@microcrm.local / Admin123!
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-6">
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-900">
                Micro-CRM
              </p>
              <p className="text-xs text-slate-500">Quote Generator</p>
            </div>

            <nav className="flex gap-1">
              {(
                [
                  ['builder', 'New Quote'],
                  ['quotes', `Quotes (${quotes.length})`],
                  ['clients', `Clients (${clients.length})`],
                ] as Array<[Tab, string]>
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab);
                    setNotice(null);
                    setError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    activeTab === tab
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-sm font-medium text-slate-900">{user.name}</p>
              <p className="text-xs text-slate-500">
                {user.email} ·{' '}
                <span className="font-semibold text-indigo-600">{user.role}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {activeTab === 'builder' && (
          <QuoteBuilder
            clients={clients}
            currency="EUR"
            defaultTaxRate={22}
            onCreated={handleQuoteCreated}
            onCancel={() => setActiveTab('quotes')}
          />
        )}

        {activeTab === 'quotes' && (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h1 className="text-lg font-semibold text-slate-900">Quotes</h1>
              <button
                type="button"
                onClick={() => setActiveTab('builder')}
                className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
              >
                + New Quote
              </button>
            </div>

            {quotes.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                No quotes yet. Create your first quote in the Quote Builder.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-6 py-3">Number</th>
                      <th className="px-6 py-3">Client</th>
                      {user.role === 'ADMIN' && <th className="px-6 py-3">Owner</th>}
                      <th className="px-6 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Total</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {quotes.map((q) => (
                      <tr key={q.id}>
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          {q.quoteNumber}
                        </td>
                        <td className="px-6 py-4 text-slate-700">
                          <div>{q.client.name}</div>
                          {q.client.companyName && (
                            <div className="text-xs text-slate-500">
                              {q.client.companyName}
                            </div>
                          )}
                        </td>
                        {user.role === 'ADMIN' && (
                          <td className="px-6 py-4 text-xs text-slate-600">
                            {q.owner.name}
                          </td>
                        )}
                        <td className="px-6 py-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[q.status]}`}
                          >
                            {q.status}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right font-semibold tabular-nums text-slate-900">
                          {eurFormatter.format(Number(q.total))}
                        </td>
                        <td className="px-6 py-4 text-right">
                          {q.status === 'DRAFT' ? (
                            <button
                              type="button"
                              onClick={() => void handleMarkSent(q.id)}
                              className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-600"
                            >
                              Mark as Sent
                            </button>
                          ) : (
                            <a
                              href={`/quote/${q.publicToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                            >
                              Open Public Link
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'clients' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
              <h1 className="text-lg font-semibold text-slate-900">Clients</h1>
              <p className="mt-1 text-xs text-slate-500">
                {user.role === 'ADMIN'
                  ? 'Viewing all clients across the workspace.'
                  : 'Viewing only clients owned by your account.'}
              </p>

              <div className="mt-4 divide-y divide-slate-100">
                {clients.map((c) => (
                  <div key={c.id} className="py-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {c.name}
                          {c.companyName && (
                            <span className="ml-2 font-normal text-slate-500">
                              — {c.companyName}
                            </span>
                          )}
                        </p>
                        <p className="text-sm text-slate-600">
                          {c.email}
                          {c.phone ? ` · ${c.phone}` : ''}
                        </p>
                      </div>
                    </div>
                    {c.notes && (
                      <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        {c.notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">Add Client</h2>
              <form onSubmit={handleCreateClient} className="mt-4 space-y-3">
                <input
                  required
                  placeholder="Full name"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  placeholder="Company (optional)"
                  value={clientCompany}
                  onChange={(e) => setClientCompany(e.target.value)}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  placeholder="Phone (optional)"
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <textarea
                  rows={2}
                  placeholder="Internal notes (hidden from public quote)"
                  value={clientNotes}
                  onChange={(e) => setClientNotes(e.target.value)}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={clientBusy}
                  className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {clientBusy ? 'Adding...' : 'Add Client'}
                </button>
              </form>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
