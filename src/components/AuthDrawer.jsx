import { takeReturnTo } from './homework/hwApi.js';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import authService from '../services/authService.js';
import { useT } from '../i18n/index.jsx';
import { Drawer, Button, TextInput, Field, Alert } from './common/UIComponents.jsx';
import '../styles/globals.css';
import '../styles/pages/auth.css';

/** Password field with a show/hide toggle. */
function PasswordInput({ label, show, onToggle, disabled, required, ...props }) {
  const t = useT();
  return (
    <Field label={label} required={required}>
      {(ctl) => (
        <div className="auth-password">
          <input className="input" {...ctl} {...props} type={show ? 'text' : 'password'} disabled={disabled} />
          <Button
            variant="ghost"
            size="sm"
            className="btn-icon auth-toggle"
            onClick={onToggle}
            aria-label={show ? t('auth.hidePassword') : t('auth.showPassword')}
            aria-pressed={show}
            disabled={disabled}
            icon={show ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
          />
        </div>
      )}
    </Field>
  );
}

/**
 * AuthDrawer: sign in, register and password reset request for SRMIST accounts.
 * Props: isOpen, onClose, initialTab ('signin' | 'register'), pendingRoomPin
 */
export function AuthDrawer({ isOpen, onClose, initialTab = 'signin', pendingRoomPin = '' }) {
  const navigate = useNavigate();
  const t = useT();
  const DOMAIN_ERROR = t('auth.domainError');

  const [activeTab, setActiveTab] = useState(initialTab); // 'signin' | 'register' | 'forgot-password'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Sign-up step 2: the 6-digit code emailed to the new address.
  const [signup, setSignup] = useState(null); // { signupId, email }
  const [signupCode, setSignupCode] = useState('');
  const bodyRef = useRef(null);

  useEffect(() => {
    setActiveTab(initialTab);
    setSignup(null);
    setErrorMessage('');
    setSuccessMessage('');
    setShowPassword(false);
  }, [initialTab, isOpen]);

  // Move focus to the first field whenever the visible form changes.
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => bodyRef.current?.querySelector('form input')?.focus(), 0);
    return () => clearTimeout(t);
  }, [activeTab, isOpen]);

  // Register is campus-only; sign-in and reset only need a plausible email (server decides).
  const isSrmistDomain = activeTab === 'register'
    ? authService.isValidSrmistEmail(email)
    : authService.isPlausibleEmail(email);
  const hasTypedEmail = email.trim().length > 0;
  const emailError = hasTypedEmail && !isSrmistDomain
    ? (activeTab === 'register' ? DOMAIN_ERROR : 'Enter a valid email address.')
    : undefined;

  const handleTabSwitch = (tab) => {
    setActiveTab(tab);
    setErrorMessage('');
    setSuccessMessage('');
    setShowPassword(false);
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!isSrmistDomain) {
      setErrorMessage(activeTab === 'register' ? DOMAIN_ERROR : 'Enter a valid email address.');
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await authService.requestPasswordReset(email);
      if (error) {
        setErrorMessage(error.message || t('auth.resetFailed'));
      } else {
        setSuccessMessage(t('auth.resetSent'));
      }
    } catch (err) {
      setErrorMessage(err.message || t('auth.resetNetwork'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    if (isLoading) return;
    setErrorMessage('');
    setSuccessMessage('');

    if (!isSrmistDomain) {
      setErrorMessage(activeTab === 'register' ? DOMAIN_ERROR : 'Enter a valid email address.');
      return;
    }

    setIsLoading(true);
    try {
      const { data, error } = await authService.login(email, password);

      if (error) {
        setErrorMessage(error.message || t('auth.invalidCreds'));
      } else if (data?.user) {
        onClose();
        const returnTo = takeReturnTo();
        if (returnTo) {
          navigate(returnTo);
        } else if (pendingRoomPin) {
          navigate(`/arena/${pendingRoomPin}`);
        } else if (data.user.role === 'super_admin') {
          navigate('/admin-console');
        } else {
          navigate('/dashboard');
        }
      }
    } catch (err) {
      setErrorMessage(err.message || t('auth.signinError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (isLoading) return;
    setErrorMessage('');
    setSuccessMessage('');

    if (!isSrmistDomain) {
      setErrorMessage(activeTab === 'register' ? DOMAIN_ERROR : 'Enter a valid email address.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(t('auth.mismatch'));
      return;
    }
    if (password.length < 6) {
      setErrorMessage(t('auth.tooShort'));
      return;
    }

    setIsLoading(true);
    try {
      const { data, error } = await authService.register(email, password, fullName);

      if (error) {
        setErrorMessage(error.message);
      } else if (data?.pendingVerification) {
        setSignup({ signupId: data.signupId, email: data.email });
        setSignupCode('');
        setSuccessMessage(t('auth.codeSent', { email: data.email }));
      } else {
        finishSignup();
      }
    } catch (err) {
      setErrorMessage(err.message || t('auth.registerError'));
    } finally {
      setIsLoading(false);
    }
  };

  const finishSignup = () => {
    setSignup(null);
    setSignupCode('');
    setActiveTab('signin');
    setPassword('');
    setConfirmPassword('');
    setSuccessMessage(t('auth.created'));
  };

  const handleVerifySignup = async (e) => {
    e.preventDefault();
    if (isLoading || !signup) return;
    setErrorMessage('');
    if (!/^\d{6}$/.test(signupCode.trim())) {
      setErrorMessage(t('auth.codeInvalid'));
      return;
    }
    setIsLoading(true);
    try {
      const { error } = await authService.verifySignup(signup.signupId, signup.email, signupCode);
      if (error) {
        setSuccessMessage('');
        setErrorMessage(error.message);
        if (error.code === 'SIGNUP_EXPIRED' || error.code === 'SIGNUP_LOCKED') setSignup(null);
      } else {
        finishSignup();
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (isLoading) return;
    setErrorMessage('');
    setIsLoading(true);
    try {
      const { data, error } = await authService.register(email, password, fullName);
      if (error) {
        setErrorMessage(error.message);
      } else if (data?.pendingVerification) {
        setSignup({ signupId: data.signupId, email: data.email });
        setSignupCode('');
        setSuccessMessage(t('auth.codeSent', { email: data.email }));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const titles = { signin: t('auth.titleSignin'), register: t('auth.titleRegister'), 'forgot-password': t('auth.titleForgot') };
  const emailField = (extra = {}) => (
    <TextInput
      label={t('auth.email')}
      type="email"
      placeholder="netid@srmist.edu.in"
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      required
      disabled={isLoading}
      autoComplete="email"
      error={emailError}
      {...extra}
    />
  );

  return (
    <Drawer open={isOpen} onClose={onClose} title={titles[activeTab] || t('auth.titleSignin')} className="auth-drawer-panel">
      <div className="auth-body" ref={bodyRef}>
        {activeTab !== 'forgot-password' && (
          <div className="tab-switcher auth-tabs" role="group" aria-label={t('auth.account')}>
            <button type="button" className={`tab-btn ${activeTab === 'signin' ? 'active' : ''}`} aria-pressed={activeTab === 'signin'} onClick={() => handleTabSwitch('signin')}>
              {t('auth.tabSignin')}
            </button>
            <button type="button" className={`tab-btn ${activeTab === 'register' ? 'active' : ''}`} aria-pressed={activeTab === 'register'} onClick={() => handleTabSwitch('register')}>
              {t('auth.tabRegister')}
            </button>
          </div>
        )}

        {successMessage && <Alert variant="success">{successMessage}</Alert>}
        {errorMessage && <Alert variant="error">{errorMessage}</Alert>}

        {activeTab === 'forgot-password' && (
          <form onSubmit={handleForgotPassword} className="auth-form">
            <p className="auth-lede">{t('auth.forgotLede')}</p>
            {emailField({ id: 'forgot-password-email-input' })}
            <Button type="submit" id="send-reset-link-btn" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? t('auth.sending') : t('auth.sendReset')}
            </Button>
            <Button type="button" id="back-to-signin-btn" variant="secondary" block onClick={() => handleTabSwitch('signin')}>
              {t('auth.back')}
            </Button>
          </form>
        )}

        {activeTab === 'signin' && (
          <form onSubmit={handleSignIn} className="auth-form">
            {emailField()}
            <PasswordInput
              label={t('auth.password')}
              placeholder={t('auth.passwordPh')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="current-password"
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />
            <div className="auth-row">
              <button type="button" id="forgot-password-link" className="auth-link" onClick={() => handleTabSwitch('forgot-password')}>
                {t('auth.forgot')}
              </button>
            </div>
            <Button type="submit" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? t('auth.signingIn') : t('auth.signinBtn')}
            </Button>
          </form>
        )}

        {activeTab === 'register' && signup && (
          <form onSubmit={handleVerifySignup} className="auth-form" id="signup-code-form">
            <TextInput
              id="signup-code-input"
              label={t('auth.codeLabel')}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="123456"
              value={signupCode}
              onChange={(e) => setSignupCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              required
              disabled={isLoading}
              autoComplete="one-time-code"
            />
            <Button type="submit" id="signup-code-submit" block loading={isLoading} disabled={signupCode.length !== 6}>
              {isLoading ? t('auth.creating') : t('auth.codeConfirm')}
            </Button>
            <Button type="button" id="signup-code-resend" variant="secondary" block onClick={handleResendCode} disabled={isLoading}>
              {t('auth.codeResend')}
            </Button>
            <Button type="button" variant="secondary" block onClick={() => { setSignup(null); setSuccessMessage(''); setErrorMessage(''); }} disabled={isLoading}>
              {t('auth.back')}
            </Button>
          </form>
        )}

        {activeTab === 'register' && !signup && (
          <form onSubmit={handleRegister} className="auth-form">
            <TextInput
              label={t('auth.fullName')}
              type="text"
              placeholder={t('auth.fullNamePh')}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="name"
            />
            {emailField()}
            <PasswordInput
              label={t('auth.password')}
              placeholder={t('auth.newPasswordPh')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="new-password"
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />
            <PasswordInput
              label={t('auth.confirm')}
              placeholder={t('auth.confirmPh')}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="new-password"
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />
            <Button type="submit" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? t('auth.creating') : t('auth.createBtn')}
            </Button>
          </form>
        )}

        <p className="auth-foot">{t('auth.foot')}</p>
      </div>
    </Drawer>
  );
}

export default AuthDrawer;
