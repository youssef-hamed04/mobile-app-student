import { isActivationReturn } from '@/features/enrollment/activation-return';

/**
 * Where a system link takes the app.
 *
 * The activation portal's "Open Student Center" is the bare `eduplatform://`.
 * A cold start goes through the index gate as usual. When the app is already
 * running the link only brings it forward: opening the root again put another
 * Home (or login) above the current screen on every return, so a student who
 * came back four times needed five Backs to leave the app. Returning null keeps
 * the app on the screen it was on; the root layout's own link listener still
 * refreshes the courses and documents on the account.
 *
 * Every other link is passed through untouched.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return !initial && isActivationReturn(path) ? null : path;
}
