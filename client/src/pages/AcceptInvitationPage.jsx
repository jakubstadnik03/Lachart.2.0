import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthProvider';
import i18n, { useTranslation } from '../i18n';

const AcceptInvitationPage = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const { login } = useAuth();
  const { t } = useTranslation('auth');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [invitationInfo, setInvitationInfo] = useState(null); // { email, name, needsRegistration }

  // Registration form state (only for new users)
  const [form, setForm] = useState({ name: '', surname: '', password: '', confirm: '' });
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    const verifyInvitation = async () => {
      try {
        const res = await api.get(`/user/verify-invitation-token/${token}`);
        setInvitationInfo(res.data);
        // A coach may have filled the name in already; start from it.
        setForm((p) => ({ ...p, name: res.data?.name || '', surname: res.data?.surname || '' }));
        setLoading(false);
      } catch (err) {
        setError(err.response?.data?.error || i18n.t('auth:invite.invalid'));
        setLoading(false);
      }
    };
    verifyInvitation();
  }, [token]);

  // Existing user — just accept and go to dashboard
  const handleAcceptInvitation = async () => {
    try {
      setSubmitting(true);
      await api.post(`/user/accept-invitation/${token}`);
      navigate('/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || t('invite.acceptError'));
      setSubmitting(false);
    }
  };

  // New user — complete registration and log in
  const handleRegister = async (e) => {
    e.preventDefault();
    setFormError(null);
    if (!form.name.trim() || !form.surname.trim()) return setFormError(t('invite.nameRequired'));
    if (form.password.length < 6) return setFormError(t('invite.passwordShort'));
    if (form.password !== form.confirm) return setFormError(t('invite.mismatch'));

    try {
      setSubmitting(true);
      const res = await api.post(`/user/complete-registration/${token}`, {
        name: form.name.trim(),
        surname: form.surname.trim(),
        password: form.password,
      });
      // Log the user in with the returned JWT (token + user bypasses password login)
      if (res.data.token && login) {
        await login(null, null, res.data.token, res.data.user);
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      setFormError(err.response?.data?.error || t('invite.registerFailed'));
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950">
        <div className="text-center text-slate-100">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-violet-400 mx-auto" />
          <p className="mt-4 text-sm text-slate-300">{t('invite.checking')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 px-4">
      <div className="max-w-md w-full">
        <div className="mb-6 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] uppercase tracking-[0.16em] text-slate-300">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            {t('invite.badge')}
          </div>
        </div>

        <div className="bg-slate-950/70 border border-white/10 shadow-[0_18px_45px_rgba(15,23,42,0.74)] rounded-2xl sm:rounded-3xl p-6 sm:p-8 backdrop-blur-xl">
          {error ? (
            <>
              <h1 className="text-xl sm:text-2xl font-semibold text-white text-center">{t('invite.problem')}</h1>
              <p className="mt-3 text-sm text-slate-300 text-center">{error}</p>
              <div className="mt-6 flex flex-col sm:flex-row gap-3">
                <button onClick={() => navigate('/login')} className="w-full inline-flex justify-center items-center rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-sm font-medium text-slate-50 hover:bg-white/10 transition-colors">{t('shared.goToLogin')}</button>
                <button onClick={() => navigate('/')} className="w-full inline-flex justify-center items-center rounded-xl border border-transparent bg-slate-100 px-3 py-2.5 text-sm font-medium text-slate-900 hover:bg-white transition-colors">{t('invite.backHome')}</button>
              </div>
            </>
          ) : invitationInfo?.needsRegistration ? (
            /* ── NEW USER: registration form ── */
            <>
              <h1 className="text-xl sm:text-2xl font-semibold text-white text-center">{t('invite.createTitle')}</h1>
              <p className="mt-2 text-sm text-slate-400 text-center">
                {t('invite.createIntro')}
              </p>
              {invitationInfo.email && (
                <div className="mt-3 text-center">
                  <span className="text-xs px-2.5 py-1 rounded-full bg-white/10 text-slate-300">{invitationInfo.email}</span>
                </div>
              )}

              <div className="mt-5 rounded-xl border border-white/10 bg-gradient-to-br from-violet-500/15 via-slate-900/40 to-sky-400/10 px-4 py-3 text-xs text-slate-200">
                <p className="font-medium text-slate-50">{t('invite.whatRegister')}</p>
                <ul className="mt-2 space-y-1.5 list-disc list-inside text-[11px] text-slate-200/90">
                  <li>{t('invite.register1')}</li>
                  <li>{t('invite.register2')}</li>
                  <li>{t('invite.register3')}</li>
                </ul>
              </div>

              <form onSubmit={handleRegister} className="mt-6 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">{t('common:people.firstName')}</label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                      placeholder={t('invite.namePlaceholder')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">{t('invite.surname')}</label>
                    <input
                      type="text"
                      required
                      value={form.surname}
                      onChange={e => setForm(p => ({ ...p, surname: e.target.value }))}
                      className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                      placeholder={t('invite.surnamePlaceholder')}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">{t('common:people.password')}</label>
                  <input
                    type="password"
                    required
                    value={form.password}
                    onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                    placeholder={t('invite.passwordPlaceholder')}
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">{t('invite.confirmPassword')}</label>
                  <input
                    type="password"
                    required
                    value={form.confirm}
                    onChange={e => setForm(p => ({ ...p, confirm: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                    placeholder={t('invite.repeatPassword')}
                  />
                </div>
                {formError && <p className="text-xs text-red-400 text-center">{formError}</p>}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 inline-flex justify-center items-center rounded-xl border border-transparent bg-gradient-to-r from-violet-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-violet-500/30 hover:from-violet-400 hover:to-sky-300 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {submitting ? t('invite.creating') : t('invite.createJoin')}
                </button>
              </form>
            </>
          ) : (
            /* ── EXISTING USER: just accept ── */
            <>
              <h1 className="text-xl sm:text-2xl font-semibold text-white text-center">{t('invite.joinTitle')}</h1>
              <p className="mt-3 text-sm text-slate-300 text-center">
                {t('invite.joinIntro')}
              </p>

              <div className="mt-5 rounded-xl border border-white/10 bg-gradient-to-br from-violet-500/15 via-slate-900/40 to-sky-400/10 px-4 py-3 text-xs text-slate-200">
                <p className="font-medium text-slate-50">{t('invite.whatAccept')}</p>
                <ul className="mt-2 space-y-1.5 list-disc list-inside text-[11px] text-slate-200/90">
                  <li>{t('invite.accept1')}</li>
                  <li>{t('invite.accept2')}</li>
                  <li>{t('invite.accept3')}</li>
                </ul>
              </div>

              <div className="mt-7 space-y-3">
                <button
                  onClick={handleAcceptInvitation}
                  disabled={submitting}
                  className="w-full inline-flex justify-center items-center rounded-xl border border-transparent bg-gradient-to-r from-violet-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-violet-500/30 hover:from-violet-400 hover:to-sky-300 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {submitting ? t('invite.accepting') : t('invite.accept')}
                </button>
                <button onClick={() => navigate('/dashboard')} className="w-full inline-flex justify-center items-center rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-slate-100 hover:bg-white/10 transition-colors">
                  {t('invite.later')}
                </button>
              </div>

              <p className="mt-4 text-[11px] text-center text-slate-400">
                {t('invite.ignore')}
              </p>
            </>
          )}
        </div>

        <p className="mt-4 text-[10px] text-center text-slate-500">{t('invite.footer')}</p>
      </div>
    </div>
  );
};

export default AcceptInvitationPage;
