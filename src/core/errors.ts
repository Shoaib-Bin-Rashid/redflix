/** Messages are shown to users as they are, so keep them plain and useful. */
const MESSAGES = {
  bad_login: 'Email or password is wrong.',
  too_many: 'Too many tries. Wait a few minutes and try again.',
  weak_password: 'Use at least 10 characters, and not only one word or number repeated.',
  email_taken: 'This email already has an account.',
  duplicate: 'That already exists. Use another name.',
  forbidden: 'You cannot do that.',
  demo: 'The shared demo cannot do this. Create your own account to try it.',
  not_found: 'We could not find that.',
  bad_pin: 'That PIN is wrong.',
  need_pin: 'Set a PIN first. Without it a child could open every profile.',
  last_profile: 'An account needs at least one profile without limits.',
  too_many_profiles: 'An account can have five profiles.',
  too_old: 'This film is not for this profile.',
  time_up: 'The time for today is used up.',
  screens: 'This account already plays on two screens. Stop one of them, or stop all others and play here.',
  ended: 'Playback was stopped, because the film was started on another screen.',
  budget_small: 'Your data is not enough for the rest of this film.',
  budget_used: 'The data you set for this film is used up. Choose a new amount to go on.',
  no_room: 'This room is closed or the code is wrong.',
  not_ready: 'Wait until the video is ready.',
  bad_upload: 'The upload does not fit together. Choose the file again.',
  bad_captions: 'This is not a WebVTT caption file.',
} as const;
export type ErrorCode = keyof typeof MESSAGES;

export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, detail = '') {
    super(detail ? `${MESSAGES[code]} ${detail}` : MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
  }
}
