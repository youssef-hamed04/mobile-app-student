import * as React from 'react';
import { BackHandler, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation } from '@/hooks/use-translation';
import { cn } from '@/utils/cn';

import { IconButton } from './Button';
import { Text } from './Text';

export interface SheetProps {
  visible: boolean;
  inline?: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  /** Caps the sheet height as a fraction of the screen. */
  maxHeightRatio?: number;
  scrollable?: boolean;
  footer?: React.ReactNode;
}

/** Fullscreen player settings share their presenting route and orientation. */
export function Sheet({
  visible,
  inline = false,
  onClose,
  title,
  subtitle,
  children,
  maxHeightRatio = 0.8,
  scrollable = true,
  footer,
}: SheetProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const Body = scrollable ? ScrollView : View;

  React.useEffect(() => {
    if (!inline || !visible) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => listener.remove();
  }, [inline, visible, onClose]);

  if (inline && !visible) return null;
  const content = (
    <View
      accessibilityViewIsModal
      className={inline ? 'absolute inset-0 justify-end' : 'flex-1 justify-end'}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('a11y.closeSheet')}
        onPress={onClose}
        className="absolute inset-0 bg-overlay/60"
      />

      <View
        className="rounded-t-2xl border-t border-border bg-surface"
        style={{
          maxHeight: `${maxHeightRatio * 100}%`,
          paddingHorizontal: Math.max(insets.left, insets.right),
          paddingBottom: insets.bottom + 12,
        }}
      >
        <View className="items-center pt-3">
          <View className="h-1 w-10 rounded-full bg-border-strong" />
        </View>

        {title ? (
          <View className="flex-row items-start gap-2 px-4 pb-2 pt-3">
            <View className="flex-1">
              <Text variant="title">{title}</Text>
              {subtitle ? (
                <Text variant="caption" tone="muted" className="mt-1">
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <IconButton
              icon="close"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
            />
          </View>
        ) : null}

        <Body
          className={cn(scrollable && 'grow-0')}
          contentContainerClassName={scrollable ? 'px-4 pb-2' : undefined}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {scrollable ? children : <View className="px-4 pb-2">{children}</View>}
        </Body>

        {footer ? (
          <View className="border-t border-border px-4 pt-3">{footer}</View>
        ) : null}
      </View>
    </View>
  );
  if (inline) return content;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {content}
    </Modal>
  );
}
