/**
 * Rules for creating a channel, without network access so they can be tested.
 *
 * What the node and the contract accept for a new channel is checked before
 * anything is paid: the node sees the channel only after the on-chain step,
 * and a refusal there leaves a paid channel without a name.
 */
export const MAX_NAME_BYTES = 64;
export const MAX_DESCRIPTION_BYTES = 256;

/** The node counts UTF-8 bytes, not characters: a Cyrillic letter is 2, a Chinese one 3. */
export const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** i18n key of the first problem, null when the channel can be created. */
export function channelInputProblem(slug: string, name: string, description: string): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/.test(slug)) return 'channel_slug_invalid';
  return channelTextProblem(name, description);
}

/** The same for name and description alone: private channels, channel settings. */
export function channelTextProblem(name: string, description: string): string | null {
  if (utf8Length(name) > MAX_NAME_BYTES) return 'channel_name_too_long';
  if (utf8Length(description) > MAX_DESCRIPTION_BYTES) return 'channel_desc_too_long';
  return null;
}

/**
 * Whether a channel this wallet registered earlier was paid for but never
 * published, so that creating it again completes it. Publishing to a finished
 * channel would overwrite its name and description and switch encryption on
 * for good. A node knows only the on-chain part of an unpublished channel.
 */
export function isUnpublished(channel: object): boolean {
  const c = channel as Record<string, unknown>;
  return PUBLISHED_FIELDS.every((f) => c[f] == null || c[f] === '' || (Array.isArray(c[f]) && !(c[f] as unknown[]).length));
}

/** What only its creator's messages can set; the chain knows none of it. */
const PUBLISHED_FIELDS = [
  'display_name', 'description', 'encryption_enabled', 'history_visibility', 'logo_cid', 'banner_cid', 'website_url', 'tags',
  'threads_enabled',
];

/**
 * The official channel shown to everybody. Its slug alone is no proof: a private
 * channel can carry any slug, and its ID is never below 2^32.
 */
export const isDefaultChannel = (ch: { slug: string; channel_type?: number; channel_id: number }): boolean =>
  ch.slug === DEFAULT_CHANNEL_SLUG && ch.channel_type !== 2 && ch.channel_id < 2 ** 32;
export const DEFAULT_CHANNEL_SLUG = 'ogmara';

/** Whether the node answered that it does not know the channel; the SDK's error text is "API error (404): ...". */
export const isNotFound = (e: unknown): boolean => /^API error \(404\)/.test(e instanceof Error ? e.message : '');
