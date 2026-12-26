const signIn: Readonly<Record<string, string>> = {
  link_refused: 'That one-time code did not work. If you have signed in with this account before, leave the code out. If not, ask for a new code.',
  not_linked: 'This account has not been added. If it is your first time, enter your one-time code.',
  user_disabled: 'Your access has been turned off. Ask whoever runs this app.',
  signin_failed: 'That sign-in did not work. Start again.',
  provider_unavailable: 'The sign-in provider is not answering. Try again in a minute.',
  too_many_requests: 'Too many tries. Wait a minute.',
  busy: 'The server was busy. Try again in a moment.',
  unreachable: 'The app is not answering. Check your connection and try again.',
};

export function signInProblem(code: string): string {
  return (Object.hasOwn(signIn, code) && signIn[code]) || 'Something went wrong on our side. Try again.';
}
