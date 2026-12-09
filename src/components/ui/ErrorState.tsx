import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';

import { type ApiError, asApiError } from '@/api/errors';
import { isDev } from '@/config/env';
import { useTheme } from '@/hooks/use-theme';
import { useTranslation } from '@/hooks/use-translation';
import { brand } from '@/theme/palette';
import { cn } from '@/utils/cn';

import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/** A phone in landscape. The full layout is taller than that and cut off "Try again". */
const SHORT_SCREEN = 480;

const ICON_FOR: Partial<Record<ApiError['code'], IconName>> = {
  NETWORK_OFFLINE: 'wifiOff',
  NETWORK_TIMEOUT: 'wifiOff',
  SERVER_UNREACHABLE: 'error',
  DEVICE_NOT_AUTHORIZED: 'device',
  DEVICE_LIMIT_REACHED: 'device',
  DEVICE_CHANGE_PENDING: 'device',
  DEVICE_INTEGRITY_FAILED: 'shieldAlert',
  ACCESS_EXPIRED: 'clock',
  COURSE_ARCHIVED: 'archive',
  NOT_ENROLLED: 'lock',
  PAYMENT_REQUIRED: 'price',
  FORBIDDEN: 'lock',
  CAPTURE_DETECTED: 'shieldAlert',
  PLAYBACK_DENIED: 'lock',
  VIDEO_WATCH_LIMIT_REACHED: 'clock',
  VIDEO_PROCESSING_FAILED: 'error',
};

export interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  onSecondary?: () => void;
  secondaryLabel?: string;
  compact?: boolean;
  className?: string;
  /**
   * Drawn on a black surface (the player). The default tones are the page
   * inks, which in light theme are near-black and vanished on the player's
   * black background: "Something went wrong" was invisible.
   */
  onDark?: boolean;
}

/**
 * Renders a *student-facing* error.
 *
 * The rule enforced here: the message always comes from the i18n bundle keyed
 * by the machine-readable error code. The server's own `message` is developer
 * text and is only shown in development builds.
 */
export function ErrorState({
  error,
  onRetry,
  onSecondary,
  secondaryLabel,
  compact: compactProp = false,
  className,
  onDark = false,
}: ErrorStateProps) {
  const compact = useWindowDimensions().height < SHORT_SCREEN || compactProp;
  const { t } = useTranslation();
  const { colors } = useTheme();

  const apiError = asApiError(error);
  const icon = ICON_FOR[apiError.code] ?? 'error';
  const message = t(apiError.i18nKey, { defaultValue: t('errors.genericBody') });
  const showRetry = onRetry && apiError.retryable;

  return (
    <View
      accessible
      accessibilityRole="alert"
      className={cn('items-center justify-center px-6', compact ? 'py-8' : 'py-14', className)}
    >
      <View
        className="mb-4 items-center justify-center rounded-full bg-accent-soft"
        style={{ width: compact ? 52 : 68, height: compact ? 52 : 68 }}
      >
        <Icon name={icon} size={compact ? 24 : 30} color={colors.accent} />
      </View>

      <Text
        variant={compact ? 'title' : 'h3'}
        className={cn('text-center', onDark && 'text-white')}
      >
        {t('errors.title')}
      </Text>

      <Text
        variant="caption"
        tone="muted"
        className={cn('mt-2 max-w-[320px] text-center', onDark && 'text-white/70')}
      >
        {message}
      </Text>

      {isDev ? (
        <Text
          variant="caption"
          tone="subtle"
          className={cn('mt-3 text-center', onDark && 'text-white/50')}
          forceLatin
        >
          {apiError.code}
          {apiError.requestId ? ` · ${apiError.requestId}` : ''}
          {`\n${apiError.message}`}
        </Text>
      ) : null}

      {showRetry || (onSecondary && secondaryLabel) ? (
        // Rendered only with something in it, so a non-retryable error does
        // not end in an empty gap; wraps so two long Arabic labels stack.
        <View className="mt-5 flex-row flex-wrap justify-center gap-2">
          {showRetry ? <Button label={t('common.retry')} onPress={onRetry} /> : null}
          {onSecondary && secondaryLabel ? (
            <Button label={secondaryLabel} variant="secondary" onPress={onSecondary} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Inline variant for form-level and card-level failures. */
export function InlineError({
  error,
  /**
   * Rendered on the brand plate (the auth screens). The usual pale pink tile
   * is 1.9:1 against orange and would float; on the plate it takes the same
   * hard rule as everything else there, and a deeper red that survives it.
   */
  onPlate = false,
}: {
  error: unknown;
  onPlate?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const apiError = asApiError(error);

  return (
    <View
      accessibilityRole="alert"
      className={cn(
        'flex-row items-start gap-2 rounded-md bg-accent-soft p-3',
        onPlate ? 'border-2 border-outline' : 'border border-accent/30'
      )}
    >
      <Icon
        name="error"
        size={18}
        color={onPlate ? brand.redDeep : colors.accent}
      />
      <Text
        variant="caption"
        className={cn('flex-1', onPlate ? 'text-danger-800' : 'text-accent')}
      >
        {t(apiError.i18nKey, { defaultValue: t('errors.genericBody') })}
      </Text>
    </View>
  );
}
