import type { UserSignupEvent } from '@netlify/functions';

const PRE_REGISTERED_OWNER_EMAIL = 'dionisio.frederico@gmail.com';

export default {
  userSignup(event: UserSignupEvent) {
    const email = (event.user.email || '').trim().toLowerCase();
    // Rolesride in the JWT (nf_jwt), so any later role modification takes effect on next login or token refresh.
    const roles = email === PRE_REGISTERED_OWNER_EMAIL ? ['admin', 'owner', 'member'] : ['member'];
    const existingName = event.user.userMetadata?.full_name;
    const defaultName =
      email === PRE_REGISTERED_OWNER_EMAIL ? 'Frederico Dionisio' : existingName || email.split('@')[0];

    return {
      user: {
        ...event.user,
        userMetadata: {
          ...event.user.userMetadata,
          full_name: existingName || defaultName
        },
        appMetadata: {
          ...event.user.appMetadata,
          roles
        }
      }
    };
  }
};
