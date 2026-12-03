import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import authService from '../services/authService.js';
import { Drawer, Button, TextInput, Field, Alert } from './common/UIComponents.jsx';
import '../styles/globals.css';
import '../styles/pages/auth.css';

const DOMAIN_ERROR = 'Use your official @srmist.edu.in email address.';

/** Password field with a show/hide toggle. */
function PasswordInput({ label, show, onToggle, disabled, required, ...props }) {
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
            aria-label={show ? 'Hide password' : 'Show password'}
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

  const [activeTab, setActiveTab] = useState(initialTab); // 'signin' | 'register' | 'forgot-password'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const bodyRef = useRef(null);

  useEffect(() => {
    setActiveTab(initialTab);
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
        setErrorMessage(error.message || 'Failed to send reset link.');
      } else {
        setSuccessMessage('If an account exists for this email, password reset instructions will be sent.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Network error occurred while requesting password reset.');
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
        setErrorMessage(error.message || 'Invalid email or password.');
      } else if (data?.user) {
        onClose();
        if (pendingRoomPin) {
          navigate(`/arena/${pendingRoomPin}`);
        } else if (data.user.role === 'super_admin') {
          navigate('/admin-console');
        } else {
          navigate('/dashboard');
        }
      }
    } catch (err) {
      setErrorMessage(err.message || 'Authentication error occurred.');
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
      setErrorMessage('Passwords do not match.');
      return;
    }
    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await authService.register(email, password, fullName);

      if (error) {
        setErrorMessage(error.message);
      } else {
        setActiveTab('signin');
        setPassword('');
        setConfirmPassword('');
        setSuccessMessage('Campus account created. Sign in with your password.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Registration error occurred.');
    } finally {
      setIsLoading(false);
    }
  };

  const titles = { signin: 'Sign in', register: 'Create your account', 'forgot-password': 'Reset your password' };
  const emailField = (extra = {}) => (
    <TextInput
      label="SRMIST email"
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
    <Drawer open={isOpen} onClose={onClose} title={titles[activeTab] || 'Sign in'} className="auth-drawer-panel">
      <div className="auth-body" ref={bodyRef}>
        {activeTab !== 'forgot-password' && (
          <div className="tab-switcher auth-tabs" role="group" aria-label="Account">
            <button type="button" className={`tab-btn ${activeTab === 'signin' ? 'active' : ''}`} aria-pressed={activeTab === 'signin'} onClick={() => handleTabSwitch('signin')}>
              Sign In
            </button>
            <button type="button" className={`tab-btn ${activeTab === 'register' ? 'active' : ''}`} aria-pressed={activeTab === 'register'} onClick={() => handleTabSwitch('register')}>
              Register
            </button>
          </div>
        )}

        {successMessage && <Alert variant="success">{successMessage}</Alert>}
        {errorMessage && <Alert variant="error">{errorMessage}</Alert>}

        {activeTab === 'forgot-password' && (
          <form onSubmit={handleForgotPassword} className="auth-form">
            <p className="auth-lede">Enter your registered SRMIST email and we will send reset instructions.</p>
            {emailField({ id: 'forgot-password-email-input' })}
            <Button type="submit" id="send-reset-link-btn" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? 'Sending...' : 'Send reset link'}
            </Button>
            <Button type="button" id="back-to-signin-btn" variant="secondary" block onClick={() => handleTabSwitch('signin')}>
              Back to sign in
            </Button>
          </form>
        )}

        {activeTab === 'signin' && (
          <form onSubmit={handleSignIn} className="auth-form">
            {emailField()}
            <PasswordInput
              label="Password"
              placeholder="Your password"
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
                Forgot password?
              </button>
            </div>
            <Button type="submit" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? 'Signing in...' : 'Sign In & Continue'}
            </Button>
          </form>
        )}

        {activeTab === 'register' && (
          <form onSubmit={handleRegister} className="auth-form">
            <TextInput
              label="Full name"
              type="text"
              placeholder="e.g. Rahul Sharma"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="name"
            />
            {emailField()}
            <PasswordInput
              label="Password"
              placeholder="At least 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="new-password"
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />
            <PasswordInput
              label="Confirm password"
              placeholder="Repeat your password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="new-password"
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />
            <Button type="submit" block loading={isLoading} disabled={!isSrmistDomain}>
              {isLoading ? 'Creating account...' : 'Create campus account'}
            </Button>
          </form>
        )}

        <p className="auth-foot">Accounts are limited to SRMIST email addresses. Students can join a quiz with a PIN once signed in.</p>
      </div>
    </Drawer>
  );
}

export default AuthDrawer;
