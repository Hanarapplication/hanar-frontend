'use client';

import Link from 'next/link';
import { useDarkMode } from '@/context/DarkModeContext';
import { useRouter } from 'next/navigation';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { unregisterCurrentDevicePushToken } from '@/components/FcmTokenHandler';
import PushNotificationToggle from '@/components/PushNotificationToggle';
import toast from 'react-hot-toast';
import { AlertTriangle, X } from 'lucide-react';
import { spokenLanguagesWithDialects, predefinedLanguageCodes } from '@/utils/languages';

const DELETE_REASONS = [
  { value: 'want_break', labelKey: 'I want a break' },
  { value: 'not_useful', labelKey: 'Not useful for me' },
  { value: 'too_much_spam', labelKey: 'Too many emails / spam' },
  { value: 'privacy', labelKey: 'Privacy concerns' },
  { value: 'other', labelKey: 'Other' },
];

export default function SettingsPage() {
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { effectiveLang } = useLanguage();
  const router = useRouter();
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<'warning' | 'reason' | 'confirm'>('warning');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteOtherText, setDeleteOtherText] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [spokenLanguages, setSpokenLanguages] = useState<string[]>([]);
  const [spokenLanguagesLoading, setSpokenLanguagesLoading] = useState(true);
  const [spokenLanguagesSaving, setSpokenLanguagesSaving] = useState(false);
  const [newLanguageInput, setNewLanguageInput] = useState('');

  useEffect(() => {
    const check = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) router.replace('/login');
    };
    check();
  }, [router]);

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from('registeredaccounts')
        .select('spoken_languages')
        .eq('user_id', user.id)
        .maybeSingle();
      setSpokenLanguages(Array.isArray(data?.spoken_languages) ? data.spoken_languages : []);
      setSpokenLanguagesLoading(false);
    };
    load();
  }, []);

  const saveSpokenLanguages = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    setSpokenLanguagesSaving(true);
    try {
      const { error } = await supabase
        .from('registeredaccounts')
        .update({ spoken_languages: spokenLanguages })
        .eq('user_id', user.id);
      if (error) throw error;
      toast.success(t(effectiveLang, 'Spoken languages saved.'));
    } catch (e) {
      toast.error(t(effectiveLang, 'Failed to save.'));
    } finally {
      setSpokenLanguagesSaving(false);
    }
  };

  const openDeleteModal = () => {
    setDeleteModalOpen(true);
    setDeleteStep('warning');
    setDeleteReason('');
    setDeleteOtherText('');
    setDeleteConfirmText('');
  };

  const closeDeleteModal = () => {
    if (!deleting) {
      setDeleteModalOpen(false);
      setDeleteStep('warning');
      setDeleteReason('');
      setDeleteOtherText('');
      setDeleteConfirmText('');
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteStep === 'warning') {
      setDeleteStep('reason');
      return;
    }
    if (deleteStep === 'reason') {
      if (!deleteReason) {
        toast.error(t(effectiveLang, 'Please select a reason.'));
        return;
      }
      setDeleteStep('confirm');
      return;
    }
    // confirm step
    const confirmKeyword = 'DELETE';
    if (deleteConfirmText.trim() !== confirmKeyword) {
      toast.error(t(effectiveLang, 'Please type DELETE to confirm.'));
      return;
    }

    setDeleting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          reason: deleteReason,
          otherText: deleteReason === 'other' ? deleteOtherText : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error(data?.error || t(effectiveLang, 'Failed to delete account.'));
        setDeleting(false);
        return;
      }

      await unregisterCurrentDevicePushToken(session?.access_token ?? null);
      await supabase.auth.signOut();
      if (typeof window !== 'undefined') {
        localStorage.removeItem('userType');
      }
      toast.success(t(effectiveLang, 'Your account has been deleted.'));
      closeDeleteModal();
      router.replace('/');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(effectiveLang, 'Something went wrong.'));
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-10">
      <h1 className="text-2xl font-bold text-rose-700 dark:text-rose-300 mb-6">{t(effectiveLang, 'Settings')}</h1>

      {/* Dark Mode Toggle */}
      <div className="mb-6 flex items-center justify-between">
        <span className="font-medium text-gray-700 dark:text-gray-200">🌙 {t(effectiveLang, 'Dark mode')}</span>
        <label className="inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={darkMode}
            onChange={toggleDarkMode}
            className="sr-only"
          />
          <div className="w-11 h-6 bg-gray-300 dark:bg-gray-600 rounded-full shadow-inner relative transition">
            <div
              className={`absolute left-1 top-1 w-4 h-4 bg-white rounded-full shadow transform transition-transform ${
                darkMode ? 'translate-x-5' : ''
              }`}
            />
          </div>
        </label>
      </div>

      {/* Push Notifications */}
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-gray-100 mb-3">{t(effectiveLang, 'Notifications')}</h2>
        <PushNotificationToggle />
      </div>

      {/* Legal — public pages (no auth required to view) */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-slate-50/90 p-4 dark:border-gray-600 dark:bg-gray-800/50">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-gray-100 mb-2">
          {t(effectiveLang, 'Legal')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-gray-400 mb-3">
          {t(effectiveLang, 'Review our policies or request account deletion.')}
        </p>
        <ul className="space-y-2 text-sm font-medium">
          <li>
            <Link
              href="/privacy"
              className="text-indigo-600 hover:text-indigo-800 underline underline-offset-2 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              {t(effectiveLang, 'Privacy Policy')}
            </Link>
          </li>
          <li>
            <Link
              href="/terms"
              className="text-indigo-600 hover:text-indigo-800 underline underline-offset-2 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              {t(effectiveLang, 'Terms of Service')}
            </Link>
          </li>
          <li>
            <Link
              href="/child-safety"
              className="text-indigo-600 hover:text-indigo-800 underline underline-offset-2 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              Child Safety Standards
            </Link>
          </li>
          <li>
            <Link
              href="/delete-account"
              className="text-indigo-600 hover:text-indigo-800 underline underline-offset-2 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              {t(effectiveLang, 'Delete account')}
            </Link>
          </li>
        </ul>
      </div>

      {/* Spoken languages (individual) – for ads and matching */}
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-gray-100 mb-2">
          {t(effectiveLang, 'Spoken languages')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-gray-400 mb-3">
          {t(effectiveLang, 'Used for relevant ads and content. Select languages you speak.')}
        </p>
        {spokenLanguagesLoading ? (
          <p className="text-sm text-slate-500">{t(effectiveLang, 'Loading...')}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-gray-600 p-3 bg-slate-50 dark:bg-gray-800/50">
              {spokenLanguagesWithDialects.map((lang) => {
                const selected = spokenLanguages.includes(lang.code);
                return (
                  <label
                    key={lang.code}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm cursor-pointer transition-colors ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-600 dark:text-gray-400 hover:border-indigo-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() =>
                        setSpokenLanguages((prev) =>
                          selected ? prev.filter((c) => c !== lang.code) : [...prev, lang.code]
                        )
                      }
                      className="sr-only"
                    />
                    <span aria-hidden>{lang.flag}</span>
                    <span>{lang.label}</span>
                  </label>
                );
              })}
              {spokenLanguages.filter((c) => !predefinedLanguageCodes.has(c)).map((custom) => (
                <span
                  key={custom}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white dark:bg-gray-800 px-3 py-1.5 text-sm text-slate-700 dark:text-gray-300"
                >
                  <span aria-hidden>🌐</span>
                  <span>{custom}</span>
                  <button
                    type="button"
                    onClick={() => setSpokenLanguages((prev) => prev.filter((c) => c !== custom))}
                    className="ml-1 rounded-full p-0.5 hover:bg-slate-200 dark:hover:bg-gray-600"
                    aria-label={t(effectiveLang, 'Remove')}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newLanguageInput}
                onChange={(e) => setNewLanguageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const v = newLanguageInput.trim();
                    if (v && !spokenLanguages.includes(v)) {
                      setSpokenLanguages((prev) => [...prev, v]);
                      setNewLanguageInput('');
                    }
                  }
                }}
                placeholder={t(effectiveLang, 'Add another language')}
                className="rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-1.5 text-sm w-48"
              />
              <button
                type="button"
                onClick={() => {
                  const v = newLanguageInput.trim();
                  if (v && !spokenLanguages.includes(v)) {
                    setSpokenLanguages((prev) => [...prev, v]);
                    setNewLanguageInput('');
                  }
                }}
                className="rounded-lg bg-slate-200 dark:bg-gray-600 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-gray-200 hover:bg-slate-300 dark:hover:bg-gray-500"
              >
                {t(effectiveLang, 'Add')}
              </button>
            </div>
            <button
              type="button"
              onClick={saveSpokenLanguages}
              disabled={spokenLanguagesSaving}
              className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {spokenLanguagesSaving ? t(effectiveLang, 'Saving...') : t(effectiveLang, 'Save languages')}
            </button>
          </>
        )}
      </div>

      {/* Delete My Account */}
      <div className="mt-10 pt-8 border-t border-slate-200 dark:border-gray-600">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-gray-100 mb-2">
          {t(effectiveLang, 'Delete My Account')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-gray-400 mb-4">
          {t(effectiveLang, 'Permanently delete your account and all associated data. This cannot be undone.')}
        </p>
        <button
          type="button"
          onClick={openDeleteModal}
          className="inline-flex items-center gap-2 rounded-lg border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/20 px-4 py-2 text-sm font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 transition"
        >
          <AlertTriangle className="h-4 w-4" />
          {t(effectiveLang, 'Delete My Account')}
        </button>
      </div>

      {/* Delete account modal */}
      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-[11000] flex items-start justify-center bg-slate-900/35 px-3 pt-[max(1rem,env(safe-area-inset-top,0px))] backdrop-blur-md sm:pt-6"
          onClick={closeDeleteModal}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-white/60 bg-white/80 shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-gray-900/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-gray-700">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-gray-100">
                {t(effectiveLang, 'Delete My Account')}
              </h3>
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deleting}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {deleteStep === 'warning' && (
                <>
                  <div className="flex gap-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                    <AlertTriangle className="h-6 w-6 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="text-sm text-amber-800 dark:text-amber-200">
                      <p className="font-medium">{t(effectiveLang, 'This action cannot be undone.')}</p>
                      <p className="mt-1">
                        {t(effectiveLang, 'All your data, profile, and content will be permanently removed.')}
                      </p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-gray-400">
                    {t(effectiveLang, 'Are you sure you want to continue?')}
                  </p>
                </>
              )}

              {deleteStep === 'reason' && (
                <>
                  <p className="text-sm font-medium text-slate-700 dark:text-gray-300">
                    {t(effectiveLang, 'Why do you want to delete your account?')}
                  </p>
                  <div className="space-y-2">
                    {DELETE_REASONS.map((r) => (
                      <label
                        key={r.value}
                        className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-gray-600 hover:bg-slate-50 dark:hover:bg-gray-700/50 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="deleteReason"
                          value={r.value}
                          checked={deleteReason === r.value}
                          onChange={() => setDeleteReason(r.value)}
                          className="rounded-full border-slate-300"
                        />
                        <span className="text-sm text-slate-700 dark:text-gray-300">{t(effectiveLang, r.labelKey)}</span>
                      </label>
                    ))}
                  </div>
                  {deleteReason === 'other' && (
                    <textarea
                      placeholder={t(effectiveLang, 'Optional: tell us more...')}
                      value={deleteOtherText}
                      onChange={(e) => setDeleteOtherText(e.target.value)}
                      className="w-full mt-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-slate-900 dark:text-gray-100 text-sm placeholder:text-slate-400"
                      rows={3}
                      maxLength={500}
                    />
                  )}
                </>
              )}

              {deleteStep === 'confirm' && (
                <>
                  <p className="text-sm text-slate-600 dark:text-gray-400">
                    {t(effectiveLang, 'To confirm, type DELETE below and then click the button.')}
                  </p>
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-slate-900 dark:text-gray-100 placeholder:text-slate-400"
                  />
                </>
              )}
            </div>

            <div className="flex gap-3 p-4 border-t border-slate-200 dark:border-gray-700">
              {deleteStep === 'warning' && (
                <>
                  <button
                    type="button"
                    onClick={closeDeleteModal}
                    className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-gray-600 text-slate-700 dark:text-gray-300 font-medium"
                  >
                    {t(effectiveLang, 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteAccount}
                    className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-medium"
                  >
                    {t(effectiveLang, 'Continue')}
                  </button>
                </>
              )}
              {deleteStep === 'reason' && (
                <>
                  <button
                    type="button"
                    onClick={() => setDeleteStep('warning')}
                    className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-gray-600 text-slate-700 dark:text-gray-300 font-medium"
                  >
                    {t(effectiveLang, 'Back')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteAccount}
                    className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-medium"
                  >
                    {t(effectiveLang, 'Continue')}
                  </button>
                </>
              )}
              {deleteStep === 'confirm' && (
                <>
                  <button
                    type="button"
                    onClick={() => setDeleteStep('reason')}
                    disabled={deleting}
                    className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-gray-600 text-slate-700 dark:text-gray-300 font-medium"
                  >
                    {t(effectiveLang, 'Back')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteAccount}
                    disabled={deleting || deleteConfirmText.trim() !== 'DELETE'}
                    className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium"
                  >
                    {deleting ? t(effectiveLang, 'Deleting...') : t(effectiveLang, 'Delete my account')}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
