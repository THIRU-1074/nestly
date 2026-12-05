// New passwords also protect the member's encryption key. Someone with a copy of the database could
// try guessing a password offline against that key, so short passwords are not allowed.
export const MIN_PASSWORD = 10;

export const PASSWORD_HINT =
  'At least 10 characters. Your password also locks your encryption key, so a longer one keeps your data safer.';
