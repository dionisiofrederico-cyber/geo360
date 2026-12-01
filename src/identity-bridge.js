import {
  getUser,
  isAuthenticated,
  getIdentityConfig,
  getSettings,
  login,
  signup,
  logout,
  oauthLogin,
  handleAuthCallback,
  acceptInvite,
  recoverPassword,
  requestPasswordRecovery,
  refreshSession,
  hydrateSession,
  onAuthChange,
  updateUser
} from '@netlify/identity';

window.GeoIdentity = {
  getUser,
  isAuthenticated,
  getIdentityConfig,
  getSettings,
  login,
  signup,
  logout,
  oauthLogin,
  handleAuthCallback,
  acceptInvite,
  recoverPassword,
  requestPasswordRecovery,
  refreshSession,
  hydrateSession,
  onAuthChange,
  updateUser
};
