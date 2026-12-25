// Plain-language explanations for a server that would not connect. Pure, so the
// wording rules are testable; the raw error still goes to the log.

import { t, tfill } from '../i18n/index.ts';

export interface ConnectContext {
  /** Address the person typed, already normalized. */
  address: string;
  /** location.protocol of this page. */
  pageProtocol: string;
}

const LOOPBACK = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i;

/**
 * Something is already known to be wrong before dialing, or null.
 *
 * An https page may not call an http server: the browser drops the request and
 * reports only "Failed to fetch". VR requires https, so every headset user with
 * a plain http://192.168.x.x:8096 server lands exactly here.
 */
export function addressProblem(ctx: ConnectContext): string | null {
  const address = ctx.address.trim();
  if (!address || /^https?:\/\/$/i.test(address)) return t('ui.connect.typeAddress');
  if (ctx.pageProtocol === 'https:' && !/^https:/i.test(address) && !LOOPBACK.test(address)) {
    return t('ui.connect.mixed');
  }
  return null;
}

/** Turn a failed connect's raw message into what to do about it. */
export function connectErrorText(raw: string, ctx: ConnectContext): string {
  if (/HTTP error 401/.test(raw)) return t('ui.connect.badLogin');
  if (/HTTP error 403/.test(raw)) return t('ui.connect.refused');
  if (/HTTP error 404/.test(raw)) return tfill('ui.connect.notJellyfin', { address: ctx.address });
  if (/HTTP error 5\d\d/.test(raw)) return t('ui.connect.serverError');
  if (/Failed to fetch|NetworkError|Load failed|timed out|No response/i.test(raw)) {
    return addressProblem(ctx) ?? tfill('ui.connect.noAnswer', { address: ctx.address });
  }
  return raw ? `${t('ui.connect.failed')} (${raw})` : t('ui.connect.failed');
}
