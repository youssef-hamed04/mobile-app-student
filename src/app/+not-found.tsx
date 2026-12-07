import { Stack, useRouter } from 'expo-router';
import * as React from 'react';

import { SCREEN_EDGES_WITH_BOTTOM } from '@/components/layout/safe-edges';
import { EmptyState } from '@/components/ui/EmptyState';
import { Screen } from '@/components/ui/Screen';
import { useTranslation } from '@/hooks/use-translation';

export default function NotFound() {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <>
      <Stack.Screen options={{ title: t('errors.notFoundScreen.title') }} />
      <Screen edges={SCREEN_EDGES_WITH_BOTTOM}>
        <EmptyState
          icon="help"
          title={t('errors.notFoundScreen.title')}
          body={t('errors.notFoundScreen.body')}
          actionLabel={t('errors.notFoundScreen.action')}
          onAction={() => router.replace('/(tabs)')}
        />
      </Screen>
    </>
  );
}
