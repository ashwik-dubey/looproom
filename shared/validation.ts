const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'moderator',
  'mod',
  'staff',
  'official',
  'looproom',
  'null',
  'undefined',
  'anonymous',
  'guest',
]);

// Basic profanity/slur root list checked against leetspeak-normalized usernames
const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dick',
  'cock',
  'pussy',
  'whore',
  'slut',
  'nigger',
  'nigga',
  'faggot',
  'retard',
  'kike',
  'chink',
  'spic',
  'tranny',
  'nazi',
  'hitler',
  'rape',
  'porn',
];

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'admin123',
  'welcome1',
  'letmein1',
  'iloveyou',
]);

function normalizeForProfanity(input: string): string {
  return input
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[_-]/g, '');
}

export function validateUsername(raw: string): string | null {
  if (/\s/.test(raw)) {
    return 'Username cannot contain spaces.';
  }
  if (raw.length < 3 || raw.length > 20) {
    return 'Username must be 3-20 characters long.';
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*[a-zA-Z0-9]$/.test(raw)) {
    return 'Username must start and end with a letter or number, using only letters, numbers, _ or -.';
  }
  if (/[_-]{2,}/.test(raw)) {
    return 'Username cannot have consecutive underscores or hyphens.';
  }
  const lower = raw.toLowerCase();
  if (RESERVED_USERNAMES.has(lower)) {
    return 'That username is reserved.';
  }
  const normalized = normalizeForProfanity(raw);
  for (const term of BLOCKED_TERMS) {
    if (normalized.includes(term)) {
      return 'Username contains inappropriate language.';
    }
  }
  return null;
}

export function validatePassword(password: string, username?: string): string | null {
  if (/\s/.test(password)) {
    return 'Password cannot contain spaces.';
  }
  if (password.length < 8 || password.length > 128) {
    return 'Password must be 8-128 characters long.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number.';
  }
  if (!/[^a-zA-Z0-9]/.test(password)) {
    return 'Password must include at least one special character (e.g. !@#$%).';
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return 'That password is too common. Choose a stronger one.';
  }
  if (username && username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    return 'Password cannot contain your username.';
  }
  return null;
}
