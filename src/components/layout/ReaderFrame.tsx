import type { ReactNode } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

/** Measure insets in the reader's native screen, including fullscreen presentations. */
export function ReaderFrame({ children }: { children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1 }} className="bg-background">
        {children}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
