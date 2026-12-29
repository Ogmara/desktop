/** Texts for failed uploads. */
import { MEDIA_METADATA_ERROR_CODE } from '@ogmara/sdk';
import { t } from '../i18n/init';

/**
 * Message to show for a failed upload. A photo whose private data could not be
 * removed is never sent, and the user has to learn why; everything else keeps
 * the original message.
 */
export function uploadErrorText(e: unknown, fallbackKey = 'media_upload_failed'): string {
  const err = e as { code?: unknown; message?: string } | null | undefined;
  if (err?.code === MEDIA_METADATA_ERROR_CODE) return t('media_metadata_failed');
  return err?.message || t(fallbackKey);
}
