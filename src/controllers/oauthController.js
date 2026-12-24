const crypto = require('crypto');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const User = require('../models/user');

const STATE_COOKIE_NAME = 'oauth_state';
const isProd = process.env.NODE_ENV === 'production';

const getFrontendUrl = () =>
  (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');

const getBackendUrl = () =>
  (
    process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 3000}`
  ).replace(/\/$/, '');

// Helper: redirect back to React login page with a readable error query param
const redirectWithError = (res, message) => {
  const url = `${getFrontendUrl()}/login?oauthError=${encodeURIComponent(message)}`;
  return res.redirect(url);
};

// Step 2 Security: generate random CSRF state token and store in a short-lived cookie
const createOAuthState = (res) => {
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie(STATE_COOKIE_NAME, state, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'Lax', // Sent on top-level GET redirects back from Google/GitHub
    maxAge: 10 * 60 * 1000, // 10 minutes
  });
  return state;
};

// Step 4 Security: verify returned state matches cookie, then clear cookie
const verifyOAuthState = (req, res) => {
  const returnedState = req.query?.state;
  const savedState = req.cookies?.[STATE_COOKIE_NAME];

  res.clearCookie(STATE_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'Lax',
  });

  return Boolean(returnedState && savedState && returnedState === savedState);
};

// Safely fit OAuth display names into our UserSchema constraints (firstName: 3-20 chars)
const splitDisplayName = (fullName, fallbackName = 'Coder') => {
  const cleaned = String(fullName || '')
    .trim()
    .replace(/\s+/g, ' ');
  const parts = cleaned ? cleaned.split(' ') : [];

  let firstName = parts[0] || fallbackName;
  let lastName = parts.slice(1).join(' ');

  if (firstName.length < 3) {
    firstName = `${firstName} User`.slice(0, 20);
  }
  if (firstName.length > 20) {
    firstName = firstName.slice(0, 20);
  }
  if (lastName.length > 30) {
    lastName = lastName.slice(0, 30);
  }

  return { firstName, lastName };
};

// Step 6: Unified Account Linking (Find by Provider ID -> Link by Email -> Create New)
const findOrCreateOAuthUser = async ({
  provider, // 'google' | 'github'
  providerId,
  email,
  firstName,
  lastName,
  avatarUrl,
}) => {
  const providerField = provider === 'google' ? 'googleId' : 'githubId';
  const normalizedEmail = String(email).trim().toLowerCase();

  // Case A: Returning user with this Google/GitHub ID already linked
  let user = await User.findOne({ [providerField]: String(providerId) });

  // Case B: Existing user who previously signed up with email/password or the other provider
  if (!user) {
    user = await User.findOne({ emailId: normalizedEmail });
  }

  if (user) {
    let needsSave = false;

    if (!user[providerField]) {
      user[providerField] = String(providerId);
      needsSave = true;
    }

    if (!Array.isArray(user.authProviders)) {
      user.authProviders = [];
      needsSave = true;
    }

    // Backfill 'local' for any pre-OAuth account that already has a password
    if (user.password && !user.authProviders.includes('local')) {
      user.authProviders.push('local');
      needsSave = true;
    }

    if (!user.authProviders.includes(provider)) {
      user.authProviders.push(provider);
      needsSave = true;
    }

    // Never overwrite a custom Cloudinary avatar the user already uploaded!
    if (!user.avatarUrl && avatarUrl) {
      user.avatarUrl = avatarUrl;
      needsSave = true;
    }

    if (needsSave) {
      await user.save();
    }
    return user;
  }

  // Case C: Brand-new user — create unified User document without password
  const newUser = await User.create({
    firstName,
    lastName,
    emailId: normalizedEmail,
    [providerField]: String(providerId),
    authProviders: [provider],
    avatarUrl: avatarUrl || '',
    role: 'user',
  });

  return newUser;
};

// Step 7: Mint Nexcode's exact JWT httpOnly cookie and redirect to /problems
const issueAuthCookieAndRedirect = (res, user) => {
  const token = jwt.sign(
    { _id: user._id, emailId: user.emailId, role: user.role },
    process.env.SECRET_KEY,
    { expiresIn: 60 * 60 },
  );

  res.cookie('token', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'None',
    maxAge: 60 * 60 * 1000,
  });

  return res.redirect(`${getFrontendUrl()}/problems`);
};

// 1. GOOGLE OAUTH 2.0

const googleAuthStart = (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return redirectWithError(
      res,
      'Google login is not configured on the server.',
    );
  }

  const state = createOAuthState(res);
  const redirectUri = `${getBackendUrl()}/user/auth/google/callback`;

  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account', // Always let the user pick which Gmail account to use
  });

  return res.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
  );
};

const googleAuthCallback = async (req, res) => {
  try {
    const { code, error } = req.query;

    if (error) {
      return redirectWithError(res, 'Google sign-in was cancelled.');
    }
    if (!code || !verifyOAuthState(req, res)) {
      return redirectWithError(
        res,
        'Invalid or expired Google sign-in session. Please try again.',
      );
    }

    const redirectUri = `${getBackendUrl()}/user/auth/google/callback`;

    // Step 5A: Back-channel server-to-server trade (one-time code -> access_token)
    const tokenRes = await axios.post(
      'https://oauth2.googleapis.com/token',
      new URLSearchParams({
        code: String(code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    );

    const accessToken = tokenRes.data?.access_token;
    if (!accessToken) {
      return redirectWithError(
        res,
        'Failed to obtain access token from Google.',
      );
    }

    // Step 5B: Fetch verified profile from Google using access_token
    const profileRes = await axios.get(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );

    const gUser = profileRes.data;
    if (!gUser?.sub || !gUser?.email || !gUser?.email_verified) {
      return redirectWithError(
        res,
        'Your Google account must have a verified email address.',
      );
    }

    const { firstName, lastName } = splitDisplayName(
      gUser.name || `${gUser.given_name || ''} ${gUser.family_name || ''}`,
      'Coder',
    );

    const user = await findOrCreateOAuthUser({
      provider: 'google',
      providerId: gUser.sub,
      email: gUser.email,
      firstName,
      lastName,
      avatarUrl: gUser.picture || '',
    });

    return issueAuthCookieAndRedirect(res, user);
  } catch (err) {
    console.error('Google OAuth Error:', err.response?.data || err.message);
    return redirectWithError(res, 'Google sign-in failed. Please try again.');
  }
};

// 2. GITHUB OAUTH 2.0

const githubAuthStart = (req, res) => {
  if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
    return redirectWithError(
      res,
      'GitHub login is not configured on the server.',
    );
  }

  const state = createOAuthState(res);
  const redirectUri = `${getBackendUrl()}/user/auth/github/callback`;

  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'read:user user:email',
    state,
  });

  return res.redirect(
    `https://github.com/login/oauth/authorize?${params.toString()}`,
  );
};

const githubAuthCallback = async (req, res) => {
  try {
    const { code, error } = req.query;

    if (error) {
      return redirectWithError(res, 'GitHub sign-in was cancelled.');
    }
    if (!code || !verifyOAuthState(req, res)) {
      return redirectWithError(
        res,
        'Invalid or expired GitHub sign-in session. Please try again.',
      );
    }

    const redirectUri = `${getBackendUrl()}/user/auth/github/callback`;

    // Step 5A: Trade one-time code for GitHub access_token (Accept: application/json is crucial!)
    const tokenRes = await axios.post(
      'https://github.com/login/oauth/access_token',
      {
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code: String(code),
        redirect_uri: redirectUri,
      },
      {
        headers: { Accept: 'application/json' },
      },
    );

    const accessToken = tokenRes.data?.access_token;
    if (!accessToken) {
      return redirectWithError(
        res,
        'Failed to obtain access token from GitHub.',
      );
    }

    const authHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
    };

    // Step 5B: Fetch GitHub profile AND verified emails in parallel (handles private GitHub emails!)
    const [profileRes, emailsRes] = await Promise.all([
      axios.get('https://api.github.com/user', { headers: authHeaders }),
      axios.get('https://api.github.com/user/emails', { headers: authHeaders }),
    ]);

    const ghUser = profileRes.data;
    const emails = Array.isArray(emailsRes.data) ? emailsRes.data : [];

    // Pick primary verified email first, fallback to any verified email
    const primaryVerified =
      emails.find((e) => e.primary && e.verified) ||
      emails.find((e) => e.verified);

    if (!ghUser?.id || !primaryVerified?.email) {
      return redirectWithError(
        res,
        'Your GitHub account needs a verified email address to sign in.',
      );
    }

    const { firstName, lastName } = splitDisplayName(
      ghUser.name || ghUser.login,
      'Coder',
    );

    const user = await findOrCreateOAuthUser({
      provider: 'github',
      providerId: ghUser.id,
      email: primaryVerified.email,
      firstName,
      lastName,
      avatarUrl: ghUser.avatar_url || '',
    });

    return issueAuthCookieAndRedirect(res, user);
  } catch (err) {
    console.error('GitHub OAuth Error:', err.response?.data || err.message);
    return redirectWithError(res, 'GitHub sign-in failed. Please try again.');
  }
};

module.exports = {
  googleAuthStart,
  googleAuthCallback,
  githubAuthStart,
  githubAuthCallback,
};
