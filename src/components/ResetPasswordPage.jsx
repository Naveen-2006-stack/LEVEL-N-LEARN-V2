import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, CheckCircle2, Circle, ShieldAlert } from 'lucide-react';
import authService from '../services/authService.js';
import AppShell from './common/AppShell.jsx';
import { Button, Card, Field, TextInput, Alert, Skeleton } from './common/UIComponents.jsx';
import '../styles/globals.css';
import '../styles/pages/reset.css';

function PasswordField({ id, label, value, onChange, show, onToggle, disabled, autoFocus, autoComplete }) {
  return (
    <Field label={label} htmlFor={id}>
      {(ctl) => (
        <div className="reset-pw">
          <TextInput
            {...ctl}
            type={show ? 'text' : 'password'}
            value={value}
            onChange={onChange}
            disabled={disabled}
            autoFocus={autoFocus}
            autoComplete={autoComplete}
          />
          <Button
            variant="ghost"
            size="sm"
            className="btn-icon reset-toggle"
            onClick={onToggle}
            aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={show}
            icon={show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          />
        </div>
      )}
    </Field>
  );
}

/**
 * ResetPasswordPage - password reset via emailed token.
 * Validates the token on mount, then lets the user choose a new password.
 * Never signs the user in automatically.
 */
export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const token = searchParams.get('token') || '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isValidatingToken, setIsValidatingToken] = useState(true);
  const [tokenError, setTokenError] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function initRecovery() {
      setIsValidatingToken(true);
      setTokenError('');

      if (!token) {
        setTokenError('No password reset credentials were provided in the link.');
        setIsValidatingToken(false);
        return;
      }

      try {
        const { data, error } = await authService.verifyResetToken(token);
        if (!isMounted) return;

        if (error) {
          setTokenError(error.message || 'Password reset link is invalid or has expired.');
        } else if (data?.valid || data?.success) {
          setAccountEmail(data.email || '');
          setTokenError('');
        }
      } catch (err) {
        if (isMounted) {
          setTokenError('Unable to connect to authentication server. Please check your connection.');
        }
      } finally {
        if (isMounted) {
          setIsValidatingToken(false);
        }
      }
    }

    initRecovery();

    return () => {
      isMounted = false;
    };
  }, [token]);

  const hasMinLength = newPassword.length >= 6;
  const hasUppercase = /[A-Z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  let strengthScore = 0;
  if (hasMinLength) strengthScore++;
  if (hasUppercase || /[!@#$%^&*]/.test(newPassword)) strengthScore++;
  if (hasNumber && newPassword.length >= 8) strengthScore++;
  const strengthLevel = Math.max(1, strengthScore);
  const strengthLabel = ['Weak', 'Moderate', 'Strong'][strengthLevel - 1];

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage('');

    if (!hasMinLength) {
      setErrorMessage('Password must be at least 6 characters long.');
      return;
    }

    if (!passwordsMatch) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);

    try {
      if (token) {
        const { error } = await authService.resetPassword(token, newPassword);
        if (error) {
          setErrorMessage(error.message || 'Failed to update password.');
        } else {
          setIsSuccess(true);
        }
      } else {
        setErrorMessage('Session has expired. Please request a new password recovery link.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Network error occurred while resetting password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const rule = (met, text) => (
    <li className={met ? 'is-met' : undefined}>
      {met ? <CheckCircle2 aria-hidden="true" /> : <Circle aria-hidden="true" />}
      <span>{text}<span className="sr-only">{met ? ' (done)' : ' (not yet)'}</span></span>
    </li>
  );

  return (
    <AppShell>
      <div className="reset-page">
        <Card variant="sheet" className="reset-card">
          {isValidatingToken && (
            <div className="reset-loading" role="status" aria-live="polite">
              <Skeleton height={28} width="70%" />
              <Skeleton height={48} />
              <Skeleton height={48} />
              <span className="sr-only">Checking your reset link</span>
            </div>
          )}

          {!isValidatingToken && tokenError && (
            <div className="reset-status">
              <div className="reset-head">
                <ShieldAlert size={32} aria-hidden="true" />
                <h1 className="reset-title">Invalid or expired link</h1>
              </div>
              <Alert variant="error">{tokenError}</Alert>
              <p className="field-hint">Reset links work once and expire after a short time. Request a new one from the sign in screen.</p>
              <Button block onClick={() => navigate('/')}>Back to Sign In</Button>
            </div>
          )}

          {!isValidatingToken && !tokenError && isSuccess && (
            <div className="reset-status">
              <div className="reset-head">
                <CheckCircle2 size={32} aria-hidden="true" />
                <h1 className="reset-title">Password Reset Complete!</h1>
                <p>Your password has been updated successfully. You can now use your new password to access LevelNLearn.</p>
              </div>
              <Button id="back-to-signin-after-reset-btn" block onClick={() => navigate('/')}>Back to Sign In</Button>
            </div>
          )}

          {!isValidatingToken && !tokenError && !isSuccess && (
            <form onSubmit={handleResetPassword} className="stack" noValidate>
              <div className="reset-head">
                <h1 className="reset-title">Create a New Password</h1>
                <p>
                  {accountEmail ? (
                    <>Choose a new password for <span className="reset-email">{accountEmail}</span></>
                  ) : (
                    'Choose a strong password for your SRMIST campus account.'
                  )}
                </p>
              </div>

              {errorMessage && <Alert variant="error">{errorMessage}</Alert>}

              <PasswordField
                id="reset-new-password-input"
                label="New password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                show={showPassword}
                onToggle={() => setShowPassword((v) => !v)}
                disabled={isSubmitting}
                autoFocus
                autoComplete="new-password"
              />

              {newPassword.length > 0 && (
                <div className="reset-strength" aria-live="polite">
                  <div className="reset-strength-row">
                    <span>Password strength</span>
                    <strong>{strengthLabel}</strong>
                  </div>
                  <div className="reset-meter" data-level={strengthLevel} aria-hidden="true"><i /><i /><i /></div>
                </div>
              )}

              <PasswordField
                id="reset-confirm-password-input"
                label="Confirm new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                show={showConfirmPassword}
                onToggle={() => setShowConfirmPassword((v) => !v)}
                disabled={isSubmitting}
                autoComplete="new-password"
              />

              <ul className="reset-rules" aria-label="Password requirements">
                {rule(hasMinLength, 'At least 6 characters long')}
                {rule(passwordsMatch, 'Both passwords match')}
              </ul>

              <Button
                type="submit"
                id="reset-password-submit-btn"
                block
                loading={isSubmitting}
                disabled={!hasMinLength || !passwordsMatch}
              >
                {isSubmitting ? 'Resetting password' : 'Reset Password'}
              </Button>
              <Button variant="ghost" block onClick={() => navigate('/')} disabled={isSubmitting}>Back to Sign In</Button>
            </form>
          )}
        </Card>
      </div>
    </AppShell>
  );
}

export default ResetPasswordPage;
